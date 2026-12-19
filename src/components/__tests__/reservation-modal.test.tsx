import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ReservationModal } from '../reservation-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import { useStore } from '@/src/store';
import { getReservationNet } from '@/src/db/transactions';

jest.mock('@/src/db/transactions', () => ({
	getReservationNet: jest.fn(),
}));

const mockedGetReservationNet = getReservationNet as jest.Mock;

jest.mock('expo-router', () => ({
	useRouter: () => ({ push: jest.fn() }),
}));

describe('ReservationModal', () => {
	const mockOnClose = jest.fn();

	const account = {
		id: 'account-1',
		type: 'account' as const,
		name: 'Checking',
		currency: 'EUR',
		icon: 'wallet',
		order: 0,
		row: 0,
		position: 0,
		actual: 1000,
		planned: 0,
		remaining: 1000,
		upcoming: 0,
	};

	const saving = {
		id: 'saving-1',
		type: 'saving' as const,
		name: 'Vacation',
		currency: 'EUR',
		icon: 'piggy-bank',
		order: 0,
		row: 0,
		position: 0,
		actual: 0,
		planned: 2000,
		remaining: 2000,
		upcoming: 0,
	};

	beforeEach(() => {
		setupStoreForTest();
		jest.clearAllMocks();
		mockedGetReservationNet.mockResolvedValue(0);
	});

	it('uses the shared numeric input behavior for reservation amounts', async () => {
		const { getByPlaceholderText, getByDisplayValue } = render(
			<ReservationModal
				visible={true}
				account={account}
				saving={saving}
				onClose={mockOnClose}
			/>
		);

		const amountInput = await waitFor(() => getByPlaceholderText('0'));
		expect(amountInput.props.selectTextOnFocus).toBe(true);

		fireEvent.changeText(amountInput, '05');

		expect(getByDisplayValue('5')).toBeTruthy();
	});

	it('creates a reservation for a new account-saving pair', async () => {
		const reserveToSaving = jest.fn().mockResolvedValue(undefined);
		useStore.setState({ reserveToSaving, transactions: [] });

		const { getByPlaceholderText, getByTestId } = render(
			<ReservationModal
				visible={true}
				account={account}
				saving={saving}
				onClose={mockOnClose}
			/>
		);

		fireEvent.changeText(getByPlaceholderText('0'), '250');
		// Submit stays disabled until the current reservation has loaded.
		await waitFor(() => expect(getByTestId('reservation-submit-button')).toBeEnabled());
		fireEvent.press(getByTestId('reservation-submit-button'));

		await waitFor(() => {
			// €250 typed → 25000 minor units.
			expect(reserveToSaving).toHaveBeenCalledWith('account-1', 'saving-1', 25000);
			expect(mockOnClose).toHaveBeenCalled();
		});
	});

	it('adds to a reservation only the DB holds while the store is still in phase-1 hydration', async () => {
		const reserveToSaving = jest.fn().mockResolvedValue(undefined);
		// Phase 1 folds pre-period confirmed rows into the balance seed, so the
		// store has no row for this pair while the DB holds 300.00 reserved.
		useStore.setState({ reserveToSaving, transactions: [], isFullyHydrated: false });
		mockedGetReservationNet.mockResolvedValue(30000);

		const { getByPlaceholderText, findByText, getByTestId } = render(
			<ReservationModal
				visible={true}
				account={account}
				saving={saving}
				onClose={mockOnClose}
			/>
		);

		expect(await findByText('Currently reserved: 300.00')).toBeTruthy();
		expect(mockedGetReservationNet).toHaveBeenCalledWith('account-1', 'saving-1');

		fireEvent.changeText(getByPlaceholderText('0'), '150');
		fireEvent.press(getByTestId('reservation-submit-button'));

		await waitFor(() => {
			// 30000 existing + 15000 entered = 45000 minor units desired total.
			expect(reserveToSaving).toHaveBeenCalledWith('account-1', 'saving-1', 45000);
			expect(mockOnClose).toHaveBeenCalled();
		});
	});

	it('clears an existing reservation from the trash action', async () => {
		const reserveToSaving = jest.fn().mockResolvedValue(undefined);
		useStore.setState({ reserveToSaving });
		mockedGetReservationNet.mockResolvedValue(30000);

		const { findByTestId } = render(
			<ReservationModal
				visible={true}
				account={account}
				saving={saving}
				onClose={mockOnClose}
			/>
		);

		fireEvent.press(await findByTestId('reservation-clear-button'));

		await waitFor(() => {
			expect(reserveToSaving).toHaveBeenCalledWith('account-1', 'saving-1', 0);
			expect(mockOnClose).toHaveBeenCalled();
		});
	});
});
