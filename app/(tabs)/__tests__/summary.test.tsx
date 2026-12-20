import React from 'react';
import { render, waitFor, act, fireEvent } from '@testing-library/react-native';
import SummaryScreen from '../summary';
import { useStore } from '@/src/store';
import { consumePendingHistoryFilter } from '@/src/utils/history-nav-signal';
import {
	createMockEntity,
	createMockTransaction,
	setPhase1Seed,
	setupStoreForTest,
} from '@/src/test-utils-component';
import { getCurrentPeriod, getPeriodRange } from '@/src/types';
import type { Entity, Plan, Transaction } from '@/src/types';

const mockPush = jest.fn();

// Mock dependencies
jest.mock('expo-router', () => ({
	useRouter: () => ({
		push: mockPush,
	}),
}));

jest.mock('react-native-safe-area-context', () => ({
	SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

const currentPeriod = getCurrentPeriod();
const periodStart = getPeriodRange(currentPeriod).start;
const mockPriorPeriod = getCurrentPeriod(periodStart - 1);

// Pressing the picker steps back one month.
jest.mock('@/src/components/period-picker', () => ({
	PeriodPicker: ({ onChange }: { onChange: (period: string) => void }) => {
		const { Text } = jest.requireActual('react-native');
		return <Text testID="period-picker-prev" onPress={() => onChange(mockPriorPeriod)} />;
	},
}));

jest.mock('@/src/components/progress-bar', () => ({
	ProgressBar: () => null,
}));

describe('SummaryScreen', () => {
	const mockCategory: Entity = {
		id: 'category-1',
		type: 'category',
		name: 'Groceries',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	const mockSaving: Entity = {
		id: 'saving-1',
		type: 'saving',
		name: 'Vacation',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	const mockAccount: Entity = {
		id: 'account-1',
		type: 'account',
		name: 'Checking',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	const mockPlan: Plan = {
		id: 'plan-1',
		entity_id: 'category-1',
		period: 'all-time',
		period_start: '2026-01',
		planned_amount_minor: 50000,
	};

	beforeEach(() => {
		jest.clearAllMocks();

		// Reset store state
		useStore.setState({
			entities: [],
			plans: [],
			transactions: [],
			currentPeriod: '2026-01',
			isLoading: false,
			draggedEntity: null,
			incomeVisible: false,
		});
	});

	describe('Transaction reactivity', () => {
		it('updates rendered category amounts when transactions change', async () => {
			const existingTransaction: Transaction = {
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			useStore.setState({
				entities: [mockCategory, mockAccount],
				plans: [mockPlan],
				transactions: [existingTransaction],
			});

			const { getAllByText, queryByText, rerender } = render(<SummaryScreen />);

			await waitFor(() => {
				expect(getAllByText('100.00').length).toBeGreaterThan(0);
				expect(queryByText('250.00')).toBeNull();
			});

			const updatedTransaction: Transaction = {
				...existingTransaction,
				amount_minor: 25000,
			};

			await act(async () => {
				useStore.setState({
					transactions: [updatedTransaction],
				});
			});

			rerender(<SummaryScreen />);

			await waitFor(() => {
				expect(getAllByText('250.00').length).toBeGreaterThan(0);
				expect(queryByText('100.00')).toBeNull();
			});
		});

		it('returns rendered totals to zero when transactions are removed', async () => {
			useStore.setState({
				entities: [mockCategory, mockAccount],
				plans: [mockPlan],
				transactions: [
					{
						id: 'tx-1',
						from_entity_id: 'account-1',
						to_entity_id: 'category-1',
						amount_minor: 30000,
						currency: 'USD',
						timestamp: Date.now(),
					},
				],
			});

			const { getAllByText, queryByText, rerender } = render(<SummaryScreen />);

			await waitFor(() => {
				expect(getAllByText('300.00').length).toBeGreaterThan(0);
				expect(queryByText('0.00')).toBeNull();
			});

			await act(async () => {
				useStore.setState({
					transactions: [],
				});
			});

			rerender(<SummaryScreen />);

			await waitFor(() => {
				expect(getAllByText('0.00').length).toBeGreaterThan(0);
				expect(queryByText('300.00')).toBeNull();
			});
		});
	});

	describe('Section rendering', () => {
		it('should render categories section when category entities exist', () => {
			useStore.setState({
				entities: [mockCategory],
				plans: [mockPlan],
				transactions: [],
			});

			const { getByText } = render(<SummaryScreen />);

			expect(getByText('Categories')).toBeTruthy();
			expect(getByText('Groceries')).toBeTruthy();
		});

		it('should display planned values from all-time plans', () => {
			useStore.setState({
				entities: [mockCategory],
				plans: [
					{
						id: 'legacy-month-plan',
						entity_id: 'category-1',
						period: 'month',
						period_start: '2026-01',
						planned_amount_minor: 25000,
					},
					mockPlan,
				],
				transactions: [],
			});

			const { getByText, queryByText } = render(<SummaryScreen />);

			expect(getByText('/ 500.00')).toBeTruthy();
			expect(queryByText('/ 250.00')).toBeNull();
		});

		it('should render savings section when saving entities exist', () => {
			useStore.setState({
				entities: [mockSaving],
				plans: [],
				transactions: [],
			});

			const { getByText } = render(<SummaryScreen />);

			expect(getByText('Savings')).toBeTruthy();
			expect(getByText('Vacation')).toBeTruthy();
		});

		it('renders a tappable category allocation chart that opens history', () => {
			useStore.setState({
				entities: [mockCategory, mockAccount],
				plans: [mockPlan],
				transactions: [
					{
						id: 'tx-1',
						from_entity_id: 'account-1',
						to_entity_id: 'category-1',
						amount_minor: 17500,
						currency: 'USD',
						timestamp: Date.now(),
					},
				],
			});

			const { getAllByText, getByTestId } = render(<SummaryScreen />);

			expect(getByTestId('summary-categories-pie-chart')).toBeTruthy();

			fireEvent.press(getByTestId('summary-categories-pie-chart-legend-category-1'));

			expect(mockPush).not.toHaveBeenCalled();
			expect(getAllByText('100%').length).toBeGreaterThan(0);

			fireEvent.press(getByTestId('summary-categories-pie-chart-clear-selection'));
			fireEvent.press(getByTestId('summary-categories-pie-chart-slice-category-1'));

			expect(mockPush).not.toHaveBeenCalled();

			consumePendingHistoryFilter();
			fireEvent.press(getByTestId('summary-categories-pie-chart-slice-category-1'));

			expect(mockPush).toHaveBeenCalledWith('/history');
			expect(consumePendingHistoryFilter()).toEqual(
				expect.objectContaining({ entityId: 'category-1' })
			);
		});

		it('should use transactions for savings actuals', () => {
			useStore.setState({
				entities: [mockSaving, mockAccount],
				plans: [],
				transactions: [
					{
						id: 'tx-res-1',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-1',
						amount_minor: 35000,
						currency: 'USD',
						timestamp: Date.now(),
					},
				],
			});

			const { getByText } = render(<SummaryScreen />);

			expect(getByText('Vacation')).toBeTruthy();
			expect(getByText('350.00')).toBeTruthy();
		});

		it('should show empty state when no entities exist', () => {
			useStore.setState({
				entities: [],
				plans: [],
				transactions: [],
			});

			const { getByText } = render(<SummaryScreen />);

			expect(getByText('No data this period')).toBeTruthy();
		});
	});

	describe('Canonical derivation rules', () => {
		it('should only include current-period transactions for categories', () => {
			const now = new Date();
			const currentMonthTs = now.getTime();
			const lastMonthTs = new Date(now.getFullYear(), now.getMonth() - 1, 15).getTime();

			useStore.setState({
				entities: [mockCategory, mockAccount],
				plans: [mockPlan],
				transactions: [
					{
						id: 'tx-current',
						from_entity_id: 'account-1',
						to_entity_id: 'category-1',
						amount_minor: 10000,
						currency: 'USD',
						timestamp: currentMonthTs,
					},
					{
						id: 'tx-old',
						from_entity_id: 'account-1',
						to_entity_id: 'category-1',
						amount_minor: 20000,
						currency: 'USD',
						timestamp: lastMonthTs,
					},
				],
			});

			const { getAllByText, queryByText } = render(<SummaryScreen />);

			// Only current-month 100 should appear, not 300 (100+200)
			expect(getAllByText('100.00').length).toBeGreaterThan(0);
			expect(queryByText('300.00')).toBeNull();
		});

		it('should exclude soft-deleted entities', () => {
			useStore.setState({
				entities: [mockCategory, mockAccount, { ...mockSaving, is_deleted: true }],
				plans: [mockPlan],
				transactions: [
					{
						id: 'tx-res-1',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-1',
						amount_minor: 50000,
						currency: 'USD',
						timestamp: Date.now(),
					},
				],
			});

			const { getByText, queryByText } = render(<SummaryScreen />);

			expect(getByText('Groceries')).toBeTruthy();
			expect(queryByText('Vacation')).toBeNull();
			expect(queryByText('500.00')).toBeNull();
		});

		it('should not render income or account entities', () => {
			const mockIncome: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({
				entities: [mockCategory, mockAccount, mockIncome],
				plans: [mockPlan],
				transactions: [],
			});

			const { getByText, queryByText } = render(<SummaryScreen />);

			expect(getByText('Groceries')).toBeTruthy();
			expect(queryByText('Checking')).toBeNull();
			expect(queryByText('Salary')).toBeNull();
		});
	});

	describe('Currency threading tripwire', () => {
		// Every fixture elsewhere in this file is USD, so a Section total that
		// regresses to a hardcoded/wrong currency would still pass every other
		// test here. `appCurrency` (JPY, 0dp) is deliberately different from the
		// saving entity's own currency (EUR, 2dp): the row keeps rendering at its
		// own precision (correct — unaffected), while the section total must
		// switch to JPY precision, since it formats with `appCurrency`, not the
		// entity's currency.
		it("renders the savings section total at appCurrency's precision, not the entity's own currency", () => {
			const mockSavingEUR: Entity = {
				id: 'saving-jpy-test',
				type: 'saving',
				name: 'Trip fund',
				currency: 'EUR',
				row: 0,
				position: 0,
			};
			const planEUR: Plan = {
				id: 'plan-jpy-test',
				entity_id: 'saving-jpy-test',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 50000,
			};
			const txEUR: Transaction = {
				id: 'tx-jpy-test',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-jpy-test',
				amount_minor: 105000,
				currency: 'EUR',
				timestamp: Date.now(),
			};

			useStore.setState({
				entities: [mockSavingEUR, mockAccount],
				plans: [planEUR],
				transactions: [txEUR],
				appCurrency: 'JPY',
			});

			const { getByText } = render(<SummaryScreen />);

			// Row keeps its own EUR precision (correct, unaffected by appCurrency).
			expect(getByText('1,050.00')).toBeTruthy();
			// Section total switches to JPY (0dp) precision via appCurrency — if it
			// regressed to the entity's own currency instead, these would render as
			// "1,050.00" / "500.00" (colliding with the row's own text above) rather
			// than existing on their own.
			expect(getByText('105,000')).toBeTruthy();
			expect(getByText(/50,000/)).toBeTruthy();
		});
	});
});

describe('SummaryScreen before phase-2 hydration finishes', () => {
	const lastMonth = periodStart - 10 * 24 * 60 * 60 * 1000;
	const thisPeriodRows = [
		createMockTransaction({
			id: 'tx-reserve-now',
			from_entity_id: 'account-1',
			to_entity_id: 'saving-1',
			amount_minor: 10000,
			timestamp: periodStart,
		}),
		createMockTransaction({
			id: 'tx-spend-now',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 2000,
			timestamp: periodStart,
		}),
	];
	// Confirmed and before the current period: phase 1 folds these into the seed.
	const olderRows = [
		createMockTransaction({
			id: 'tx-reserve-old',
			from_entity_id: 'account-1',
			to_entity_id: 'saving-1',
			amount_minor: 50000,
			timestamp: lastMonth,
		}),
		createMockTransaction({
			id: 'tx-spend-old',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 7000,
			timestamp: lastMonth,
		}),
	];

	beforeEach(() => {
		setupStoreForTest({
			entities: [
				createMockEntity({ id: 'account-1', type: 'account', name: 'Checking' }),
				createMockEntity({ id: 'saving-1', type: 'saving', name: 'Vacation' }),
				createMockEntity({ id: 'category-1', type: 'category', name: 'Groceries' }),
			],
			transactions: thisPeriodRows,
			currentPeriod,
		});
		setPhase1Seed([
			{ from_entity_id: 'account-1', to_entity_id: 'saving-1', total_minor: 50000 },
			{ from_entity_id: 'account-1', to_entity_id: 'category-1', total_minor: 7000 },
		]);
	});

	function finishPhase2() {
		act(() => {
			useStore.setState({
				transactions: [...thisPeriodRows, ...olderRows],
				balanceSeed: [],
				isFullyHydrated: true,
			});
		});
	}

	it('shows the all-time savings balance, older reservations included', () => {
		const { getByText, queryByText } = render(<SummaryScreen />);

		expect(getByText('600.00')).toBeTruthy();
		expect(queryByText('100.00')).toBeNull();

		finishPhase2();
		expect(getByText('600.00')).toBeTruthy();
	});

	it('holds a prior period behind a loading state until its rows are loaded', () => {
		const { getByTestId, queryByTestId, queryByText, queryAllByText } = render(
			<SummaryScreen />
		);

		fireEvent.press(getByTestId('period-picker-prev'));
		expect(getByTestId('summary-loading')).toBeTruthy();
		expect(queryByText('No data this period')).toBeNull();
		expect(queryByText('Groceries')).toBeNull();

		finishPhase2();
		expect(queryByTestId('summary-loading')).toBeNull();
		expect(queryAllByText('70.00').length).toBeGreaterThan(0);
	});

	it('hides the trend sparklines until the prior months are loaded', () => {
		const { queryByTestId, getAllByText } = render(<SummaryScreen />);

		// The current period itself is complete in phase 1.
		expect(getAllByText('20.00').length).toBeGreaterThan(0);
		expect(queryByTestId('summary-trend-category-1')).toBeNull();

		finishPhase2();
		expect(queryByTestId('summary-trend-category-1')).toBeTruthy();
	});
});
