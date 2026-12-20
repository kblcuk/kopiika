import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { TransactionModal } from '../transaction-modal';
import {
	createMockTransaction,
	setPhase1Seed,
	setupStoreForTest,
} from '@/src/test-utils-component';
import type { Entity, EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';

jest.mock('expo-router', () => ({
	useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('expo-haptics', () => ({
	impactAsync: jest.fn(),
	notificationAsync: jest.fn(),
	selectionAsync: jest.fn(),
	ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
	NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

describe('TransactionModal', () => {
	const fixedNow = new Date('2026-01-15T12:00:00Z').getTime();
	const mockFromEntity: EntityWithBalance = {
		id: 'account-1',
		type: 'account',
		name: 'Checking',
		currency: 'USD',
		row: 0,
		position: 0,
		actual: 1000,
		planned: 2000,
		remaining: 1000,
		upcoming: 0,
	};

	const mockToEntity: EntityWithBalance = {
		id: 'category-1',
		type: 'category',
		name: 'Groceries',
		currency: 'USD',
		row: 0,
		position: 0,
		actual: 100,
		planned: 500,
		remaining: 400,
		upcoming: 0,
	};

	const mockOnClose = jest.fn();

	beforeEach(() => {
		jest.clearAllMocks();
		jest.useFakeTimers();
		jest.setSystemTime(fixedNow);
		setupStoreForTest({
			entities: [mockFromEntity, mockToEntity],
		});
	});

	afterEach(() => {
		jest.useRealTimers();
		jest.restoreAllMocks();
	});

	describe('Fund from savings during phase 1', () => {
		it('caps a release at the full reservation, seeded history included', () => {
			// 100.00 reserved this period is in `transactions`; an older 500.00
			// lives in the phase-1 seed.
			setupStoreForTest({
				entities: [
					mockFromEntity,
					mockToEntity,
					{ ...mockToEntity, id: 'saving-1', type: 'saving', name: 'Vacation' },
				],
				transactions: [
					createMockTransaction({
						id: 'tx-reserve-now',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-1',
						amount_minor: 10000,
					}),
				],
			});
			setPhase1Seed([
				{ from_entity_id: 'account-1', to_entity_id: 'saving-1', total_minor: 50000 },
			]);

			const { getByTestId, getByText, getByDisplayValue } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '1000');
			fireEvent.press(getByText('Vacation'));

			expect(getByDisplayValue('600')).toBeTruthy();
		});
	});

	describe('Rendering', () => {
		it('renders modal for new transaction', () => {
			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(getByText('New Transaction')).toBeTruthy();
			expect(getByTestId('transaction-amount-input')).toBeTruthy();
			expect(getByTestId('transaction-save-button')).toBeTruthy();
		});

		it('returns null when fromEntity is null', () => {
			const { toJSON } = render(
				<TransactionModal
					visible={true}
					fromEntity={null}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(toJSON()).toBeNull();
		});

		it('returns null when toEntity is null', () => {
			const { toJSON } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={null}
					onClose={mockOnClose}
				/>
			);

			expect(toJSON()).toBeNull();
		});

		it('shows Scheduled badge for future-dated transactions', () => {
			const futureTransaction = {
				id: 'txn-future',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 25000,
				currency: 'USD',
				timestamp: new Date('2026-01-20T12:00:00Z').getTime(),
			};

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={futureTransaction}
				/>
			);

			expect(getByText('Scheduled')).toBeTruthy();
		});

		it('filters deleted entities out of quick add source selection', async () => {
			const activeIncome: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const deletedAccount: Entity = {
				id: 'account-deleted',
				type: 'account',
				name: 'Old Checking',
				currency: 'USD',
				row: 0,
				position: 1,
				is_deleted: true,
			};

			useStore.setState({
				entities: [activeIncome, deletedAccount],
			});

			const { getByText, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={null}
					toEntity={null}
					onClose={mockOnClose}
					quickAdd
				/>
			);

			// User taps From bubble to open entity picker
			fireEvent.press(getByText('From'));
			expect(getByText('Salary')).toBeTruthy();
			expect(queryByText('Old Checking')).toBeNull();
		});
	});

	describe('Transaction Creation', () => {
		it('does not create transaction when amount is empty', () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Try to submit without entering amount
			fireEvent.press(getByTestId('transaction-save-button'));

			expect(batchSpy).not.toHaveBeenCalled();
			expect(mockOnClose).not.toHaveBeenCalled();
		});

		it('does not create transaction when amount is zero', () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '0');
			fireEvent.press(getByTestId('transaction-save-button'));

			expect(batchSpy).not.toHaveBeenCalled();
		});

		it('does not create transaction when amount is negative', () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '-100');
			fireEvent.press(getByTestId('transaction-save-button'));

			expect(batchSpy).not.toHaveBeenCalled();
		});

		it('shows validation hint when amount is zero or negative', () => {
			const { getByTestId, getByText, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '0');
			expect(getByText('Amount must be greater than 0')).toBeTruthy();

			fireEvent.changeText(getByTestId('transaction-amount-input'), '-5');
			expect(getByText('Amount must be greater than 0')).toBeTruthy();

			fireEvent.changeText(getByTestId('transaction-amount-input'), '10');
			expect(queryByText('Amount must be greater than 0')).toBeNull();
		});

		it('creates transaction with valid amount', async () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '150');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledTimes(1);
				const batch = batchSpy.mock.calls[0][0] as unknown[];
				// No funding section → no releases; batch is exactly the main tx.
				expect(batch).toHaveLength(1);
				expect(batch[0]).toMatchObject({
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 15000,
					currency: 'USD',
				});
			});

			expect(mockOnClose).toHaveBeenCalled();
		});

		it('creates transaction with decimal amount using dot separator', async () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '1.15');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							amount_minor: 115,
						}),
					])
				);
			});
		});

		it('evaluates arithmetic expression on save', async () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '10+60');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							amount_minor: 7000,
						}),
					])
				);
			});
		});

		it('disables Save button and shows "Saving…" label while save is in flight', async () => {
			// Simulate a slow DB write that never resolves — button should go disabled immediately
			useStore.setState({ createTransactionBatch: jest.fn(() => new Promise(() => {})) });

			const { getByTestId, getByText, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '100');

			const saveButton = getByTestId('transaction-save-button');
			expect(saveButton.props.accessibilityState?.disabled).toBeFalsy();
			expect(getByText('Save')).toBeTruthy();

			fireEvent.press(saveButton);
			await act(async () => {}); // flush state → isSubmitting = true

			expect(saveButton.props.accessibilityState?.disabled).toBe(true);
			expect(getByText('Saving…')).toBeTruthy();
			expect(queryByText('Save')).toBeNull();
		});

		it('shows Alert, keeps modal open, and re-enables Save on DB error', async () => {
			const alertSpy = jest.spyOn(Alert, 'alert');
			const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
			useStore.setState({
				createTransactionBatch: jest.fn().mockRejectedValue(new Error('disk full')),
			});

			try {
				const { getByTestId, getByText } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);

				fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
				fireEvent.press(getByTestId('transaction-save-button'));

				await waitFor(() => expect(alertSpy).toHaveBeenCalled());

				expect(alertSpy).toHaveBeenCalledWith('Save failed', expect.any(String));
				expect(consoleErrorSpy).toHaveBeenCalledWith(
					'Failed to save transaction:',
					expect.any(Error)
				);
				// Modal stays open — onClose must NOT have been called
				expect(mockOnClose).not.toHaveBeenCalled();
				// isSubmitting reset — button re-enabled and label restored
				expect(getByText('Save')).toBeTruthy();
				expect(
					getByTestId('transaction-save-button').props.accessibilityState?.disabled
				).toBeFalsy();
			} finally {
				consoleErrorSpy.mockRestore();
			}
		});

		it('does not create duplicate transactions on rapid double-press of Save', async () => {
			let resolveFirstSave: () => void;
			const batchSpy = jest
				.fn()
				.mockImplementationOnce(
					() =>
						new Promise<void>((resolve) => {
							resolveFirstSave = resolve;
						})
				)
				.mockResolvedValue(undefined);
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '100');

			const saveButton = getByTestId('transaction-save-button');
			fireEvent.press(saveButton); // first press → starts async save
			await act(async () => {}); // isSubmitting = true, button disabled
			fireEvent.press(saveButton); // second press → isSubmitting guard blocks it

			resolveFirstSave!(); // resolve the first save
			await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));

			// Only one batch call despite two presses
			expect(batchSpy).toHaveBeenCalledTimes(1);
		});

		it('includes note when provided', async () => {
			const batchSpy = jest.fn();
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
			fireEvent.changeText(getByTestId('transaction-note-input'), 'Weekly groceries');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							amount_minor: 10000,
							note: 'Weekly groceries',
						}),
					])
				);
			});
		});
	});

	describe('Suggested Amount', () => {
		it('shows suggested amount for income → account flow', () => {
			const incomeEntity: EntityWithBalance = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
				// Minor units.
				actual: 50000,
				planned: 300000,
				remaining: 250000,

				upcoming: 0,
			};

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={incomeEntity}
					toEntity={mockFromEntity}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('transaction-suggested-amount-button')).toBeTruthy();
		});

		it('shows suggested amount for account → saving flow', () => {
			const savingEntity: EntityWithBalance = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 0,
				actual: 200,
				planned: 1000,
				remaining: 800,

				upcoming: 0,
			};

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={savingEntity}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('transaction-suggested-amount-button')).toBeTruthy();
		});

		it('does not show suggested amount for account → category flow', () => {
			const { queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('transaction-suggested-amount-button')).toBeNull();
		});

		it('populates amount when suggested button is pressed', () => {
			const incomeEntity: EntityWithBalance = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
				// Minor units.
				actual: 50000,
				planned: 300000,
				remaining: 250000,

				upcoming: 0,
			};

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={incomeEntity}
					toEntity={mockFromEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('transaction-suggested-amount-button'));

			const amountInput = getByTestId('transaction-amount-input');
			expect(amountInput.props.value).toBe('2500');
		});
	});

	describe('Cancel Button', () => {
		it('calls onClose when cancel is pressed', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('transaction-cancel-button'));

			expect(mockOnClose).toHaveBeenCalled();
		});
	});

	describe('amount sanitization (USD entity)', () => {
		it('typing "24.24.24" yields "24.24"', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			const input = getByTestId('transaction-amount-input');
			fireEvent.changeText(input, '24.24.24');
			expect(input.props.value).toBe('24.24');
		});

		it('typing "24,24.24" yields "24.24"', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			const input = getByTestId('transaction-amount-input');
			fireEvent.changeText(input, '24,24.24');
			expect(input.props.value).toBe('24.24');
		});

		it('typing "24.4204300034" yields "24.42"', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			const input = getByTestId('transaction-amount-input');
			fireEvent.changeText(input, '24.4204300034');
			expect(input.props.value).toBe('24.42');
		});
	});
});
