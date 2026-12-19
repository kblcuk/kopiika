import React from 'react';
import { SectionList } from 'react-native';
import { render, waitFor, act, fireEvent } from '@testing-library/react-native';
import HistoryScreen from '../history';
import { useStore } from '@/src/store';
import {
	consumePendingHistoryFilter,
	setPendingHistoryFilter,
} from '@/src/utils/history-nav-signal';
import type { Entity, Transaction } from '@/src/types';

const fixedNow = new Date('2026-01-15T12:00:00Z').getTime();

// Expose a handle to re-trigger focus on the mounted component
let triggerFocus: (() => void) | null = null;

// Stub expo-router so its JSX-laden internals don't load in the headless
// test environment. The screen no longer reads URL params anyway.
jest.mock('expo-router', () => ({
	useLocalSearchParams: () => ({}),
	useRouter: () => ({ push: jest.fn() }),
	useFocusEffect: (createCallback: () => (() => void) | void) => {
		const React = jest.requireActual('react');
		React.useEffect(() => {
			triggerFocus = () => createCallback();
			const cleanup = createCallback();
			return () => {
				triggerFocus = null;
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

	describe('Initial scroll position (KII-105)', () => {
		let scrollSpy: jest.SpyInstance;

		beforeEach(() => {
			scrollSpy = jest
				.spyOn(SectionList.prototype, 'scrollToLocation')
				.mockImplementation(() => {});
		});

		afterEach(() => {
			scrollSpy.mockRestore();
		});

		const pastTx: Transaction = {
			id: 'tx-past',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 10000,
			currency: 'USD',
			timestamp: new Date('2026-01-10T12:00:00Z').getTime(),
		};

		const upcomingTx: Transaction = {
			id: 'tx-upcoming',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 20000,
			currency: 'USD',
			timestamp: new Date('2026-01-20T12:00:00Z').getTime(),
		};

		const unconfirmedTx: Transaction = {
			id: 'tx-unconfirmed',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 5000,
			currency: 'USD',
			timestamp: new Date('2026-01-12T12:00:00Z').getTime(),
			is_confirmed: false,
		};

		it('skips Upcoming and lands on the first past section when no Needs Confirmation', async () => {
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [pastTx, upcomingTx],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-past')).toBeTruthy();
			});

			await waitFor(() => {
				expect(scrollSpy).toHaveBeenCalledWith(
					expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })
				);
			});
		});

		it('skips Upcoming and lands on Needs Confirmation when both present', async () => {
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [pastTx, upcomingTx, unconfirmedTx],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-unconfirmed')).toBeTruthy();
			});

			// Upcoming is at index 0, Needs Confirmation at index 1.
			await waitFor(() => {
				expect(scrollSpy).toHaveBeenCalledWith(
					expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })
				);
			});
		});

		it('does not scroll when only past transactions are visible', async () => {
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [pastTx],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-past')).toBeTruthy();
			});

			expect(scrollSpy).not.toHaveBeenCalled();
		});

		it('does not scroll when only Upcoming is visible', async () => {
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [upcomingTx],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const { getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-upcoming')).toBeTruthy();
			});

			expect(scrollSpy).not.toHaveBeenCalled();
		});

		it('does not scroll to a stale sectionIndex when the retry fires after sections shrink', async () => {
			// Regression: tapping a Summary row for a category/month with no
			// transactions used to crash with "scrollToIndex out of range".
			// The buggy retry captured `sections` in a closure at failure
			// time; once the filter shrank `sections`, the retry still asked
			// for sectionIndex=1 — out of range for the now-tiny list.
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [pastTx, upcomingTx],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const utils = render(<HistoryScreen />);
			const { getByTestId } = utils;

			await waitFor(() => {
				expect(getByTestId('row-tx-past')).toBeTruthy();
			});
			await waitFor(() => {
				expect(scrollSpy).toHaveBeenCalledWith(
					expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })
				);
			});

			// Grab the failure handler while sections is still [Upcoming, Day].
			const list = utils.UNSAFE_root.findByType(SectionList);
			const onFail = list.props.onScrollToIndexFailed as (info: {
				index: number;
				highestMeasuredFrameIndex: number;
				averageItemLength: number;
			}) => void;
			expect(onFail).toBeDefined();

			// Schedule the retry. Bug: setTimeout closes over the current
			// (large) sections list.
			act(() => {
				onFail({ index: 1, highestMeasuredFrameIndex: 0, averageItemLength: 50 });
			});

			// Now navigate to a (period, entity) that has no matches —
			// sections becomes empty.
			act(() => {
				setPendingHistoryFilter({ period: '2025-08', entityId: 'category-1' });
				triggerFocus?.();
			});

			await waitFor(() => {
				expect(getByTestId('period-picker').props.children).toBe('2025-08');
				expect(getByTestId('entity-filter').props.children).toBe('category-1');
			});

			scrollSpy.mockClear();

			// Fire the pending retry. With the bug, the stale closure still
			// calls scrollToLocation({ sectionIndex: 1 }) — which maps to an
			// out-of-range flat index on the now-empty list.
			act(() => {
				jest.advanceTimersByTime(150);
			});

			expect(scrollSpy).not.toHaveBeenCalled();
		});

		it('re-applies scroll when the search query changes', async () => {
			// Both past and upcoming match "rent", so the section composition
			// stays Upcoming + past — target stays 1 but the user-input key
			// changes, which should re-fire the scroll.
			const pastRent: Transaction = { ...pastTx, id: 'tx-rent-past', note: 'rent april' };
			const upcomingRent: Transaction = {
				...upcomingTx,
				id: 'tx-rent-future',
				note: 'rent may',
			};
			useStore.setState({
				entities: [mockAccount, mockCategory],
				plans: [],
				transactions: [pastRent, upcomingRent],
				currentPeriod: '2026-01',
				isLoading: false,
			});
			setPendingHistoryFilter({ period: '2026-01' });

			const { getByPlaceholderText, getByTestId } = render(<HistoryScreen />);

			await waitFor(() => {
				expect(getByTestId('row-tx-rent-past')).toBeTruthy();
			});
			scrollSpy.mockClear();

			fireEvent.changeText(getByPlaceholderText('Search by note or amount'), 'rent');

			await waitFor(() => {
				expect(scrollSpy).toHaveBeenCalledWith(
					expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })
				);
			});
		});
	});
});
