import type { Entity, Transaction } from '@/src/types';
import type { RecurrenceTemplate, RecurrenceRule } from '@/src/types/recurrence';
import {
	generateOccurrences,
	occurrenceId,
	seriesOccupancy,
	toCivilDate,
} from '@/src/utils/recurrence';
import { endOfLocalDay } from '@/src/utils/due';
import { validateTransaction } from '@/src/utils/transaction-validation';
import { buildTransaction } from '@/src/utils/transaction-builder';
import { applyOperation } from '@/src/sync/apply-operation';
import { syncNotificationSurfaces } from './notification-sync';
import type { AppState, StoreGet, StoreSet } from './types';

// Tracks the civil day `backfillRecurrences` last ran on, so a foreground bounce
// doesn't thrash the DB. Civil-day rather than a 24h window: with due-ness
// defined per calendar day, a duration throttle that last fired at
// 23:00 would block materialization of today's occurrence until 23:00 tonight,
// and `deriveVirtualOccurrences` no longer emits it — the occurrence would
// vanish from every surface for a full day.
let lastBackfillCivilDate: string | null = null;

// Every writer of recurrence occurrences runs on this one chain: two writers
// that read the store before either has written compute the same deterministic
// occurrence ids, and the second batch-create dies on the primary key.
let backfillChain: Promise<void> = Promise.resolve();

/**
 * Runs `task` once every backfill queued before it has settled. The returned
 * promise rejects with the task's error; the chain itself never stays
 * rejected. A task must not wait on the chain itself, or it waits forever.
 */
export function serializeWithBackfills(task: () => Promise<void>): Promise<void> {
	backfillChain = backfillChain.catch(() => {}).then(task);
	return backfillChain;
}

// Test-only: lets the test file reset the throttle between cases.
export function _resetBackfillThrottleForTests(): void {
	lastBackfillCivilDate = null;
}

async function backfillRecurrences(
	templates: RecurrenceTemplate[],
	existingTransactions: Transaction[],
	entities: Entity[],
	set: (fn: (state: AppState) => Partial<AppState>) => void
): Promise<void> {
	const now = Date.now();
	const newTransactions: Transaction[] = [];

	// Hard primary-key backstop: the materialized-row id is deterministic
	// (`${series}:${civil}`), so an id that already exists must never be
	// regenerated — the INSERT would fail on the PK. This catches the case the
	// per-series slot guard below cannot: a row whose id is `${series}:${C}` but
	// whose `series_id` was detached (so it no longer joins this series), yet
	// still carries that id.
	const existingIds = new Set(existingTransactions.map((t) => t.id));

	for (const template of templates) {
		if (template.is_deleted) continue;

		// Skip templates whose entities became invalid (e.g. soft-deleted) since
		// authoring. Validating the template once is enough — every generated
		// occurrence shares its from/to/currency.
		const validation = validateTransaction(
			{
				from_entity_id: template.from_entity_id,
				to_entity_id: template.to_entity_id,
				amount_minor: template.amount_minor,
				currency: template.currency,
			},
			entities
		);
		if (!validation.ok) {
			console.warn(
				`Skipping backfill for template ${template.id}: ${validation.code} (${validation.message})`
			);
			continue;
		}

		const rule: RecurrenceRule = JSON.parse(template.rule);

		// Materialize every occurrence that is DUE — i.e. dated today or earlier.
		// `generateOccurrences` is bounded by an instant, so pass the last
		// millisecond of today as `now`; `horizonDays: 0` keeps the bound exactly
		// there. Occurrences not yet due stay virtual.
		const dueTimestamps = generateOccurrences({
			rule,
			startDate: template.start_date,
			horizonDays: 0,
			now: endOfLocalDay(now),
			endDate: template.end_date,
			endCount: template.end_count,
			exclusions: template.exclusions,
		});

		// Which occurrence slots this series' rows already occupy, plus the
		// raw-timestamp fallback for rows whose slot is orphaned — see
		// `seriesOccupancy`, the shared definition of dedup semantics that this and
		// `deriveVirtualOccurrences` both go through. Only the DUE timestamps are
		// passed: those are the occurrences this loop can materialize.
		const seriesRows = existingTransactions.filter((t) => t.series_id === template.id);
		const { slots: existingSlots, orphanTimestamps } = seriesOccupancy(
			template.id,
			seriesRows,
			dueTimestamps
		);

		for (const ts of dueTimestamps) {
			if (orphanTimestamps.has(ts)) continue;
			const civil = toCivilDate(ts);
			const id = occurrenceId(template.id, civil);
			if (existingSlots.has(civil) || existingIds.has(id)) continue;
			newTransactions.push(
				buildTransaction(
					{
						id,
						from_entity_id: template.from_entity_id,
						to_entity_id: template.to_entity_id,
						amount_minor: template.amount_minor,
						currency: template.currency,
						timestamp: ts,
						note: template.note ?? undefined,
						series_id: template.id,
						is_confirmed: false,
					},
					now
				)
			);
		}
	}

	if (newTransactions.length > 0) {
		const result = await applyOperation(
			{ kind: 'transaction.batch_create', transactions: newTransactions },
			'local',
			{ entities, recurrenceTemplates: templates } // templates is the backfill subset, unused by transaction.batch_create today; revisit if that op kind ever reads templates
		);
		if (result.kind !== 'transaction.batch_create') return;
		const stamped = result.created;
		set((state) => ({
			transactions: [...stamped, ...state.transactions],
		}));
		// No reminder sweep here: this helper has no access to `get`, and every
		// caller sweeps after it — `addRecurringTransaction` and
		// `backfillRecurringIfStale` directly, `initialize` via the provider's
		// startup sweep.
	}
}

/** The backfill that follows the phase-2 swap in `completePhase2`. */
export function runStartupBackfill(get: StoreGet, set: StoreSet): Promise<void> {
	// Phase 1 already opened the gate, so the foreground listener can queue a
	// staleness backfill while this one runs.
	return serializeWithBackfills(async () => {
		try {
			await backfillRecurrences(
				get().recurrenceTemplates,
				get().transactions,
				get().entities,
				set
			);
			lastBackfillCivilDate = toCivilDate(Date.now());
		} catch (error) {
			console.error('Startup recurrence backfill failed:', error);
		}
	});
}

/**
 * Materializes the due occurrences of a series that was just created. Not
 * throttled: the series is new, so no earlier run has seen it.
 */
export function backfillNewSeries(
	template: RecurrenceTemplate,
	get: StoreGet,
	set: StoreSet
): Promise<void> {
	// Reads the store inside the task: a backfill queued ahead of this one may
	// already have materialized the series.
	return serializeWithBackfills(() =>
		backfillRecurrences([template], get().transactions, get().entities, set)
	);
}

/**
 * The backfill that follows a CSV import in `replaceStoreData`. Never throws.
 * Calls `backfillRecurrences` directly instead of queueing: the whole import
 * already runs on the chain, and queueing here would wait on itself.
 */
export async function backfillImportedRecurrences(
	templates: RecurrenceTemplate[],
	transactions: Transaction[],
	entities: Entity[],
	set: StoreSet
): Promise<void> {
	try {
		await backfillRecurrences(templates, transactions, entities, set);
		lastBackfillCivilDate = toCivilDate(Date.now());
	} catch (e) {
		// The import itself already committed; reporting it as failed would be
		// a lie ("your previous data should be intact"). Clear the throttle
		// instead so the next foreground or midnight run retries.
		console.warn('Failed to backfill imported recurrences', e);
		lastBackfillCivilDate = null;
	}
}

/**
 * Materialize past-due occurrences since the last run. Because
 * backfillRecurrences bounds generateOccurrences at
 * end-of-today, no future phantom rows are written (future occurrences are
 * derived on demand). Throttled to once per civil day (the shortest
 * recurrence period) so an app foreground bounce doesn't thrash the DB.
 * Never throws: its callers are event handlers with nowhere to report to.
 */
export async function backfillRecurringIfStale(get: StoreGet, set: StoreSet): Promise<void> {
	// Phase-1 state lacks pre-period occurrence rows; running the
	// slot-dedup against it would regenerate them. Startup backfill is owned
	// by completePhase2; this staleness path waits for full hydration.
	if (!get().isFullyHydrated) return;

	// The civil-date guard below is only stamped after the await, so two
	// overlapping runs would both pass it without the chain.
	return serializeWithBackfills(async () => {
		const today = toCivilDate(Date.now());
		if (lastBackfillCivilDate === today) return;
		try {
			const state = get();
			await backfillRecurrences(
				state.recurrenceTemplates,
				state.transactions,
				state.entities,
				set
			);
			lastBackfillCivilDate = today;
			// The civil day rolled over: yesterday's upcoming occurrences are
			// now due and materialized, so they must drop out of the pending
			// reminder set — and, being unconfirmed and due, they also raise
			// the badge count.
			await syncNotificationSurfaces(get);
		} catch (e) {
			// The throttle stays unstamped, so the next foreground or midnight
			// run retries.
			console.warn('Failed to backfill recurring transactions', e);
		}
	});
}
