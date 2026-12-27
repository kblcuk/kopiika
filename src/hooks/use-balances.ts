import { shallow } from 'zustand/shallow';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/src/store';
import { isSameEntitiesWithBalance } from '@/src/store/hydration-seed';
import type { AppState } from '@/src/store/types';
import { getPeriodRange } from '@/src/types';
import { getEntitiesWithBalance, type BalancesByType } from '@/src/utils/entity-balances';
import { toCivilDate } from '@/src/utils/recurrence';
import { deriveVirtualOccurrences } from '@/src/utils/recurrence-derivation';

type BalanceInputs = Pick<
	AppState,
	| 'entities'
	| 'plans'
	| 'transactions'
	| 'balanceSeed'
	| 'currentPeriod'
	| 'marketValueSnapshots'
	| 'recurrenceTemplates'
>;

function deriveBalances(inputs: BalanceInputs, now: number): BalancesByType {
	const {
		entities,
		plans,
		transactions,
		balanceSeed,
		currentPeriod,
		marketValueSnapshots,
		recurrenceTemplates,
	} = inputs;
	const { start, end } = getPeriodRange(currentPeriod);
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
	return getEntitiesWithBalance(entities, plans, [...transactions, ...virtual], currentPeriod, {
		marketValueSnapshots,
		now,
		balanceSeed,
	});
}

/**
 * The phase-2 swap replaces the seed with real rows deriving the same values.
 * Keeping the previous identity of each unchanged list keeps the memoized
 * bubbles (and Sortable.Grid) from recommitting the whole board.
 */
function keepUnchanged(previous: BalancesByType, next: BalancesByType): BalancesByType {
	const pick = (type: keyof BalancesByType) =>
		isSameEntitiesWithBalance(previous[type], next[type]) ? previous[type] : next[type];
	return {
		income: pick('income'),
		account: pick('account'),
		category: pick('category'),
		saving: pick('saving'),
	};
}

let latest: { inputs: BalanceInputs; today: string; balances: BalancesByType } | null = null;

/**
 * Entity balances for the store's current period, grouped by type.
 *
 * The result is cached per module, not per component: the board, its header
 * and the modals over it read the same store state, and a `useMemo` in each
 * would walk the whole history once per consumer. Due-ness is a civil-day
 * comparison, so the day is the only part of the clock the cache depends on.
 */
export function useBalances(): BalancesByType {
	const inputs = useStore(
		useShallow((s): BalanceInputs => ({
			entities: s.entities,
			plans: s.plans,
			transactions: s.transactions,
			balanceSeed: s.balanceSeed,
			currentPeriod: s.currentPeriod,
			marketValueSnapshots: s.marketValueSnapshots,
			recurrenceTemplates: s.recurrenceTemplates,
		}))
	);
	const now = Date.now();
	const today = toCivilDate(now);
	if (latest && latest.today === today && shallow(latest.inputs, inputs)) return latest.balances;

	const derived = deriveBalances(inputs, now);
	const balances = latest ? keepUnchanged(latest.balances, derived) : derived;
	latest = { inputs, today, balances };
	return balances;
}
