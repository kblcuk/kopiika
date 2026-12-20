import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { EntityDetailModal } from '../entity-detail-modal';
import {
	setupStoreForTest,
	createMockEntity,
	createMockTransaction,
	setPhase1Seed,
} from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';
import { getReservationNet } from '@/src/db/transactions';

jest.mock('@/src/db/transactions', () => ({
	getReservationNet: jest.fn(),
}));

jest.mock('expo-router', () => ({
	useRouter: () => ({ push: jest.fn() }),
}));

const mockedGetReservationNet = getReservationNet as jest.Mock;

const account: EntityWithBalance = {
	id: 'account-1',
	type: 'account',
	name: 'Checking',
	currency: 'USD',
	icon: 'wallet',
	row: 0,
	position: 0,
	actual: 100000,
	planned: 0,
	remaining: -100000,
	upcoming: 0,
};

describe('EntityDetailModal reservation form', () => {
	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('adds to the reservation the DB holds, not the part the store has loaded in phase 1', async () => {
		const reserveToSaving = jest.fn().mockResolvedValue(undefined);
		// The store holds this period's 100.00; phase 1 folds an older 500.00
		// into the balance seed, so only the DB sees the full 600.00.
		setupStoreForTest({
			entities: [
				createMockEntity({ id: 'account-1', type: 'account', name: 'Checking' }),
				createMockEntity({ id: 'saving-1', type: 'saving', name: 'Vacation' }),
			],
			transactions: [
				createMockTransaction({
					id: 'tx-this-period',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 10000,
				}),
			],
		});
		useStore.setState({ reserveToSaving, isFullyHydrated: false });
		mockedGetReservationNet.mockResolvedValue(60000);

		const { getByTestId, findByText } = render(
			<EntityDetailModal visible={true} entity={account} onClose={jest.fn()} />
		);

		fireEvent.press(getByTestId('account-reservation-row-saving-1'));
		expect(await findByText('Currently reserved: 600.00')).toBeTruthy();
		expect(mockedGetReservationNet).toHaveBeenCalledWith('account-1', 'saving-1');

		fireEvent.changeText(getByTestId('reservation-amount-input'), '50');
		fireEvent.press(getByTestId('reservation-submit-button'));

		await waitFor(() => {
			// 60000 held + 5000 entered = 65000 minor units desired total.
			expect(reserveToSaving).toHaveBeenCalledWith('account-1', 'saving-1', 65000);
		});
		// The sheet closes once the submit promise settles, after the assertion above.
		await act(async () => {});
	});

	it('shows the full reservation in the "Reserved for" rows during phase 1', () => {
		// This period's 100.00 is in `transactions`; an older 500.00 reservation
		// and a pair reserved only before this period live in the seed.
		setupStoreForTest({
			entities: [
				createMockEntity({ id: 'account-1', type: 'account', name: 'Checking' }),
				createMockEntity({ id: 'saving-1', type: 'saving', name: 'Vacation' }),
				createMockEntity({ id: 'saving-2', type: 'saving', name: 'Car' }),
			],
			transactions: [
				createMockTransaction({
					id: 'tx-this-period',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 10000,
				}),
			],
		});
		setPhase1Seed([
			{ from_entity_id: 'account-1', to_entity_id: 'saving-1', total_minor: 50000 },
			{ from_entity_id: 'account-1', to_entity_id: 'saving-2', total_minor: 30000 },
		]);

		const { getByTestId } = render(
			<EntityDetailModal visible={true} entity={account} onClose={jest.fn()} />
		);

		expect(getByTestId('account-reservation-row-saving-1')).toHaveTextContent(/600\.00/);
		expect(getByTestId('account-reservation-row-saving-2')).toHaveTextContent(/300\.00/);
	});
});
