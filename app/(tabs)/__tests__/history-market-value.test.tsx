import React from 'react';
import { render, waitFor, act, fireEvent } from '@testing-library/react-native';
import HistoryScreen from '../history';
import { useStore } from '@/src/store';
import {
	consumePendingHistoryFilter,
	setPendingHistoryFilter,
} from '@/src/utils/history-nav-signal';
import type { Entity, Transaction } from '@/src/types';

const fixedNow = new Date('2026-01-15T12:00:00Z').getTime();

// Stub expo-router so its JSX-laden internals don't load in the headless
// test environment. The screen no longer reads URL params anyway.
jest.mock('expo-router', () => ({
	useLocalSearchParams: () => ({}),
	useRouter: () => ({ push: jest.fn() }),
	useFocusEffect: (createCallback: () => (() => void) | void) => {
		const React = jest.requireActual('react');
		React.useEffect(() => {
			const cleanup = createCallback();
			return () => {
				if (typeof cleanup === 'function') cleanup();
			};
		}, [createCallback]);
	},
}));

jest.mock('react-native-safe-area-context', () => ({
	SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/src/components/period-picker', () => ({
	PeriodPicker: ({ period }: { period: string }) => {
		const { Text } = jest.requireActual('react-native');
		return <Text testID="period-picker">{period}</Text>;
	},
}));

jest.mock('@/src/components/entity-filter', () => ({
	EntityFilter: ({ selectedEntityId }: { selectedEntityId: string | null }) => {
		const { Text } = jest.requireActual('react-native');
		return <Text testID="entity-filter">{selectedEntityId || 'all'}</Text>;
	},
}));

jest.mock('@/src/components/transaction-row', () => ({
	TransactionRow: ({
		transaction,
		isUpcoming,
		editable = true,
	}: {
		transaction: { id: string };
		isUpcoming?: boolean;
		editable?: boolean;
	}) => {
		const { Text } = jest.requireActual('react-native');
		return (
			<Text testID={`row-${transaction.id}`}>
				{transaction.id}:{isUpcoming ? 'upcoming' : 'past'}:
				{editable ? 'editable' : 'readonly'}
			</Text>
		);
	},
}));

jest.mock('@/src/components/transaction-modal', () => ({
	TransactionModal: () => null,
}));

describe('HistoryScreen search params', () => {
	const mockAccount: Entity = {
		id: 'account-1',
		type: 'account',
		name: 'Checking',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	const mockCategory: Entity = {
		id: 'category-1',
		type: 'category',
		name: 'Groceries',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	const mockTransaction: Transaction = {
		id: 'tx-1',
		from_entity_id: 'account-1',
		to_entity_id: 'category-1',
		amount_minor: 10000,
		currency: 'USD',
		timestamp: Date.now(),
	};

	beforeEach(() => {
		jest.clearAllMocks();
		consumePendingHistoryFilter();
		jest.useFakeTimers();
		jest.setSystemTime(fixedNow);

		useStore.setState({
			entities: [mockAccount, mockCategory],
			plans: [],
			transactions: [mockTransaction],
			recurrenceTemplates: [],
			currentPeriod: '2026-01',
			isLoading: false,
		});
	});

	afterEach(() => {
		jest.useRealTimers();
		jest.restoreAllMocks();
	});

	describe('Investment account market value history', () => {
		const mockInvestmentAccount: Entity = {
			id: 'inv-account',
			type: 'account',
			name: 'Brokerage',
			currency: 'USD',
			row: 0,
			position: 0,
			is_investment: true,
		};

		it('shows market value history when investment account is selected', async () => {
			useStore.setState({
				entities: [mockInvestmentAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01', entityId: 'inv-account' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('market-value-snapshots-section')).toBeTruthy();
				expect(getByTestId('market-value-snapshot-row-snap-1')).toBeTruthy();
			});
		});

		it('shows empty market value history state when investment account has no snapshots', async () => {
			useStore.setState({
				entities: [mockInvestmentAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [],
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01', entityId: 'inv-account' });

			const { getByTestId, getByText } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('market-value-snapshots-section')).toBeTruthy();
				expect(
					getByText('No market value snapshots yet. Add one from the account editor.')
				).toBeTruthy();
			});
		});

		it('hides market value history for non-investment accounts', async () => {
			useStore.setState({
				entities: [mockAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'account-1',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01', entityId: 'account-1' });

			const { queryByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(queryByTestId('market-value-snapshots-section')).toBeNull();
			});
		});

		it('hides market value history when no entity is selected', async () => {
			useStore.setState({
				entities: [mockInvestmentAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01' });

			const { queryByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(queryByTestId('market-value-snapshots-section')).toBeNull();
			});
		});

		it('shows market value history below transactions when both exist', async () => {
			const tx: Transaction = {
				id: 'tx-1',
				from_entity_id: 'inv-account',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: fixedNow - 60_000,
			};

			useStore.setState({
				entities: [mockInvestmentAccount, mockCategory],
				plans: [],
				transactions: [tx],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01', entityId: 'inv-account' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-1')).toBeTruthy();
				expect(getByTestId('market-value-snapshots-section')).toBeTruthy();
			});
		});

		it('allows today’s snapshot after the mounted screen crosses midnight', async () => {
			const updateMarketValueSnapshot = jest.fn();
			useStore.setState({
				entities: [mockInvestmentAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date(2026, 0, 15).getTime(),
					},
				],
				updateMarketValueSnapshot,
				currentPeriod: '2026-01',
				isLoading: false,
			});

			jest.setSystemTime(new Date(2026, 0, 15, 23, 59).getTime());
			setPendingHistoryFilter({ period: '2026-01', entityId: 'inv-account' });

			const { getByTestId, getByText, rerender } = render(<HistoryScreen />);
			await waitFor(() =>
				expect(getByTestId('market-value-snapshot-row-snap-1')).toBeTruthy()
			);

			fireEvent.press(getByTestId('market-value-snapshot-row-snap-1'));
			fireEvent.changeText(getByTestId('snapshot-edit-amount-input'), '8100');
			act(() => jest.setSystemTime(new Date(2026, 0, 16, 0, 1).getTime()));
			rerender(<HistoryScreen />);
			fireEvent.changeText(getByTestId('snapshot-edit-date-input'), '2026-01-16');
			fireEvent.press(getByText('Save'));

			await waitFor(() => {
				expect(updateMarketValueSnapshot).toHaveBeenCalledWith('snap-1', {
					amount_minor: 810000,
					date: new Date(2026, 0, 16).setHours(0, 0, 0, 0),
				});
			});
		});

		it('edits market value snapshot amount and date from history', async () => {
			const updateMarketValueSnapshot = jest.fn();
			useStore.setState({
				entities: [mockInvestmentAccount],
				plans: [],
				transactions: [],
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				updateMarketValueSnapshot,
				currentPeriod: '2026-01',
				isLoading: false,
			});

			setPendingHistoryFilter({ period: '2026-01', entityId: 'inv-account' });

			const { getByTestId, getByText } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('market-value-snapshot-row-snap-1')).toBeTruthy();
			});

			fireEvent.press(getByTestId('market-value-snapshot-row-snap-1'));
			fireEvent.changeText(getByTestId('snapshot-edit-amount-input'), '8100');
			fireEvent.changeText(getByTestId('snapshot-edit-date-input'), '2026-01-10');
			fireEvent.press(getByText('Save'));

			await waitFor(() => {
				expect(updateMarketValueSnapshot).toHaveBeenCalledWith('snap-1', {
					amount_minor: 810000,
					date: new Date(2026, 0, 10).setHours(0, 0, 0, 0),
				});
			});
		});
	});

	it('shows a derived future occurrence in the Upcoming section (KII-136)', async () => {
		// Template has no materialized rows — the Upcoming section can ONLY appear
		// if deriveVirtualOccurrences is wired into the screen.
		const templateStart = new Date('2026-01-20T12:00:00Z').getTime();
		useStore.setState({
			entities: [mockAccount, mockCategory],
			transactions: [],
			recurrenceTemplates: [
				{
					id: 'tpl-daily',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 4242,
					currency: 'USD',
					rule: JSON.stringify({ type: 'daily' }),
					start_date: templateStart,
					end_date: null,
					end_count: null,
					exclusions: [],
					note: undefined,
					created_at: templateStart,
					is_deleted: false,
				},
			],
			plans: [],
			currentPeriod: '2026-01',
			isLoading: false,
		});

		setPendingHistoryFilter({ period: '2026-01' });

		const { getByText } = render(<HistoryScreen />);

		await waitFor(() => {
			expect(getByText('Upcoming')).toBeTruthy();
		});
	});
});
