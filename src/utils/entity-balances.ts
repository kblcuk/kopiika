import type {
	Entity,
	EntityType,
	EntityWithBalance,
	Plan,
	Transaction,
	MarketValueSnapshot,
} from '@/src/types';
import { getPeriodRange } from '@/src/types';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import { getReservationsByAccount } from './savings-transactions';
import { endOfLocalDay } from './due';

export interface SummaryData {
	balance: number;
	expenses: number;
	remaining: number;
}

/** Dashboard headline numbers from already-derived account and category balances. */
export function computeSummary(
	accountsWithBalance: EntityWithBalance[],
	categoriesWithBalance: EntityWithBalance[]
): SummaryData {
	// Balance: sum of account actuals with include_in_total as true (default)
	const balance = accountsWithBalance
		.filter((a) => (a.include_in_total ?? true) && a.is_investment !== true)
		.reduce((sum, a) => sum + a.actual, 0);

	// Expenses: sum of category actuals
	const expenses = categoriesWithBalance.reduce((sum, c) => sum + c.actual, 0);

	// Remaining: how much is left to spend across categories that have a plan
	// Overspent categories contribute 0 (not negative) so they don't reduce the total
	const remaining = categoriesWithBalance
		.filter((c) => c.planned > 0)
		.reduce((sum, c) => sum + Math.max(0, c.planned - c.actual), 0);

	return { balance, expenses, remaining };
}

export type BalancesByType = Record<EntityType, EntityWithBalance[]>;

type Settlement = 'actual' | 'upcoming' | 'unconfirmed';

/**
 * `dueUntil` is `endOfLocalDay(now)`: the same cutoff as `isDue`, which
 * converts two dates per call and over a multi-year history costs more than
 * the rest of the derivation.
 */
function settlement(t: Transaction, dueUntil: number): Settlement {
	if (t.timestamp > dueUntil) return 'upcoming';
	// `is_confirmed === undefined` is treated as confirmed here
	// (`!== false`) but as unconfirmed by the badge count (`=== false`).
	// Normalize to a non-optional boolean at the DB read boundary.
	return t.is_confirmed !== false ? 'actual' : 'unconfirmed';
}

interface Bucket extends Record<Settlement, number> {
	type: EntityType;
}

/**
 * Signed contribution of one transaction to one of its two entities:
 * - account/saving: net flow, incoming (+), outgoing (-)
 * - income: money flowing out is positive (from +), in is negative (to -)
 * - category: only incoming counts (to +); as a source it contributes 0
 */
function contribution(t: Transaction, entityId: string, type: EntityType): number {
	switch (type) {
		case 'account':
		case 'saving':
			return t.from_entity_id === entityId ? -t.amount_minor : t.amount_minor;
		case 'income':
			return t.from_entity_id === entityId ? t.amount_minor : -t.amount_minor;
		case 'category':
			return t.to_entity_id === entityId ? t.amount_minor : 0;
	}
}

/**
 * Balances for every entity, grouped by type, in board order. System and
 * deleted entities are left out.
 *
 * Accounts and savings are all-time; income and categories cover
 * `currentPeriod` only. `balanceSeed` stands in for history not loaded yet and
 * is a separate option because its rows carry a made-up date inside the month
 * before the loaded one: that month's categories must not count them.
 */
export function getEntitiesWithBalance(
	entities: Entity[],
	plans: Plan[],
	transactions: Transaction[],
	currentPeriod: string,
	{
		marketValueSnapshots = [],
		now = Date.now(),
		balanceSeed = [],
	}: {
		marketValueSnapshots?: MarketValueSnapshot[];
		now?: number;
		balanceSeed?: Transaction[];
	} = {}
): BalancesByType {
	const { start, end } = getPeriodRange(currentPeriod);
	const dueUntil = endOfLocalDay(now);
	const visibleEntities = entities
		.filter((e) => e.id !== BALANCE_ADJUSTMENT_ENTITY_ID && e.is_deleted !== true)
		.sort((a, b) => a.row - b.row || a.position - b.position);

	// One pass over `transactions` for all entities: a per-entity filter re-walks
	// a multi-year history once per bubble and dominates the month-switch cost.
	const buckets = new Map<string, Bucket>();
	for (const { id, type } of visibleEntities) {
		buckets.set(id, { type, actual: 0, upcoming: 0, unconfirmed: 0 });
	}

	const addRow = (t: Transaction, isSeed: boolean) => {
		const inPeriod = !isSeed && t.timestamp >= start && t.timestamp <= end;
		const status = settlement(t, dueUntil);
		if (status === 'upcoming' && t.timestamp > end) return;

		const credit = (entityId: string) => {
			const bucket = buckets.get(entityId);
			if (!bucket) return;
			const isAllTime = bucket.type === 'account' || bucket.type === 'saving';
			if (!isAllTime && !inPeriod) return;
			bucket[status] += contribution(t, entityId, bucket.type);
		};
		credit(t.from_entity_id);
		// Validation rejects from === to, but an imported self-referential row
		// must not debit its one bucket twice.
		if (t.to_entity_id !== t.from_entity_id) credit(t.to_entity_id);
	};
	for (const t of transactions) addRow(t, false);
	for (const t of balanceSeed) addRow(t, true);

	// All plans use the 'all-time' period: a static budget/goal for every month.
	// `find` semantics: the first plan of an entity wins.
	const plannedByEntity = new Map<string, number>();
	for (const p of plans) {
		if (p.period === 'all-time' && !plannedByEntity.has(p.entity_id)) {
			plannedByEntity.set(p.entity_id, p.planned_amount_minor);
		}
	}

	// Already reflected in `actual`: savings are real transactions. This is the
	// breakdown the funding section shows.
	const reservations = getReservationsByAccount([...transactions, ...balanceSeed], entities);

	const balances: BalancesByType = { income: [], account: [], category: [], saving: [] };
	for (const entity of visibleEntities) {
		const planned = plannedByEntity.get(entity.id) ?? 0;
		const { actual, upcoming, unconfirmed } = buckets.get(entity.id)!;

		// For investment accounts, find the latest market value snapshot
		let latestMarketValue: number | null = null;
		if (entity.type === 'account' && entity.is_investment) {
			const latest = marketValueSnapshots
				.filter((s) => s.entity_id === entity.id)
				.sort((a, b) => b.date - a.date)[0];
			if (latest) {
				latestMarketValue = latest.amount_minor;
			}
		}

		balances[entity.type].push({
			...entity,
			planned,
			actual,
			upcoming,
			unconfirmed,
			reserved:
				entity.type === 'account'
					? (reservations.get(entity.id) ?? []).reduce((sum, r) => sum + r.amount, 0)
					: 0,
			latestMarketValue,
			remaining: planned - actual,
		});
	}
	return balances;
}

/**
 * Confirmed, due money received in each of `periods`, in one pass. Keyed by
 * destination entity of any type, deleted and system ones included, so look up
 * ids rather than summing a map. For a category this is its `actual`.
 */
export function getInflowByPeriod(
	transactions: Transaction[],
	periods: string[],
	now: number = Date.now()
): Map<string, number>[] {
	const dueUntil = endOfLocalDay(now);
	const months = periods.map((period) => ({
		...getPeriodRange(period),
		inflow: new Map<string, number>(),
	}));
	for (const t of transactions) {
		const month = months.find((m) => t.timestamp >= m.start && t.timestamp <= m.end);
		if (!month || settlement(t, dueUntil) !== 'actual') continue;
		month.inflow.set(t.to_entity_id, (month.inflow.get(t.to_entity_id) ?? 0) + t.amount_minor);
	}
	return months.map((m) => m.inflow);
}
