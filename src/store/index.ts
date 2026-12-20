import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useMemo, useRef } from 'react';
import type { EntityType, EntityWithBalance, Transaction } from '@/src/types';
import { getCurrentPeriod, getPeriodRange } from '@/src/types';
import * as db from '@/src/db';
import { civilDateToTimestamp, occurrenceSlotCivilDate, toCivilDate } from '@/src/utils/recurrence';
import { deriveVirtualOccurrences } from '@/src/utils/recurrence-derivation';
import { isDue } from '@/src/utils/due';
import { isSameEntitiesWithBalance } from './hydration-seed';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { buildRecurringTemplate, buildTransaction } from '@/src/utils/transaction-builder';
import { applyOperation } from '@/src/sync/apply-operation';
import { DEFAULT_CURRENCY } from '@/src/utils/format';
import { requestPermission, cancelNotification } from '@/src/services/notifications';
import {
	getRemindersEnabled,
	getHasRequestedPermission,
	setRemindersEnabled,
	setHasRequestedPermission,
	setDefaultCurrency,
	setBubbleGestureMode as persistBubbleGestureMode,
} from '@/src/utils/app-prefs';
import { DEFAULT_BUBBLE_GESTURE_MODE } from '@/src/utils/bubble-gestures';
import type { AppState } from './types';
import {
	cancelNotifications,
	getUnconfirmedCount,
	syncNotificationSurfaces,
	syncReminders,
} from './notification-sync';
import { backfillNewSeries, backfillRecurringIfStale, serializeWithBackfills } from './backfill';
import { initializeStore, replaceStoreData, whenStoreFullyHydrated } from './hydration';

export { getUnconfirmedCount };
export { _resetBackfillThrottleForTests } from './backfill';

/**
 * The timestamp to record a series exclusion under when a materialized
 * occurrence is deleted or split. Keyed to the occurrence's SLOT (read from its
 * deterministic id) rather than its current timestamp, so an occurrence whose
 * date the user edited still excludes the slot it was generated for. Without
 * this, deleting a date-edited occurrence records the exclusion against the
 * dragged date and `backfillRecurrences` resurrects the original slot on the
 * next launch. Legacy random-id rows fall back to their timestamp (their slot is
 * only knowable that way). Exclusions match by civil date, so the exact
 * time-of-day of the returned timestamp is irrelevant.
 */
function seriesExclusionTimestamp(transaction: Transaction): number {
	const seriesId = transaction.series_id;
	if (!seriesId) return transaction.timestamp;
	const slot = occurrenceSlotCivilDate(transaction.id, seriesId);
	return slot ? civilDateToTimestamp(slot) : transaction.timestamp;
}

export const useStore = create<AppState>((set, get) => {
	// DRY helper — builds the read-only context snapshot applyOperation needs.
	// Defined inside the creator so `get` is in scope; the resolved object is
	// identical to the inline spread it replaces.
	const buildApplyContext = () => ({
		entities: get().entities,
		recurrenceTemplates: get().recurrenceTemplates,
	});

	return {
		// Initial state
		entities: [],
		plans: [],
		transactions: [],
		recurrenceTemplates: [],
		marketValueSnapshots: [],
		balanceSeed: [],
		currentPeriod: getCurrentPeriod(),
		isLoading: true,
		isFullyHydrated: false,
		draggedEntity: null,
		incomeVisible: false,
		appCurrency: DEFAULT_CURRENCY,
		bubbleGestureMode: DEFAULT_BUBBLE_GESTURE_MODE,

		initialize: () => initializeStore(set, get),

		whenFullyHydrated: whenStoreFullyHydrated,

		// On the backfill chain as a whole, not just its own backfill step: a
		// backfill already running against the pre-import state would otherwise
		// write its rows after the import's wipe.
		replaceAllData: (...args) =>
			serializeWithBackfills(() => replaceStoreData(set, get, ...args)),

		setCurrentPeriod: (period) => set({ currentPeriod: period }),
		setDraggedEntity: (entity) => set({ draggedEntity: entity }),
		toggleIncomeVisible: () => set((state) => ({ incomeVisible: !state.incomeVisible })),

		// Entity actions
		addEntity: async (entity) => {
			const result = await applyOperation(
				{ kind: 'entity.create', entity },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'entity.create') return;
			set((state) => ({ entities: [...state.entities, result.created] }));
		},

		updateEntity: async (entity) => {
			const result = await applyOperation(
				{ kind: 'entity.update', entity },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'entity.update') return;
			const stamped = result.updated;
			set((state) => ({
				entities: state.entities.map((e) => (e.id === stamped.id ? stamped : e)),
			}));
			// A rename changes the body of every reminder that names this entity
			// (`${fromName} → ${toName}: ${amount}`), so the sweep has to run even
			// though the set of occurrences is unchanged.
			await syncReminders(get);
		},

		updateEntityWithOptions: async (entity, options) => {
			const result = await applyOperation(
				{ kind: 'entity.update', entity, options },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'entity.update') return;
			const stamped = result.updated;
			set((state) => ({
				entities: state.entities.map((e) => (e.id === stamped.id ? stamped : e)),
				marketValueSnapshots: options?.deleteMarketValueSnapshots
					? state.marketValueSnapshots.filter((s) => s.entity_id !== entity.id)
					: state.marketValueSnapshots,
			}));
			// Same `entity.update` op as `updateEntity`, so a rename can arrive
			// through here too.
			await syncReminders(get);
		},

		deleteEntity: async (id) => {
			// Guards (system entity, already-inactive) live in applyOperation now.
			const result = await applyOperation(
				{ kind: 'entity.delete', id },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'entity.delete' || result.entities === null) return;
			const nextEntities = result.entities;
			// Functional updater so a concurrent `plans` mutation isn't
			// clobbered by a stale pre-await snapshot.
			set((state) => ({
				entities: nextEntities,
				plans: state.plans.filter((p) => p.entity_id !== id),
			}));
		},

		// LOCAL-ONLY (never an op): row/position are per-device fields per the
		// sync field-locality decision — they never sync, so this action
		// deliberately bypasses applyOperation.
		reorderEntitiesByIds: async (type, orderedIds, maxRows) => {
			const state = get();

			// Convert flat ordered list to row/position assignments
			// Horizontal grid: items flow left-to-right (columns), then top-to-bottom (rows within column)
			// Index i maps to: col = floor(i / maxRows), row = i % maxRows
			// In DB: position = column index, row = row within that column
			const updates: { id: string; row: number; position: number }[] = [];

			for (const [i, id] of orderedIds.entries()) {
				const entity = state.entities.find((e) => e.id === id && !e.is_deleted);
				if (!entity || entity.type !== type) continue;

				const position = Math.floor(i / maxRows); // column index
				const row = i % maxRows; // row within column

				// Only add to updates if position actually changed
				if (entity.row !== row || entity.position !== position) {
					updates.push({ id, row, position });
				}
			}

			if (updates.length === 0) return;

			// Batch update all positions, then mirror DB-stamped rows into state.
			const stamped = await db.updateEntityPositions(updates);
			const stampedMap = new Map(stamped.map((row) => [row.id, row]));
			set((state) => ({
				entities: state.entities.map((e) => stampedMap.get(e.id) ?? e),
			}));
		},

		// Plan actions
		setPlan: async (plan) => {
			// Entity-exists validation lives in applyOperation now.
			const result = await applyOperation(
				{ kind: 'plan.set', plan },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'plan.set' || !result.plan) return;
			const stamped = result.plan;
			set((state) => {
				const existingIndex = state.plans.findIndex((p) => p.id === stamped.id);
				if (existingIndex >= 0) {
					const newPlans = [...state.plans];
					newPlans[existingIndex] = stamped;
					return { plans: newPlans };
				}
				return { plans: [...state.plans, stamped] };
			});
		},

		deletePlan: async (id) => {
			const result = await applyOperation(
				{ kind: 'plan.delete', id },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'plan.delete') return;
			set((state) => ({
				plans: state.plans.filter((plan) => plan.id !== id),
			}));
		},

		// Transaction actions
		addTransaction: async (transaction) => {
			const result = await applyOperation(
				{ kind: 'transaction.create', transaction },
				'local',
				buildApplyContext()
			);
			// Narrowing only: applyOperation returns the OpResult matching the op kind,
			// so this guard never trips at runtime — it exists to narrow the union for TS.
			if (result.kind !== 'transaction.create') return;
			set((state) => ({ transactions: [result.created, ...state.transactions] }));
			// Badge included: the caller sets `is_confirmed`, and an
			// unconfirmed row that is already due raises the unconfirmed-and-due
			// count.
			await syncNotificationSurfaces(get);
		},

		materializeOccurrence: async (occurrence) => {
			// A virtual occurrence (derived, isVirtual: true) has no DB row. Insert
			// one with its deterministic id so the normal id-based edit/delete/
			// confirm paths can operate on a real row. Idempotent against in-memory
			// state: if the store already tracks this id, return that row instead of
			// re-inserting (all write paths flow through this state, so this also
			// avoids a duplicate-id INSERT against the DB).
			const existing = get().transactions.find((t) => t.id === occurrence.id);
			if (existing) return existing;

			const row = buildTransaction(
				{
					id: occurrence.id,
					from_entity_id: occurrence.from_entity_id,
					to_entity_id: occurrence.to_entity_id,
					amount_minor: occurrence.amount_minor,
					currency: occurrence.currency,
					timestamp: occurrence.timestamp,
					note: occurrence.note ?? undefined,
					series_id: occurrence.series_id ?? undefined,
					is_confirmed: occurrence.is_confirmed ?? false,
				},
				Date.now()
			);
			const result = await applyOperation(
				{ kind: 'transaction.create', transaction: row },
				'local',
				buildApplyContext()
			);
			// Must return a Transaction, so silent return is not an option; branch is unreachable.
			if (result.kind !== 'transaction.create') {
				throw new Error('applyOperation returned mismatched result for transaction.create');
			}
			set((state) => ({ transactions: [result.created, ...state.transactions] }));
			// No reminder sweep: the real row carries the virtual occurrence's own
			// deterministic id and timestamp, and derivation dedups on that slot, so
			// the reminder set is identical before and after — within
			// `reminder-schedule.ts`'s derivation horizon, which is the only range
			// virtual occurrences come from (real unconfirmed rows are unbounded,
			// so a narrower horizon would make materialization additive). The action
			// that follows materialization (edit/delete/confirm) sweeps.
			return result.created;
		},

		excludeOccurrence: async (occurrence) => {
			// Deleting a single virtual (future) occurrence is purely an exclusion:
			// there is no materialized row to remove, so record the skip directly
			// rather than materialize-then-delete. Derivation then omits this civil
			// date. (Edit/confirm still materialize, since they need a real row.)
			const seriesId = occurrence.series_id;
			if (!seriesId) return;
			const exclusionTs = occurrence.timestamp;
			const result = await applyOperation(
				{ kind: 'recurrence.exclude', seriesId, timestamp: exclusionTs },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'recurrence.exclude') return;
			set((state) => ({
				recurrenceTemplates: state.recurrenceTemplates.map((t) => {
					if (t.id !== seriesId) return t;
					const existing = t.exclusions ?? [];
					if (existing.includes(exclusionTs)) return t;
					return { ...t, exclusions: [...existing, exclusionTs] };
				}),
			}));
			// The excluded occurrence was (by definition) still upcoming, so it was
			// in the pending reminder set — drop its reminder. Reminders
			// only: the badge counts real rows, and a virtual occurrence has none, so
			// `transactions` — and therefore the count — is untouched here.
			await syncReminders(get);
		},

		createTransactionBatch: async (transactions) => {
			if (transactions.length === 0) return;

			const result = await applyOperation(
				{ kind: 'transaction.batch_create', transactions },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'transaction.batch_create') return;
			set((state) => ({ transactions: [...result.created, ...state.transactions] }));

			// Side effect — local only by construction (inbound ops call applyOperation
			// directly and never reach this store action). Badge included:
			// a batch can carry unconfirmed rows that are already due (later today,
			// or an import row with `is_confirmed: false` in the past).
			await syncNotificationSurfaces(get);
		},

		updateTransaction: async (id, updates) => {
			const result = await applyOperation(
				{ kind: 'transaction.update', id, updates },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'transaction.update' || !result.updated) return;
			const stamped = result.updated;
			set((state) => ({
				transactions: state.transactions.map((t) => (t.id === stamped.id ? stamped : t)),
			}));
			// A date edit moves the occurrence's reminder instant and can
			// carry it across the due boundary in either direction — as can an
			// `is_confirmed` edit — so the badge moves with it.
			await syncNotificationSurfaces(get);
		},

		deleteTransaction: async (id) => {
			const transaction = get().transactions.find((t) => t.id === id);
			// Side effect — local only by construction.
			if (transaction?.notification_id) {
				try {
					await cancelNotification(transaction.notification_id);
				} catch (e) {
					console.warn('Failed to cancel notification', e);
				}
			}
			await applyOperation({ kind: 'transaction.delete', id }, 'local', buildApplyContext());
			set((state) => ({
				transactions: state.transactions.filter((t) => t.id !== id),
			}));
			// Deleting a due unconfirmed row lowers the count.
			await syncNotificationSurfaces(get);
		},

		replaceTransactionWithSplit: async (originalId, rows) => {
			const state = get();
			const original = state.transactions.find((t) => t.id === originalId);
			if (!original) {
				console.warn(`Cannot split non-existent transaction: ${originalId}`);
				return;
			}
			if (rows.length === 0) {
				console.warn('replaceTransactionWithSplit called with no rows; aborting');
				return;
			}

			// Cancel the original's scheduled notification (if any) BEFORE mutating the DB
			// so a system-side failure surfaces before we touch persistent state.
			// Side effect — local only by construction.
			if (original.notification_id) {
				try {
					await cancelNotification(original.notification_id);
				} catch (e) {
					console.warn('Failed to cancel notification', e);
				}
			}

			const seriesExclusion = original.series_id
				? {
						templateId: original.series_id,
						timestamp: seriesExclusionTimestamp(original),
					}
				: undefined;

			const result = await applyOperation(
				{ kind: 'transaction.split', originalId, rows, seriesExclusion },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'transaction.split') return;
			const stamped = result.created;

			set((s) => {
				const transactionsNext = [
					...stamped,
					...s.transactions.filter((t) => t.id !== originalId),
				];
				let recurrenceTemplatesNext = s.recurrenceTemplates;
				if (seriesExclusion) {
					recurrenceTemplatesNext = s.recurrenceTemplates.map((t) => {
						if (t.id !== seriesExclusion.templateId) return t;
						const existing = t.exclusions ?? [];
						// Idempotent merge — mirrors the DB's INSERT OR IGNORE.
						if (existing.includes(seriesExclusion.timestamp)) return t;
						return { ...t, exclusions: [...existing, seriesExclusion.timestamp] };
					});
				}
				return {
					transactions: transactionsNext,
					recurrenceTemplates: recurrenceTemplatesNext,
				};
			});

			// One due unconfirmed row leaves and N rows arrive, each with its own
			// date and confirmation state — the count rarely survives a split.
			await syncNotificationSurfaces(get);
		},

		// Recurrence actions
		addRecurringTransaction: async (transaction, recurrence) => {
			const template = buildRecurringTemplate({
				from_entity_id: transaction.from_entity_id,
				to_entity_id: transaction.to_entity_id,
				amount_minor: transaction.amount_minor,
				currency: transaction.currency,
				note: transaction.note ?? undefined,
				timestamp: transaction.timestamp,
				rule: recurrence.rule,
				endDate: recurrence.endDate,
				endCount: recurrence.endCount,
			});
			const result = await applyOperation(
				{ kind: 'recurrence.create', template },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'recurrence.create') return;
			const stampedTemplate = result.created;

			set((state) => ({
				recurrenceTemplates: [...state.recurrenceTemplates, stampedTemplate],
			}));

			// A template whose first occurrence is already due (start ≤ now) should
			// materialize immediately as an unconfirmed past-due row; future
			// occurrences are derived on demand, never stored. Only this step is
			// queued: the permission prompt below can wait on the user for as
			// long as they like, and must not hold every other backfill back.
			await backfillNewSeries({ ...stampedTemplate, exclusions: [] }, get, set);

			// Request permission on first recurring transaction (contextual ask) —
			// side effect, local only by construction.
			const remindersEnabled = await getRemindersEnabled();
			const hasAsked = await getHasRequestedPermission();
			if (remindersEnabled && !hasAsked) {
				const granted = await requestPermission();
				await setHasRequestedPermission(true);
				if (!granted) {
					await setRemindersEnabled(false);
				}
			}

			// After the contextual ask, not before: on the very first recurring
			// transaction the sweep would otherwise schedule without permission,
			// then persist a fingerprint claiming those reminders exist.
			// Badge included: the backfill above materializes every
			// past-due occurrence of the new series as an unconfirmed due row.
			await syncNotificationSurfaces(get);
		},

		backfillRecurringIfStale: () => backfillRecurringIfStale(get, set),

		updateTransactionWithScope: async (id, updates, scope) => {
			const state = get();
			const transaction = state.transactions.find((t) => t.id === id);
			if (!transaction) return;

			if (scope === 'single' || !transaction.series_id) {
				await get().updateTransaction(id, updates);
				return;
			}

			// scope === 'future': one atomic-intent op updates template + future rows.
			const result = await applyOperation(
				{ kind: 'recurrence.update_future', anchorId: id, updates },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'recurrence.update_future') return;

			const stampedTxnMap = new Map(result.transactions.map((t) => [t.id, t]));
			const updatedTemplate = result.template;
			set((state) => ({
				recurrenceTemplates: updatedTemplate
					? state.recurrenceTemplates.map((t) =>
							t.id === updatedTemplate.id
								? { ...updatedTemplate, exclusions: t.exclusions ?? [] }
								: t
						)
					: state.recurrenceTemplates,
				transactions: state.transactions.map((t) => stampedTxnMap.get(t.id) ?? t),
			}));
			// Single scope returned above, having synced via `updateTransaction`. A
			// scoped date edit crosses the due boundary the same way.
			await syncNotificationSurfaces(get);
		},

		deleteTransactionWithScope: async (id, scope) => {
			const state = get();
			const transaction = state.transactions.find((t) => t.id === id);
			if (!transaction) return;

			if (scope === 'single' || !transaction.series_id) {
				// Side effect — local only by construction.
				if (transaction.notification_id) {
					try {
						await cancelNotification(transaction.notification_id);
					} catch (e) {
						console.warn('Failed to cancel notification', e);
					}
				}
				// For a series row, delete + exclusion-insert happen in a
				// single SQLite tx inside the op, so a crash between them can't strand
				// the row (deleted) and the exclusion (missing) — which would let
				// backfillRecurrences silently resurrect the occurrence on next launch.
				const seriesExclusion = transaction.series_id
					? {
							templateId: transaction.series_id,
							timestamp: seriesExclusionTimestamp(transaction),
						}
					: undefined;
				await applyOperation(
					{ kind: 'transaction.delete', id, seriesExclusion },
					'local',
					buildApplyContext()
				);
				set((state) => ({
					transactions: state.transactions.filter((t) => t.id !== id),
					recurrenceTemplates: seriesExclusion
						? state.recurrenceTemplates.map((t) => {
								if (t.id !== seriesExclusion.templateId) return t;
								const existing = t.exclusions ?? [];
								if (existing.includes(seriesExclusion.timestamp)) return t;
								return {
									...t,
									exclusions: [...existing, seriesExclusion.timestamp],
								};
							})
						: state.recurrenceTemplates,
				}));
				// Deleting a due unconfirmed occurrence lowers the count.
				await syncNotificationSurfaces(get);
				return;
			}

			// scope === 'future'
			const seriesId = transaction.series_id;

			const result = await applyOperation(
				{
					kind: 'recurrence.delete_future',
					seriesId,
					fromTimestamp: transaction.timestamp,
				},
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'recurrence.delete_future') return;
			const stampedTemplate = result.template;

			set((state) => ({
				transactions: state.transactions.filter(
					(t) => !(t.series_id === seriesId && t.timestamp >= transaction.timestamp)
				),
				recurrenceTemplates: state.recurrenceTemplates.map((t) =>
					stampedTemplate && t.id === stampedTemplate.id
						? { ...stampedTemplate, exclusions: t.exclusions ?? [] }
						: t
				),
			}));
			// Side effect, local only by construction. Only after the commit: a
			// rolled-back delete keeps the rows, and they keep their reminders.
			await cancelNotifications(
				state.transactions.filter(
					(t) => t.series_id === seriesId && t.timestamp >= transaction.timestamp
				)
			);
			// "Future" is anchored on the tapped row, which can itself be past-due —
			// so this can drop several unconfirmed due rows at once.
			await syncNotificationSurfaces(get);
		},

		deactivateTemplatesForEntity: async (entityId) => {
			const state = get();
			const now = Date.now();
			const templates = state.recurrenceTemplates.filter(
				(t) =>
					!t.is_deleted && (t.from_entity_id === entityId || t.to_entity_id === entityId)
			);
			if (templates.length === 0) return;

			// One op, so all of the entity's series commit or roll back together and
			// the store can't fall out of step with a half-applied loop.
			const templateIds = new Set(templates.map((t) => t.id));
			const result = await applyOperation(
				{ kind: 'recurrence.deactivate', seriesIds: [...templateIds], fromTimestamp: now },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'recurrence.deactivate') return;

			const stampedMap = new Map(result.templates.map((t) => [t.id, t]));
			const isRemoved = (t: Transaction) =>
				!!t.series_id && templateIds.has(t.series_id) && t.timestamp >= now;
			set((state) => ({
				transactions: state.transactions.filter((t) => !isRemoved(t)),
				recurrenceTemplates: state.recurrenceTemplates.map((t) => {
					const stamped = stampedMap.get(t.id);
					return stamped ? { ...stamped, exclusions: t.exclusions ?? [] } : t;
				}),
			}));
			// Side effect, local only by construction; after the commit.
			await cancelNotifications(state.transactions.filter(isRemoved));
			// Rows from `now` onward go, and anything left today is still due, so the
			// count can drop even though nothing strictly in the past is touched.
			await syncNotificationSurfaces(get);
		},

		// Confirmation actions
		confirmTransaction: async (id) => {
			const transaction = get().transactions.find((t) => t.id === id);
			// Side effect — local only by construction.
			if (transaction?.notification_id) {
				try {
					await cancelNotification(transaction.notification_id);
				} catch (e) {
					console.warn('Failed to cancel notification', e);
				}
			}
			const result = await applyOperation(
				{ kind: 'transaction.confirm', ids: [id] },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'transaction.confirm') return;
			const stampedMap = new Map(result.confirmed.map((t) => [t.id, t]));
			set((state) => ({
				transactions: state.transactions.map((t) => stampedMap.get(t.id) ?? t),
			}));
			// Confirming an occurrence EARLY (before its due day) takes it out of the
			// pending set, so its reminder has to go with it.
			await syncNotificationSurfaces(get);
		},

		confirmAllDueTransactions: async () => {
			const now = Date.now();
			const dueTxs = get().transactions.filter(
				(t) => t.is_confirmed === false && isDue(t.timestamp, now)
			);
			if (dueTxs.length === 0) return;

			// Cancel notifications for transactions being confirmed — local only.
			for (const tx of dueTxs) {
				if (tx.notification_id) {
					try {
						await cancelNotification(tx.notification_id);
					} catch (e) {
						console.warn('Failed to cancel notification', e);
					}
				}
			}

			const result = await applyOperation(
				{ kind: 'transaction.confirm', ids: dueTxs.map((t) => t.id) },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'transaction.confirm') return;
			const stampedMap = new Map(result.confirmed.map((t) => [t.id, t]));
			set((state) => ({
				transactions: state.transactions.map((t) => stampedMap.get(t.id) ?? t),
			}));
			await syncNotificationSurfaces(get);
		},

		// LOCAL-ONLY (never an op): is_default is a per-device field per the
		// sync field-locality decision — atomic clear-and-set in a single DB
		// transaction, deliberately outside applyOperation.
		setDefaultAccount: async (accountId) => {
			const stamped = await db.setDefaultAccount(accountId);
			const stampedMap = new Map(stamped.map((e) => [e.id, e]));
			set((state) => ({
				entities: state.entities.map((e) => stampedMap.get(e.id) ?? e),
			}));
		},

		// Single app-wide currency. Relabels every row through the
		// chokepoint (currency is a shared field, so this must not bypass
		// applyOperation) and records the choice in prefs so a later data reset
		// starts from the user's currency rather than EUR.
		setAppCurrency: async (code) => {
			const result = await applyOperation(
				{ kind: 'currency.set_all', currency: code },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'currency.set_all') return;
			set({
				appCurrency: code,
				entities: result.entities,
				transactions: result.transactions,
				recurrenceTemplates: result.recurrenceTemplates,
				marketValueSnapshots: result.marketValueSnapshots,
			});
			await setDefaultCurrency(code);
		},

		// Purely local UI preference — no operation, nothing to sync. Applied to
		// state first so the board responds immediately; the file write is the
		// slow part and a failure there only costs the choice on next launch.
		setBubbleGestureMode: async (mode) => {
			set({ bubbleGestureMode: mode });
			await persistBubbleGestureMode(mode);
		},

		// Savings reservation — the op carries the intent (target total); delta
		// computation (against the DB, so phase-1 hydration doesn't skew it) and
		// row construction live in applyOperation.
		reserveToSaving: async (accountEntityId, savingEntityId, desiredTotalMinor) => {
			const result = await applyOperation(
				{ kind: 'reservation.set', accountEntityId, savingEntityId, desiredTotalMinor },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'reservation.set' || !result.created) return;
			const stamped = result.created;
			set((s) => ({ transactions: [stamped, ...s.transactions] }));
		},

		// Market value snapshot actions
		addMarketValueSnapshot: async (snapshot) => {
			const result = await applyOperation(
				{ kind: 'market_value.create', snapshot },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'market_value.create') return;
			set((state) => ({
				marketValueSnapshots: [result.created, ...state.marketValueSnapshots],
			}));
		},

		updateMarketValueSnapshot: async (id, updates) => {
			const result = await applyOperation(
				{ kind: 'market_value.update', id, updates },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'market_value.update' || !result.updated) return;
			const stamped = result.updated;
			set((state) => ({
				marketValueSnapshots: state.marketValueSnapshots.map((s) =>
					s.id === stamped.id ? stamped : s
				),
			}));
		},

		deleteMarketValueSnapshot: async (id) => {
			const result = await applyOperation(
				{ kind: 'market_value.delete', id },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'market_value.delete') return;
			set((state) => ({
				marketValueSnapshots: state.marketValueSnapshots.filter((s) => s.id !== id),
			}));
		},

		deleteAllMarketValueSnapshots: async (entityId) => {
			const result = await applyOperation(
				{ kind: 'market_value.delete_all', entityId },
				'local',
				buildApplyContext()
			);
			if (result.kind !== 'market_value.delete_all') return;
			set((state) => ({
				marketValueSnapshots: state.marketValueSnapshots.filter(
					(s) => s.entity_id !== entityId
				),
			}));
		},
	};
});

// Selectors - using useShallow and useMemo to prevent infinite loops

export function useUnconfirmedCount(): number {
	const transactions = useStore((state) => state.transactions);
	return useMemo(() => getUnconfirmedCount(transactions), [transactions]);
}

// React hook that wraps the pure function
export function useEntitiesWithBalance(type: EntityType): EntityWithBalance[] {
	const {
		entities,
		plans,
		transactions,
		balanceSeed,
		currentPeriod,
		marketValueSnapshots,
		recurrenceTemplates,
	} = useStore(
		useShallow((state) => ({
			entities: state.entities,
			plans: state.plans,
			transactions: state.transactions,
			balanceSeed: state.balanceSeed,
			currentPeriod: state.currentPeriod,
			marketValueSnapshots: state.marketValueSnapshots,
			recurrenceTemplates: state.recurrenceTemplates,
		}))
	);

	const derived = useMemo(() => {
		const { start, end } = getPeriodRange(currentPeriod);
		const now = Date.now();
		const exclusionsByTemplate = new Map(
			recurrenceTemplates.map((t) => [t.id, new Set((t.exclusions ?? []).map(toCivilDate))])
		);
		const virtual = deriveVirtualOccurrences(
			recurrenceTemplates,
			exclusionsByTemplate,
			transactions,
			start,
			end,
			now
		);
		// `balanceSeed` rows are always pre-period (they're the seedable
		// complement built in hydration-seed.ts), so income/category buckets —
		// which are period-scoped — already skip them whether or not they're in
		// the array; only account/saving are all-time and actually need them.
		// Gating explicitly here (rather than relying on that timestamp filter)
		// future-proofs month navigation: nothing about `getEntitiesWithBalance`
		// guarantees "pre-period" stays true if the seed's shape ever changes.
		const withSeed =
			type === 'account' || type === 'saving'
				? [...transactions, ...balanceSeed, ...virtual]
				: [...transactions, ...virtual];
		return getEntitiesWithBalance(
			entities,
			plans,
			withSeed,
			currentPeriod,
			type,
			marketValueSnapshots
		);
	}, [
		entities,
		plans,
		transactions,
		balanceSeed,
		currentPeriod,
		type,
		marketValueSnapshots,
		recurrenceTemplates,
	]);

	// The phase-2 swap replaces the seed with real rows deriving the
	// same values; returning the previous identity keeps the memoized bubbles
	// (and Sortable.Grid) from recommitting the whole board post-paint.
	const prevRef = useRef<EntityWithBalance[] | null>(null);
	if (prevRef.current !== null && isSameEntitiesWithBalance(prevRef.current, derived)) {
		return prevRef.current;
	}
	prevRef.current = derived;
	return derived;
}
