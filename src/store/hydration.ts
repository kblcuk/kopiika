import type { Entity, MarketValueSnapshot, Plan, Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { getPeriodRange } from '@/src/types';
import * as db from '@/src/db';
import { markPerf } from '@/src/utils/perf-marks';
import { buildBalanceSeed } from './hydration-seed';
import {
	BALANCE_ADJUSTMENT_ENTITY_ID,
	createBalanceAdjustmentEntity,
} from '@/src/constants/system-entities';
import { applyOperation } from '@/src/sync/apply-operation';
import { resolveAppCurrency } from '@/src/utils/app-currency';
import { cancelAllNotifications, updateBadgeCount } from '@/src/services/notifications';
import {
	setScheduledReminderKey,
	getDefaultCurrency,
	setDefaultCurrency,
	getBubbleGestureMode,
} from '@/src/utils/app-prefs';
import { backfillImportedRecurrences, runStartupBackfill } from './backfill';
import { syncNotificationSurfaces } from './notification-sync';
import type { StoreGet, StoreSet } from './types';

// Module-level mutable promise — not reset by `useStore.setState(...)`
// in tests, so a rejected initialize poisons later tests. Move into store state.
let initializePromise: Promise<void> | null = null;

// Retained background promise for phase 2 + the startup recurrence
// backfill. `whenFullyHydrated` exposes it to callers that must wait for full
// hydration (the provider's reminder sweep, tests) without blocking gate-open.
let fullHydrationPromise: Promise<void> | null = null;

// Page size for the phase-2 full-table scan. The expo-sqlite driver
// is fully synchronous (prepareSync/executeSync/getAllSync), so a single
// `getAllTransactions()` over a large table runs entirely on the JS thread in
// one uninterrupted burst — measured ~535ms at 14.7k rows, blocking the
// gate-open paint that phase 2 is supposed to happen behind. Reading in
// bounded pages with a frame yield between each keeps every individual chunk
// of synchronous work short enough for React to interleave rendering.
const PHASE2_PAGE_SIZE = 2000;

// Cap on paged-read attempts before falling back to one
// atomic read. Each attempt is invalidated only by a genuine concurrent
// write (the store's mutation-epoch guard below), so sustained invalidation
// means a writer is landing roughly as often as the scan itself — a large
// batch import racing hydration is the realistic case. Bounding it stops
// that from livelocking phase 2 forever.
const PHASE2_MAX_PAGED_ATTEMPTS = 3;

// Yields once to the idle queue (falling back to a macrotask where
// `requestIdleCallback` doesn't exist, e.g. under bun test). Mirrors
// `runWhenIdle` in src/components/database-provider.tsx, duplicated as a
// small local helper rather than imported: that module pulls in
// `react-native`, which bun's plain-Node test environment can't load.
//
// Called through the `globalThis.xxx(...)` member expression rather than
// destructured into a local first: some environments (browser-hosted
// `requestIdleCallback`/`requestAnimationFrame`, notably) throw "Illegal
// invocation" if the function is invoked without its receiver.
function yieldToIdle(): Promise<void> {
	return new Promise<void>((resolve) => {
		if (globalThis.requestIdleCallback) {
			globalThis.requestIdleCallback(() => resolve(), { timeout: 2000 });
		} else {
			setTimeout(resolve, 0);
		}
	});
}

// Yields one frame (falling back to a macrotask). Used between later pages so
// React gets a chance to commit/paint between synchronous DB chunks.
function yieldToFrame(): Promise<void> {
	return new Promise<void>((resolve) => {
		if (globalThis.requestAnimationFrame) {
			globalThis.requestAnimationFrame(() => resolve());
		} else {
			setTimeout(resolve, 0);
		}
	});
}

/**
 * Keyset-paginated read of the whole transactions table.
 * Page 0 is fetched immediately with no yield at all — for an empty or small
 * board (the common case: a brand-new user, or any dataset under
 * PHASE2_PAGE_SIZE rows) the entire scan finishes in this one call, so
 * `isFullyHydrated` flips right behind phase 1 with no added latency. That
 * matters because EmptyBoardNudge gates its primary CTA on
 * `isFullyHydrated`; an unconditional idle wait before the first page was
 * delaying that CTA for exactly the users who need it fastest. Only once a
 * second page is known to be needed does this yield to idle (once) and then
 * to a frame between every later page, so React can interleave rendering
 * with the rest of a large scan.
 */
async function readFullTransactionTablePaged(): Promise<Transaction[]> {
	const full: Transaction[] = [];
	let cursor: db.TransactionPageCursor | null = null;
	for (let pageIndex = 0; ; pageIndex++) {
		if (pageIndex === 1) await yieldToIdle();
		else if (pageIndex > 1) await yieldToFrame();

		const page = await db.getTransactionsPageAfter(PHASE2_PAGE_SIZE, cursor);
		full.push(...page);
		if (page.length < PHASE2_PAGE_SIZE) break;
		const last = page[page.length - 1]!;
		cursor = { timestamp: last.timestamp, id: last.id };
	}
	return full;
}

/**
 * Phase 2 of hydration: replace the phase-1 partial rows + seed
 * with the full transaction table, then run the startup recurrence backfill
 * through the shared `backfillChain` (it must see full history — its slot
 * dedup would otherwise regenerate pre-period occurrences; and it must
 * serialize with `backfillRecurringIfStale`, since the gate is already open
 * by the time this runs — see `runStartupBackfill` in backfill.ts). Never
 * throws: if the full-table swap fails twice, phase-1 state
 * (correct, current-period-scoped) is kept and the error is logged; if the
 * swap succeeds but the backfill fails, that failure is logged separately —
 * "keeping phase-1 state" would be wrong once `isFullyHydrated` is true.
 *
 * Legacy materialized future occurrences are removed by migration 0021 (runs
 * before hydration), so the rows loaded here are already free of phantom
 * future rows.
 *
 * The read itself is paged (`getTransactionsPageAfter`, keyset-paginated —
 * see its doc comment) rather than a single `getAllTransactions()` call: the
 * expo-sqlite driver is synchronous end to end, so one big read is one long
 * uninterrupted JS-thread burst that delays the gate-open paint this phase is
 * meant to run behind.
 */
async function completePhase2(set: StoreSet, get: StoreGet): Promise<void> {
	const swapInFullTable = async (): Promise<void> => {
		// Every transaction mutation replaces the array, so its identity is a
		// free mutation epoch: if it changed while the read was in flight, a
		// write landed (all writers hit the DB before set) — re-read. This guard
		// wraps the WHOLE paged assembly below, not just one page: even with
		// keyset pagination (each page pinned to a row identity, not an offset —
		// a concurrent write only ever perturbs rows adjacent to its own cursor
		// position, never a distant window), the assembly as a whole can still
		// observe a table that changed mid-scan, so any reference change
		// anywhere during it discards the partial assembly and restarts from
		// the first page.
		//
		// Accepted residual: a transaction TIMESTAMP EDIT whose own DB write
		// lands mid-scan, straddling the cursor's already-consumed region (see
		// getTransactionsPageAfter's doc comment), can fall into neither the
		// pages already read nor the ones still to come — and if that writer's
		// own `set()` call (updating the row in the store) is delayed long
		// enough to land AFTER this function's snapshot check passes but
		// (unluckily) BEFORE its own `set()` normally would have raced it into a
		// retry, the row is briefly absent from `transactions` until the next
		// full hydration re-reads it correctly from the DB. This window is
		// vanishingly narrow (it requires the edit's OWN store update to be
		// delayed past this function's already-completed check) and self-healing
		// (the DB row itself is never wrong) — documented here rather than
		// defended against, since closing it fully would mean reintroducing the
		// whole-array identity comparison this keyset design replaced.
		for (let attempt = 1; attempt <= PHASE2_MAX_PAGED_ATTEMPTS; attempt++) {
			const snapshot = get().transactions;
			const full = await readFullTransactionTablePaged();
			if (get().transactions === snapshot) {
				markPerf('hydrate:phase2', `${full.length} rows`);
				set({ transactions: full, balanceSeed: [], isFullyHydrated: true });
				return;
			}
		}

		// Sustained-writer livelock guard: PHASE2_MAX_PAGED_ATTEMPTS consecutive
		// concurrent writes invalidated the paged assembly. Fall back to a
		// single atomic getAllTransactions() read — one synchronous snapshot,
		// under the same reference guard.
		// A single synchronous call has no internal window for a write to land
		// mid-read, so this fallback doesn't need (and isn't given) the same
		// bounded-attempt treatment; if it still loses the race, that's
		// reported as a read failure so the existing retry-once wrapper below
		// handles it, rather than looping here unbounded.
		console.warn(
			`Phase-2 paged read was invalidated ${PHASE2_MAX_PAGED_ATTEMPTS} times in a row by concurrent writes; falling back to one atomic read`
		);
		const fallbackSnapshot = get().transactions;
		const fallbackFull = await db.getAllTransactions();
		if (get().transactions === fallbackSnapshot) {
			markPerf('hydrate:phase2', `${fallbackFull.length} rows (atomic fallback)`);
			set({ transactions: fallbackFull, balanceSeed: [], isFullyHydrated: true });
			return;
		}
		throw new Error(
			'Phase-2 hydration: atomic fallback read also raced with a concurrent write'
		);
	};

	try {
		await swapInFullTable();
	} catch (firstError) {
		console.warn('Phase-2 hydration failed, retrying once:', firstError);
		try {
			await swapInFullTable();
		} catch (secondError) {
			// The swap never landed — phase-1 state (correct, current-period-scoped)
			// stays in place. Distinct from the backfill's error log below: once the
			// swap has succeeded, "keeping phase-1 state" would be a lie.
			console.error('Phase-2 hydration failed; keeping phase-1 state:', secondError);
			return;
		}
	}

	await runStartupBackfill(get, set);
}

/** The store's `initialize` action: phase 1 now, phase 2 in the background. */
export async function initializeStore(set: StoreSet, get: StoreGet): Promise<void> {
	if (initializePromise) {
		return initializePromise;
	}

	initializePromise = (async () => {
		// Clear both synchronously, before the first await, so a
		// re-initialize (e.g. replaceAllData's reset-then-rehydrate flow)
		// never leaves `isFullyHydrated`/`whenFullyHydrated()` pointing at the
		// PREVIOUS run between now and phase 1's `set` below — a caller that
		// reads either in that window must see "hydration is in progress",
		// not stale prior-run state.
		fullHydrationPromise = null;
		set({ isLoading: true, isFullyHydrated: false });
		try {
			console.info('Hydrating store from database');
			// Phase 1 loads everything derivation inspects row-by-row
			// (current period, unconfirmed, series rows) plus (from,to,currency)
			// sums of the confirmed pre-period rest. The gate opens on this —
			// balances are exact by linearity — and phase 2 streams the full
			// table in the background.
			const periodStart = getPeriodRange(get().currentPeriod).start;
			const [
				entities,
				plans,
				recentTransactions,
				seedGroups,
				rawTemplates,
				marketValueSnapshots,
				exclusionsByTemplate,
				currencyPref,
				bubbleGestureMode,
			] = await Promise.all([
				db.getAllEntities(),
				db.getAllPlans(),
				db.getTransactionsSince(periodStart),
				db.getBalanceSeedGroups(periodStart),
				db.getAllRecurrenceTemplates(),
				db.getAllMarketValueSnapshots(),
				db.getAllExclusionsByTemplate(),
				getDefaultCurrency(),
				getBubbleGestureMode(),
			]);
			markPerf(
				'hydrate:phase1',
				`${recentTransactions.length} rows + ${seedGroups.length} seed groups`
			);
			// Attach exclusions from the normalized table. Templates
			// without any exclusions get an empty array so consumers never
			// need to null-check.
			const recurrenceTemplates: RecurrenceTemplate[] = rawTemplates.map((t) => ({
				...t,
				exclusions: exclusionsByTemplate.get(t.id) ?? [],
			}));

			// The app currency comes from the row data; the pref only seeds the
			// window before any user entity exists. Resolve it before
			// creating the system entity so a post-reset re-create doesn't
			// reintroduce EUR into a non-EUR board.
			const appCurrency = resolveAppCurrency(entities, currencyPref);

			// Ensure balance adjustment system entity exists (may be missing after data reset)
			if (!entities.some((e) => e.id === BALANCE_ADJUSTMENT_ENTITY_ID)) {
				const systemEntity = createBalanceAdjustmentEntity(appCurrency);
				await db.createEntity(systemEntity);
				entities.push(systemEntity);
			}

			// Filter out orphaned plans that reference non-existent entities
			const entityIds = new Set(entities.map((e) => e.id));
			const validPlans = plans.filter((p) => entityIds.has(p.entity_id));

			set({
				entities,
				plans: validPlans,
				transactions: recentTransactions,
				balanceSeed: buildBalanceSeed(seedGroups, periodStart),
				recurrenceTemplates,
				marketValueSnapshots,
				appCurrency,
				bubbleGestureMode,
				isLoading: false,
				isFullyHydrated: false,
			});

			// Phase 2 + startup backfill continue past the gate; whenFullyHydrated
			// exposes completion to the provider's reminder sweep and tests.
			fullHydrationPromise = completePhase2(set, get);
		} catch (error) {
			console.error('Failed to initialize store:', error);
			set({ isLoading: false });
			throw error;
		} finally {
			initializePromise = null;
		}
	})();

	return initializePromise;
}

/** Resolves when phase 2 + startup backfill have finished. */
export function whenStoreFullyHydrated(): Promise<void> {
	return fullHydrationPromise ?? Promise.resolve();
}

/** Replace all data atomically — used by CSV import. */
export async function replaceStoreData(
	set: StoreSet,
	get: StoreGet,
	newEntities: Entity[],
	newPlans: Plan[],
	newTransactions: Transaction[],
	newRecurrenceTemplates: RecurrenceTemplate[],
	newMarketValueSnapshots: MarketValueSnapshot[] = []
): Promise<void> {
	// Cancel all scheduled notifications before replacing data —
	// side effect, local only by construction. Clearing the reminder
	// fingerprint first is what makes the sweep below unconditional: the OS
	// schedule is about to be emptied, so a re-import of the same data
	// (identical fingerprint) must not short-circuit and leave it empty.
	try {
		await setScheduledReminderKey(null);
		await cancelAllNotifications();
		await updateBadgeCount(0);
	} catch (e) {
		console.warn('Failed to cancel notifications on data replace', e);
	}

	const result = await applyOperation(
		{
			kind: 'import.replace_all',
			entities: newEntities,
			plans: newPlans,
			transactions: newTransactions,
			recurrenceTemplates: newRecurrenceTemplates,
			marketValueSnapshots: newMarketValueSnapshots,
		},
		'local',
		{ entities: get().entities, recurrenceTemplates: get().recurrenceTemplates }
	);
	if (result.kind !== 'import.replace_all') return;
	// The imported CSV replaces every currency-carrying row, so the
	// app-wide currency must be recomputed here — `initialize()` only
	// runs at cold start or after a data reset, neither of which this
	// path triggers. Leaving `appCurrency` stale would misrender
	// aggregate amounts and let `EntityCreateModal` create the next
	// entity in the old currency, which `transaction-validation.ts`
	// would then reject as a CURRENCY_MISMATCH.
	const importedCurrency = resolveAppCurrency(result.entities, get().appCurrency);
	set({
		entities: result.entities,
		plans: result.plans,
		transactions: result.transactions,
		recurrenceTemplates: result.recurrenceTemplates,
		marketValueSnapshots: result.marketValueSnapshots,
		appCurrency: importedCurrency,
		balanceSeed: [],
		isFullyHydrated: true,
	});
	await setDefaultCurrency(importedCurrency);
	// Materialize the imported templates' due occurrences, exactly as
	// `initialize` does after hydration. Without this the import is
	// the one path that leaves them nowhere: derivation skips occurrences that
	// are due, no row exists for them yet, and the civil-day throttle is
	// already stamped with today by `initialize`, so the next
	// `backfillRecurringIfStale()` short-circuits and the gap survives until a
	// cold start. Re-stamping the throttle keeps the invariant that it names
	// the civil day the last backfill actually ran on.
	await backfillImportedRecurrences(
		result.recurrenceTemplates,
		result.transactions,
		result.entities,
		set
	);
	// Badge included: the pre-import `updateBadgeCount(0)` describes the wiped
	// database, not the imported one, which can carry due unconfirmed rows.
	await syncNotificationSurfaces(get);
}
