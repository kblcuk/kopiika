import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/src/store';
import { useAllTimeTransactions } from '@/src/hooks/use-hydrated-history';
import {
	computeSummary,
	getEntitiesWithBalance,
	type SummaryData,
} from '@/src/utils/entity-balances';
import { SummaryHeaderView, type SummaryHeaderViewProps } from './summary-header-view';

// Hook to compute summary values
export function useSummary(): SummaryData {
	const { entities, plans, transactions, currentPeriod } = useStore(
		useShallow((state) => ({
			entities: state.entities,
			plans: state.plans,
			transactions: state.transactions,
			currentPeriod: state.currentPeriod,
		}))
	);
	const allTimeTransactions = useAllTimeTransactions();

	return useMemo(() => {
		// Accounts are all-time; categories are period-scoped and stay on the
		// loaded rows.
		const accountsWithBalance = getEntitiesWithBalance(
			entities,
			plans,
			allTimeTransactions,
			currentPeriod,
			'account'
		);
		const categoriesWithBalance = getEntitiesWithBalance(
			entities,
			plans,
			transactions,
			currentPeriod,
			'category'
		);
		return computeSummary(accountsWithBalance, categoriesWithBalance);
	}, [entities, plans, transactions, allTimeTransactions, currentPeriod]);
}

export function SummaryHeader(
	props: Omit<SummaryHeaderViewProps, 'summary' | 'incomeVisible' | 'topInset' | 'editDisabled'>
) {
	const summary = useSummary();
	const incomeVisible = useStore((s) => s.incomeVisible);
	return <SummaryHeaderView {...props} summary={summary} incomeVisible={incomeVisible} />;
}
