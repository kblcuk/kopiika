import { useMemo } from 'react';
import { useStore } from '@/src/store';
import { useBalances } from '@/src/hooks/use-balances';
import { computeSummary, type SummaryData } from '@/src/utils/entity-balances';
import { SummaryHeaderView, type SummaryHeaderViewProps } from './summary-header-view';

// Hook to compute summary values
export function useSummary(): SummaryData {
	const { account, category } = useBalances();
	return useMemo(() => computeSummary(account, category), [account, category]);
}

export function SummaryHeader(
	props: Omit<SummaryHeaderViewProps, 'summary' | 'incomeVisible' | 'topInset' | 'editDisabled'>
) {
	const summary = useSummary();
	const incomeVisible = useStore((s) => s.incomeVisible);
	return <SummaryHeaderView {...props} summary={summary} incomeVisible={incomeVisible} />;
}
