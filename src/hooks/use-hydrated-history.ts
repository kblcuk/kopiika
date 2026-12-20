import { useMemo } from 'react';
import { useStore } from '@/src/store';
import type { Transaction } from '@/src/types';

/**
 * `transactions` plus the phase-1 balance seed. Until phase 2 lands, the
 * seed stands in for older confirmed history as one row per
 * (from, to, currency) sum, so any all-time sum per entity or per entity
 * pair (a saving's balance, a reservation) is exact. It is the wrong input
 * for a per-period figure or a row list: a seed row is no real transaction,
 * and it is dated in the month before the current one.
 */
export function useAllTimeTransactions(): Transaction[] {
	const transactions = useStore((s) => s.transactions);
	const balanceSeed = useStore((s) => s.balanceSeed);
	return useMemo(
		() => (balanceSeed.length === 0 ? transactions : [...transactions, ...balanceSeed]),
		[transactions, balanceSeed]
	);
}

/**
 * Whether the store holds every row dated in `period`. Phase 1 loads the
 * current period and later in full, but only unconfirmed and series rows
 * from before it; per-period figures for an earlier month are wrong until
 * phase 2 lands.
 */
export function useIsPeriodLoaded(period: string): boolean {
	return useStore((s) => s.isFullyHydrated || period >= s.currentPeriod);
}
