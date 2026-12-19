import React from 'react';
import { Alert, type AlertButton } from 'react-native';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { TransactionModal } from '../transaction-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import type { EntityWithBalance, Transaction } from '@/src/types';
import { useStore } from '@/src/store';
import { earlyConfirmPrompt } from '@/src/utils/early-confirm';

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

	describe('Edit Mode', () => {
		it('pre-fills form with existing transaction data', () => {
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 25000,
				currency: 'USD',
				timestamp: new Date('2026-01-05').getTime(),
				note: 'Existing note',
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

			expect(getByText('Edit Transaction')).toBeTruthy();

			const amountInput = getByTestId('transaction-amount-input');
			expect(amountInput.props.value).toBe('250');

			const noteInput = getByTestId('transaction-note-input');
			expect(noteInput.props.value).toBe('Existing note');
		});

		it('updates transaction on save in edit mode', async () => {
			const updateTransactionSpy = jest.fn();
			useStore.setState({ updateTransaction: updateTransactionSpy });

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 25000,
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

			fireEvent.changeText(getByTestId('transaction-amount-input'), '300');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(updateTransactionSpy).toHaveBeenCalledWith(
					'txn-1',
					expect.objectContaining({
						amount_minor: 30000,
					})
				);
			});

			expect(mockOnClose).toHaveBeenCalled();
		});

		it('rounds floating point amounts when editing', () => {
			// Simulate a transaction amount with floating point precision issues
			// This can happen when amounts are stored/retrieved from SQLite REAL columns
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 115, // Floating point precision artifact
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

			const amountInput = getByTestId('transaction-amount-input');
			// Should display "1.15", not "1.1500000000091"
			expect(amountInput.props.value).toBe('1.15');
		});

		it('does not show suggested amount in edit mode', () => {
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

			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			const { queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={incomeEntity}
					toEntity={mockFromEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			expect(queryByTestId('transaction-suggested-amount-button')).toBeNull();
		});
	});

	describe('Delete Button', () => {
		it('shows delete button in edit mode', () => {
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

			expect(getByTestId('transaction-delete-button')).toBeTruthy();
		});

		it('does not show delete button in create mode', () => {
			const { queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('transaction-delete-button')).toBeNull();
		});

		it('shows confirmation alert on delete press', () => {
			const alertSpy = jest.spyOn(Alert, 'alert');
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

			fireEvent.press(getByTestId('transaction-delete-button'));

			expect(alertSpy).toHaveBeenCalledWith(
				'Delete Transaction',
				'Are you sure you want to delete this transaction?',
				expect.arrayContaining([
					expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
					expect.objectContaining({ text: 'Delete', style: 'destructive' }),
				])
			);
		});

		it('deletes transaction and closes modal on confirm', () => {
			const deleteTransactionSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ deleteTransaction: deleteTransactionSpy });
			const alertSpy = jest.spyOn(Alert, 'alert');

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

			fireEvent.press(getByTestId('transaction-delete-button'));

			// Simulate pressing "Delete" in the alert
			const destructiveButton = alertSpy.mock.calls[0]![2]?.find(
				(btn: AlertButton) => btn.style === 'destructive'
			);
			destructiveButton?.onPress?.();

			expect(deleteTransactionSpy).toHaveBeenCalledWith('txn-1');
			expect(mockOnClose).toHaveBeenCalled();
		});
	});

	// The scope ("this one" / "all future") is chosen once, when the occurrence is
	// opened for editing, and arrives here as `seriesScope`. Deleting must reuse it
	// instead of asking again, but still confirm, since delete is
	// destructive.
	describe('Delete Button — recurring occurrence', () => {
		const seriesTransaction = {
			id: 'txn-1',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 10000,
			currency: 'USD',
			timestamp: fixedNow,
			series_id: 'series-1',
		};

		const renderAndPressDelete = (props: {
			existingTransaction: typeof seriesTransaction & { isVirtual?: boolean };
			seriesScope?: 'single' | 'future';
		}) => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					{...props}
				/>
			);
			fireEvent.press(getByTestId('transaction-delete-button'));
		};

		const pressDestructive = (alertSpy: jest.SpyInstance) => {
			const buttons = alertSpy.mock.calls[0]![2] as AlertButton[] | undefined;
			buttons?.find((btn) => btn.style === 'destructive')?.onPress?.();
		};

		let deleteTransactionWithScope: jest.Mock;
		let excludeOccurrence: jest.Mock;
		let materializeOccurrence: jest.Mock;

		beforeEach(() => {
			deleteTransactionWithScope = jest.fn().mockResolvedValue(undefined);
			excludeOccurrence = jest.fn().mockResolvedValue(undefined);
			materializeOccurrence = jest.fn().mockResolvedValue(undefined);
			useStore.setState({
				deleteTransactionWithScope,
				excludeOccurrence,
				materializeOccurrence,
			});
		});

		it('confirms without re-asking for scope when scope is already known', () => {
			const alertSpy = jest.spyOn(Alert, 'alert');

			renderAndPressDelete({
				existingTransaction: seriesTransaction,
				seriesScope: 'single',
			});

			expect(alertSpy).toHaveBeenCalledWith(
				'Delete Recurring Transaction',
				'Delete this occurrence only?',
				[
					expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
					expect.objectContaining({ text: 'Delete', style: 'destructive' }),
				]
			);

			pressDestructive(alertSpy);

			expect(deleteTransactionWithScope).toHaveBeenCalledWith('txn-1', 'single');
			expect(mockOnClose).toHaveBeenCalled();
		});

		it('deletes the rest of the series when the chosen scope is "future"', () => {
			const alertSpy = jest.spyOn(Alert, 'alert');

			renderAndPressDelete({
				existingTransaction: seriesTransaction,
				seriesScope: 'future',
			});

			expect(alertSpy).toHaveBeenCalledWith(
				'Delete Recurring Transaction',
				'Delete this and all future occurrences?',
				expect.any(Array)
			);

			pressDestructive(alertSpy);

			expect(deleteTransactionWithScope).toHaveBeenCalledWith('txn-1', 'future');
		});

		it('records an exclusion for a virtual occurrence deleted with scope "single"', async () => {
			const alertSpy = jest.spyOn(Alert, 'alert');
			const virtualOccurrence = { ...seriesTransaction, isVirtual: true };

			renderAndPressDelete({
				existingTransaction: virtualOccurrence,
				seriesScope: 'single',
			});
			pressDestructive(alertSpy);

			await waitFor(() =>
				expect(excludeOccurrence).toHaveBeenCalledWith(
					expect.objectContaining({ id: 'txn-1', isVirtual: true })
				)
			);
			expect(deleteTransactionWithScope).not.toHaveBeenCalled();
			expect(materializeOccurrence).not.toHaveBeenCalled();
		});

		// Future-scope deletes are id-based, so a virtual occurrence needs a real
		// row before the delete runs. Holding materializeOccurrence pending pins
		// that the delete actually *waits* — asserting call order alone still
		// passes if the await is dropped.
		it('materializes a virtual occurrence before deleting the rest of the series', async () => {
			const alertSpy = jest.spyOn(Alert, 'alert');
			let finishMaterialize!: () => void;
			materializeOccurrence.mockReturnValue(
				new Promise<void>((resolve) => {
					finishMaterialize = resolve;
				})
			);

			renderAndPressDelete({
				existingTransaction: { ...seriesTransaction, isVirtual: true },
				seriesScope: 'future',
			});
			pressDestructive(alertSpy);

			await act(async () => {});
			expect(materializeOccurrence).toHaveBeenCalledWith(
				expect.objectContaining({ id: 'txn-1', isVirtual: true })
			);
			expect(deleteTransactionWithScope).not.toHaveBeenCalled();

			finishMaterialize();

			await waitFor(() =>
				expect(deleteTransactionWithScope).toHaveBeenCalledWith('txn-1', 'future')
			);
			expect(excludeOccurrence).not.toHaveBeenCalled();
		});

		// The confirm exists precisely so the user can back out of a destructive
		// action — Cancel must touch neither the store nor the modal.
		it('deletes nothing when the confirmation is cancelled', () => {
			const alertSpy = jest.spyOn(Alert, 'alert');

			renderAndPressDelete({
				existingTransaction: seriesTransaction,
				seriesScope: 'future',
			});

			const buttons = alertSpy.mock.calls[0]![2] as AlertButton[] | undefined;
			const cancelButton = buttons?.find((btn) => btn.style === 'cancel');
			expect(cancelButton).toBeTruthy();
			cancelButton?.onPress?.();

			expect(deleteTransactionWithScope).not.toHaveBeenCalled();
			expect(excludeOccurrence).not.toHaveBeenCalled();
			expect(materializeOccurrence).not.toHaveBeenCalled();
			expect(mockOnClose).not.toHaveBeenCalled();
		});

		it('still asks for scope when none was chosen up front', () => {
			const alertSpy = jest.spyOn(Alert, 'alert');

			renderAndPressDelete({ existingTransaction: seriesTransaction });

			const buttons = alertSpy.mock.calls[0]![2] as AlertButton[] | undefined;
			expect(buttons?.map((btn) => btn.text)).toEqual([
				'Cancel',
				'This one only',
				'All future',
			]);

			// The scope picked here must still reach the delete.
			buttons?.find((btn) => btn.text === 'All future')?.onPress?.();

			expect(deleteTransactionWithScope).toHaveBeenCalledWith('txn-1', 'future');
		});
	});

	// The button routes through the same useConfirmTransaction flow as the
	// History row's Confirm pill; it must not duplicate that logic.
	describe('Confirm Now', () => {
		const baseTransaction = {
			id: 'txn-confirm-1',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 10000,
			currency: 'USD',
			timestamp: fixedNow,
		};

		const renderModal = (props: Partial<React.ComponentProps<typeof TransactionModal>> = {}) =>
			render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={baseTransaction}
					{...props}
				/>
			);

		it('offers Confirm now when editing an unconfirmed transaction', () => {
			const { getByTestId } = renderModal({
				existingTransaction: {
					...baseTransaction,
					is_confirmed: false,
					timestamp: Date.now() + 5 * 24 * 60 * 60 * 1000,
				},
			});

			expect(getByTestId('transaction-confirm-now-button')).toBeTruthy();
		});

		it('hides Confirm now for an already-confirmed transaction', () => {
			const { queryByTestId } = renderModal({
				existingTransaction: { ...baseTransaction, is_confirmed: true },
			});

			expect(queryByTestId('transaction-confirm-now-button')).toBeNull();
		});

		it('closes the modal and confirms the exact transaction when it is already due', () => {
			// baseTransaction.timestamp === fixedNow, so this fixture is due today —
			// the hook takes its no-dialog path straight to confirmTransaction. Route
			// the store call through a resolved spy (the mocked SQLite layer throws
			// for unconfigured queries) and assert the flow reaches it with the
			// right id — the ordering alone doesn't prove the wiring.
			const onClose = jest.fn();
			const confirmTransactionSpy = jest.fn().mockResolvedValue(undefined);
			const alertSpy = jest.spyOn(Alert, 'alert');
			useStore.setState({ confirmTransaction: confirmTransactionSpy });
			const { getByTestId } = renderModal({
				onClose,
				existingTransaction: { ...baseTransaction, is_confirmed: false },
			});

			fireEvent.press(getByTestId('transaction-confirm-now-button'));

			expect(onClose).toHaveBeenCalled();
			expect(alertSpy).not.toHaveBeenCalled();
			expect(confirmTransactionSpy).toHaveBeenCalledWith('txn-confirm-1');
		});

		// The button sits in the same scroll region as the editable fields,
		// so confirming `existingTransaction` (the prop) would silently throw away
		// whatever the user just typed and record the stored values instead.
		describe('pending edits', () => {
			// Stands in for the real store action: applies the update to state so the
			// confirm step can read back what the save actually persisted.
			const spyThatUpdatesState = () =>
				jest.fn((id: string, updates: Partial<Transaction>) => {
					useStore.setState((s) => ({
						transactions: s.transactions.map((t) =>
							t.id === id ? { ...t, ...updates } : t
						),
					}));
					return Promise.resolve();
				});

			const unconfirmed = { ...baseTransaction, is_confirmed: false };

			it('saves the edited amount before confirming', async () => {
				const updateTransaction = spyThatUpdatesState();
				const confirmTransaction = jest.fn().mockResolvedValue(undefined);
				setupStoreForTest({
					entities: [mockFromEntity, mockToEntity],
					transactions: [unconfirmed],
				});
				useStore.setState({ updateTransaction, confirmTransaction });
				const { getByTestId } = renderModal({ existingTransaction: unconfirmed });

				fireEvent.changeText(getByTestId('transaction-amount-input'), '300');
				fireEvent.press(getByTestId('transaction-confirm-now-button'));

				await waitFor(() => {
					expect(confirmTransaction).toHaveBeenCalledWith('txn-confirm-1');
				});
				expect(updateTransaction).toHaveBeenCalledWith(
					'txn-confirm-1',
					expect.objectContaining({ amount_minor: 30000 })
				);
				// The edit has to land first — confirming and then saving would record
				// the pre-edit amount as confirmed.
				expect(updateTransaction.mock.invocationCallOrder[0]!).toBeLessThan(
					confirmTransaction.mock.invocationCallOrder[0]!
				);
			});

			// The prop is the snapshot the modal was opened with; the store row is
			// what the save produced. The confirm flow reads the timestamp to decide
			// whether this is an early confirm, so it must read the saved row.
			it('confirms the saved transaction, not the prop it was opened with', async () => {
				const updateTransaction = spyThatUpdatesState();
				const confirmTransaction = jest.fn().mockResolvedValue(undefined);
				const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
				const staleProp = {
					...baseTransaction,
					is_confirmed: false,
					timestamp: fixedNow + 5 * 24 * 60 * 60 * 1000,
				};
				setupStoreForTest({
					entities: [mockFromEntity, mockToEntity],
					// Same id, dated today: the row the save leaves behind.
					transactions: [{ ...staleProp, timestamp: fixedNow }],
				});
				useStore.setState({ updateTransaction, confirmTransaction });
				const { getByTestId } = renderModal({ existingTransaction: staleProp });

				fireEvent.changeText(getByTestId('transaction-amount-input'), '300');
				fireEvent.press(getByTestId('transaction-confirm-now-button'));

				await waitFor(() => {
					expect(confirmTransaction).toHaveBeenCalledWith('txn-confirm-1');
				});
				// Confirming the stale prop would have read a date five days out and
				// raised the early-confirm dialog.
				expect(alertSpy).not.toHaveBeenCalled();
			});

			it('skips the save entirely when nothing was edited', async () => {
				const updateTransaction = spyThatUpdatesState();
				const confirmTransaction = jest.fn().mockResolvedValue(undefined);
				setupStoreForTest({
					entities: [mockFromEntity, mockToEntity],
					transactions: [unconfirmed],
				});
				useStore.setState({ updateTransaction, confirmTransaction });
				const { getByTestId } = renderModal({ existingTransaction: unconfirmed });

				fireEvent.press(getByTestId('transaction-confirm-now-button'));

				await waitFor(() => {
					expect(confirmTransaction).toHaveBeenCalledWith('txn-confirm-1');
				});
				// A no-op update would still churn `updated_at` and the reminder
				// fingerprint, forcing a pointless native reschedule.
				expect(updateTransaction).not.toHaveBeenCalled();
			});

			// Confirm now saves first, so it has to carry Save's validation verbatim.
			it('is inert while the form is invalid, exactly as Save is', () => {
				const updateTransaction = spyThatUpdatesState();
				const confirmTransaction = jest.fn().mockResolvedValue(undefined);
				setupStoreForTest({
					entities: [mockFromEntity, mockToEntity],
					transactions: [unconfirmed],
				});
				useStore.setState({ updateTransaction, confirmTransaction });
				const { getByTestId } = renderModal({ existingTransaction: unconfirmed });

				fireEvent.changeText(getByTestId('transaction-amount-input'), '');
				// Pinned to Save's own disabled state: the two must move together.
				const saveState = getByTestId('transaction-save-button').props.accessibilityState;
				expect(saveState).toEqual(expect.objectContaining({ disabled: true }));
				expect(
					getByTestId('transaction-confirm-now-button').props.accessibilityState
				).toEqual(saveState);

				fireEvent.press(getByTestId('transaction-confirm-now-button'));

				expect(updateTransaction).not.toHaveBeenCalled();
				expect(confirmTransaction).not.toHaveBeenCalled();
			});

			// Saving a split replaces this transaction with N new rows, so there is
			// no single transaction left for "confirm this one" to name.
			it('is hidden in split mode', () => {
				const { getByTestId, queryByTestId } = renderModal({
					existingTransaction: unconfirmed,
				});

				expect(queryByTestId('transaction-confirm-now-button')).toBeTruthy();
				fireEvent.press(getByTestId('split-toggle-button'));

				expect(queryByTestId('transaction-confirm-now-button')).toBeNull();
			});
		});

		it('shows the early-confirm dialog instead of confirming immediately when ahead of schedule', () => {
			const confirmTransactionSpy = jest.fn().mockResolvedValue(undefined);
			const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
			useStore.setState({ confirmTransaction: confirmTransactionSpy });

			const aheadTimestamp = fixedNow + 5 * 24 * 60 * 60 * 1000;
			// Computed the same way the hook computes it, so this assertion is
			// pinned to the exact dialog copy rather than a hand-typed guess.
			const prompt = earlyConfirmPrompt(aheadTimestamp, fixedNow);
			if (!prompt) throw new Error('fixture must be ahead of its scheduled day');

			const { getByTestId } = renderModal({
				existingTransaction: {
					...baseTransaction,
					is_confirmed: false,
					timestamp: aheadTimestamp,
				},
			});

			fireEvent.press(getByTestId('transaction-confirm-now-button'));

			expect(alertSpy).toHaveBeenCalledWith(
				'Confirm early?',
				`Scheduled for ${prompt.scheduledLabel}. Record it as today, ${prompt.todayLabel}?`,
				expect.arrayContaining([
					expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
					expect.objectContaining({ text: 'Confirm' }),
				])
			);
			// The dialog gates the write — accepting it is a separate user action,
			// already covered by use-confirm-transaction.test.tsx.
			expect(confirmTransactionSpy).not.toHaveBeenCalled();
		});
	});
});
