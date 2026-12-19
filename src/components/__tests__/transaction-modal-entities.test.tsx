import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { TransactionModal } from '../transaction-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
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

	describe('Entity Editing', () => {
		// Additional entities for testing entity changes
		const account2: Entity = {
			id: 'account-2',
			type: 'account',
			name: 'Savings',
			currency: 'USD',
			row: 1,
			position: 1,
		};

		const category2: Entity = {
			id: 'category-2',
			type: 'category',
			name: 'Transport',
			currency: 'USD',
			row: 2,
			position: 1,
		};

		const incomeEntity: Entity = {
			id: 'income-1',
			type: 'income',
			name: 'Salary',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		beforeEach(() => {
			// Set up store with multiple entities for selection
			useStore.setState({
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});
		});

		it('displays entity names in edit mode', () => {
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			expect(getByText('Checking')).toBeTruthy();
			expect(getByText('Groceries')).toBeTruthy();
		});

		it('opens from entity selection sheet when tapping from bubble in edit mode', () => {
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Tap on the from entity bubble (Checking)
			fireEvent.press(getByText('Checking'));

			// Selection sheet should open with "Select Source" title
			expect(getByText('Select Source')).toBeTruthy();
		});

		it('opens to entity selection sheet when tapping to bubble in edit mode', () => {
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Tap on the to entity bubble (Groceries)
			fireEvent.press(getByText('Groceries'));

			// Selection sheet should open with "Select Destination" title
			expect(getByText('Select Destination')).toBeTruthy();
		});

		it('updates transaction with new from_entity_id when changed', async () => {
			const updateTransactionSpy = jest.fn();
			useStore.setState({
				updateTransaction: updateTransactionSpy,
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Open from selection sheet
			fireEvent.press(getByText('Checking'));

			// Select a different account (Savings)
			fireEvent.press(getByText('Savings'));

			// Save the transaction
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(updateTransactionSpy).toHaveBeenCalledWith(
					'txn-1',
					expect.objectContaining({
						from_entity_id: 'account-2',
					})
				);
			});
		});

		it('updates transaction with new to_entity_id when changed', async () => {
			const updateTransactionSpy = jest.fn();
			useStore.setState({
				updateTransaction: updateTransactionSpy,
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Open to selection sheet
			fireEvent.press(getByText('Groceries'));

			// Select a different category (Transport)
			fireEvent.press(getByText('Transport'));

			// Save the transaction
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(updateTransactionSpy).toHaveBeenCalledWith(
					'txn-1',
					expect.objectContaining({
						to_entity_id: 'category-2',
					})
				);
			});
		});

		it('does not include entity IDs in update when unchanged', async () => {
			const updateTransactionSpy = jest.fn();
			useStore.setState({
				updateTransaction: updateTransactionSpy,
				entities: [mockFromEntity, mockToEntity, account2, category2],
			});

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Just change the amount, don't change entities
			fireEvent.changeText(getByTestId('transaction-amount-input'), '200');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(updateTransactionSpy).toHaveBeenCalledWith(
					'txn-1',
					expect.objectContaining({
						amount_minor: 20000,
					})
				);
			});

			// Should NOT include from_entity_id or to_entity_id since they weren't changed
			const callArgs = updateTransactionSpy.mock.calls[0][1];
			expect(callArgs.from_entity_id).toBeUndefined();
			expect(callArgs.to_entity_id).toBeUndefined();
		});

		it('entity bubbles are tappable in new transaction mode', () => {
			useStore.setState({
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Tap on the from entity bubble
			fireEvent.press(getByText('Checking'));

			// Selection sheet should open
			expect(getByText('Select Source')).toBeTruthy();
		});

		it('saves DnD transaction with changed From entity', async () => {
			const batchSpy = jest.fn();
			useStore.setState({
				createTransactionBatch: batchSpy,
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Change From from Checking to Savings
			fireEvent.press(getByText('Checking'));
			fireEvent.press(getByText('Savings'));

			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							from_entity_id: 'account-2',
							to_entity_id: 'category-1',
							amount_minor: 5000,
						}),
					])
				);
			});
		});

		it('saves DnD transaction with changed To entity', async () => {
			const batchSpy = jest.fn();
			useStore.setState({
				createTransactionBatch: batchSpy,
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Change To from Groceries to Transport
			fireEvent.press(getByText('Groceries'));
			fireEvent.press(getByText('Transport'));

			fireEvent.changeText(getByTestId('transaction-amount-input'), '75');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							from_entity_id: 'account-1',
							to_entity_id: 'category-2',
							amount_minor: 7500,
						}),
					])
				);
			});
		});

		it('shows only valid entity options in from selection sheet', () => {
			useStore.setState({
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Open from selection sheet
			fireEvent.press(getByText('Checking'));

			// Should show accounts (valid: account -> category)
			expect(getByText('Savings')).toBeTruthy();

			// Should NOT show income (invalid: income -> category)
			// Note: Income entities shouldn't appear because income can only go to accounts
			expect(queryByText('Salary')).toBeNull();

			// Should NOT show categories (invalid: category -> category)
			expect(queryByText('Transport')).toBeNull();
		});

		it('shows only valid entity options in to selection sheet', () => {
			useStore.setState({
				entities: [mockFromEntity, mockToEntity, account2, category2, incomeEntity],
			});

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { getByText, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			// Open to selection sheet
			fireEvent.press(getByText('Groceries'));

			// Should show other categories (valid: account -> category)
			expect(getByText('Transport')).toBeTruthy();

			// Should show accounts (valid: account -> account)
			expect(getByText('Savings')).toBeTruthy();

			// Should NOT show income (invalid: account -> income)
			expect(queryByText('Salary')).toBeNull();
		});
	});

	describe('Default Account Pre-fill', () => {
		const incomeEntity: Entity = {
			id: 'income-1',
			type: 'income',
			name: 'Salary',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const defaultAccount: Entity = {
			id: 'account-default',
			type: 'account',
			name: 'Main Card',
			currency: 'USD',
			row: 0,
			position: 0,
			is_default: true,
		};
		const otherAccount: Entity = {
			id: 'account-other',
			type: 'account',
			name: 'Savings',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		const categoryEntity: Entity = {
			id: 'category-1',
			type: 'category',
			name: 'Groceries',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		it('pre-selects the default account as From in quickAdd mode', () => {
			useStore.setState({
				entities: [incomeEntity, defaultAccount, otherAccount, categoryEntity],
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

			// Default account name should be visible as the From entity
			expect(getByText('Main Card')).toBeTruthy();
			// "From" placeholder should NOT be visible (entity is pre-selected)
			expect(queryByText('From')).toBeNull();
		});

		it('does not pre-select a deleted default account', () => {
			useStore.setState({
				entities: [{ ...defaultAccount, is_deleted: true }, otherAccount, categoryEntity],
			});

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={null}
					toEntity={null}
					onClose={mockOnClose}
					quickAdd
				/>
			);

			// Should show empty "From" placeholder
			expect(getByText('From')).toBeTruthy();
		});

		it('shows empty From when no default account exists', () => {
			useStore.setState({
				entities: [incomeEntity, otherAccount, categoryEntity],
			});

			const { getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={null}
					toEntity={null}
					onClose={mockOnClose}
					quickAdd
				/>
			);

			expect(getByText('From')).toBeTruthy();
		});

		it('allows overriding the pre-selected default account', async () => {
			const batchSpy = jest.fn();
			useStore.setState({
				entities: [incomeEntity, defaultAccount, otherAccount, categoryEntity],
				createTransactionBatch: batchSpy,
			});

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={null}
					toEntity={null}
					onClose={mockOnClose}
					quickAdd
				/>
			);

			// Pre-selected, user taps to change
			fireEvent.press(getByText('Main Card'));
			fireEvent.press(getByText('Savings'));

			// Pick destination
			await act(async () => jest.advanceTimersByTime(400));
			fireEvent.press(getByText('Groceries'));

			await act(async () => jest.advanceTimersByTime(400));
			fireEvent.changeText(getByTestId('transaction-amount-input'), '25');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							from_entity_id: 'account-other',
							to_entity_id: 'category-1',
							amount_minor: 2500,
						}),
					])
				);
			});
		});
	});

	describe('Savings Funding', () => {
		const savingEntity: Entity = {
			id: 'saving-1',
			type: 'saving',
			name: 'Cats savings',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		beforeEach(() => {
			setupStoreForTest({
				entities: [mockFromEntity, mockToEntity, savingEntity],
			});
			// Simulate existing reservation via account→saving transaction
			useStore.setState({
				transactions: [
					{
						id: 'tx-res-1',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-1',
						amount_minor: 30000,
						currency: 'USD',
						timestamp: Date.now(),
					},
				],
			});
		});

		it('transaction amount equals entered amount, not entered + funded', async () => {
			const batchSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '10');
			fireEvent.press(getByText('Cats savings'));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				// Main transaction (in the same atomic batch as the release) is exactly
				// what was typed — release does NOT inflate it.
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							amount_minor: 1000,
							from_entity_id: 'account-1',
						}),
					])
				);
			});
		});

		it('creates saving→account release transaction for funded amount', async () => {
			const batchSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '10');
			fireEvent.press(getByText('Cats savings'));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				// Release sits in the same atomic batch as the main tx.
				expect(batchSpy).toHaveBeenCalledWith(
					expect.arrayContaining([
						expect.objectContaining({
							from_entity_id: 'saving-1',
							to_entity_id: 'account-1',
							amount_minor: 1000,
						}),
					])
				);
			});
		});

		it('caps funded amount at reservation max when entered exceeds it', async () => {
			const batchSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ createTransactionBatch: batchSpy });

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Amount exceeds reservation (400 > 300)
			fireEvent.changeText(getByTestId('transaction-amount-input'), '400');
			fireEvent.press(getByText('Cats savings'));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				// Main tx amount = typed; release capped at max reservation. Both rows
				// land in the same atomic batch — either both persist or neither does.
				expect(batchSpy).toHaveBeenCalledTimes(1);
				const batch = batchSpy.mock.calls[0][0] as unknown[];
				expect(batch).toHaveLength(2);
				expect(batch).toEqual(
					expect.arrayContaining([
						expect.objectContaining({ amount_minor: 40000 }),
						expect.objectContaining({
							from_entity_id: 'saving-1',
							to_entity_id: 'account-1',
							amount_minor: 30000,
						}),
					])
				);
			});
		});

		it('does not render savings section between amount and date', () => {
			const { queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Section should exist (account has reservations)
			expect(queryByText('Fund from savings')).toBeTruthy();
		});
	});
});
