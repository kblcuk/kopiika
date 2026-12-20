import React from 'react';
import { act, render } from '@testing-library/react-native';
import HistoryScreen from '../history';
import { useStore } from '@/src/store';
import {
	createMockEntity,
	createMockTransaction,
	setPhase1Seed,
	setupStoreForTest,
} from '@/src/test-utils-component';
import {
	consumePendingHistoryFilter,
	setPendingHistoryFilter,
} from '@/src/utils/history-nav-signal';
import { getPeriodRange } from '@/src/types';

jest.mock('expo-router', () => ({
	useRouter: () => ({ push: jest.fn() }),
	useFocusEffect: (createCallback: () => (() => void) | void) => {
		const React = jest.requireActual('react');
		React.useEffect(() => createCallback(), [createCallback]);
	},
}));

jest.mock('react-native-safe-area-context', () => ({
	SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/src/components/period-picker', () => ({
	PeriodPicker: () => null,
}));

jest.mock('@/src/components/entity-filter', () => ({
	EntityFilter: () => null,
}));

jest.mock('@/src/components/transaction-row', () => ({
	TransactionRow: ({ transaction }: { transaction: { id: string } }) => {
		const { Text } = jest.requireActual('react-native');
		return <Text testID={`row-${transaction.id}`}>{transaction.id}</Text>;
	},
}));

jest.mock('@/src/components/transaction-modal', () => ({
	TransactionModal: () => null,
}));

const currentPeriod = '2026-01';
const priorPeriod = '2025-12';
const hour = 60 * 60 * 1000;

const thisPeriodReservation = createMockTransaction({
	id: 'tx-reserve-now',
	from_entity_id: 'account-1',
	to_entity_id: 'saving-1',
	amount_minor: 10000,
	timestamp: getPeriodRange(currentPeriod).start + hour,
});
// Confirmed and before the current period: phase 1 folds it into the seed.
const olderReservation = createMockTransaction({
	id: 'tx-reserve-old',
	from_entity_id: 'account-1',
	to_entity_id: 'saving-1',
	amount_minor: 50000,
	timestamp: getPeriodRange(priorPeriod).start + hour,
});
// Phase 1 loads unconfirmed rows of any age, so a prior month is partly there.
const olderUnconfirmed = createMockTransaction({
	id: 'tx-unconfirmed-old',
	from_entity_id: 'account-1',
	to_entity_id: 'saving-1',
	amount_minor: 2500,
	timestamp: getPeriodRange(priorPeriod).start + 2 * hour,
	is_confirmed: false,
});

function setPhase1State() {
	setupStoreForTest({
		entities: [
			createMockEntity({ id: 'account-1', type: 'account', name: 'Checking' }),
			createMockEntity({ id: 'saving-1', type: 'saving', name: 'Vacation' }),
		],
		transactions: [thisPeriodReservation, olderUnconfirmed],
		currentPeriod,
	});
	setPhase1Seed([{ from_entity_id: 'account-1', to_entity_id: 'saving-1', total_minor: 50000 }]);
}

describe('HistoryScreen before phase-2 hydration finishes', () => {
	beforeEach(() => {
		consumePendingHistoryFilter();
		jest.useFakeTimers();
		jest.setSystemTime(new Date('2026-01-15T12:00:00Z'));
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('holds a prior period behind a loading state until its rows are loaded', () => {
		setPhase1State();
		setPendingHistoryFilter({ period: priorPeriod });
		const { getByTestId, queryByTestId, queryByText } = render(<HistoryScreen />);

		expect(getByTestId('history-loading')).toBeTruthy();
		expect(queryByTestId('row-tx-unconfirmed-old')).toBeNull();
		expect(queryByText('No transactions this period')).toBeNull();
		expect(queryByText(/0 transactions/)).toBeNull();

		act(() => {
			useStore.setState({
				transactions: [thisPeriodReservation, olderUnconfirmed, olderReservation],
				balanceSeed: [],
				isFullyHydrated: true,
			});
		});
		expect(queryByTestId('history-loading')).toBeNull();
		expect(getByTestId('row-tx-reserve-old')).toBeTruthy();
	});

	it('shows the full reservation total for a selected saving', () => {
		setPhase1State();
		setPendingHistoryFilter({ entityId: 'saving-1' });
		const { getByTestId } = render(<HistoryScreen />);

		// 100.00 this period + 500.00 seeded + 25.00 unconfirmed from last month.
		expect(getByTestId('reservation-summary-total').props.children).toBe('625.00');
	});
});
