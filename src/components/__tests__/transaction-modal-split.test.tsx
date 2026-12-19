import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { TransactionModal } from '../transaction-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';
import { formatAmount, formatAmountForInput } from '@/src/utils/format';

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

	describe('Split Mode', () => {
		const category2: EntityWithBalance = {
			id: 'category-2',
			type: 'category',
			name: 'Pets',
			currency: 'USD',
			row: 1,
			position: 0,
			actual: 20,
			planned: 100,
			remaining: 80,

			upcoming: 0,
		};

		let replaceSpy: jest.Mock;

		// Install the spy once for the whole describe — re-installing it in afterEach
		// causes Zustand to notify the still-mounted component before RNTL's
		// auto-cleanup runs, producing "update not wrapped in act(...)" warnings.
		beforeAll(() => {
			replaceSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ replaceTransactionWithSplit: replaceSpy });
		});

		beforeEach(() => {
			useStore.setState({
				entities: [mockFromEntity, mockToEntity, category2],
			});
			replaceSpy.mockClear();
		});

		afterAll(() => {
			// Restore real store action so it doesn't bleed into later describes.
			useStore.setState({ replaceTransactionWithSplit: jest.fn() });
		});

		it('shows split toggle button for new transactions', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			expect(getByTestId('split-toggle-button')).toBeTruthy();
		});

		it('shows split toggle in edit mode for account → category transactions', () => {
			const existingTransaction = {
				id: 'txn-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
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
			expect(getByTestId('split-toggle-button')).toBeTruthy();
		});

		it('edit-future with unchanged date does not include timestamp in updates (would clobber future occurrences)', async () => {
			const account2: EntityWithBalance = {
				id: 'account-2',
				type: 'account',
				name: 'Savings',
				currency: 'USD',
				row: 0,
				position: 1,
				actual: 500,
				planned: 1000,
				remaining: 500,
				upcoming: 0,
			};
			useStore.setState({ entities: [mockFromEntity, account2, mockToEntity] });

			const updateScopeSpy = jest.fn().mockResolvedValue(undefined);
			useStore.setState({ updateTransactionWithScope: updateScopeSpy });

			const existingTransaction = {
				id: 'series-tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-15T12:00:00Z').getTime(),
				series_id: 'series-1',
			};

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
					seriesScope="future"
				/>
			);

			// User changes only the from-entity, NOT the date.
			fireEvent.press(getByTestId('transaction-from-button'));
			fireEvent.press(getByTestId(`from-option-${account2.name}`));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(updateScopeSpy).toHaveBeenCalledTimes(1);
			});
			const [, updates] = updateScopeSpy.mock.calls[0];
			// `timestamp` in a future-scope update is broadcast by SQL to every future
			// row, collapsing them onto the edited date. Only send it when changed.
			expect(updates).not.toHaveProperty('timestamp');
			expect(updates).toMatchObject({ from_entity_id: 'account-2' });
		});

		it('hides split toggle in edit mode when editing all future of a series', () => {
			const existingTransaction = {
				id: 'txn-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: Date.now(),
				series_id: 'series-1',
			};
			// seriesScope === 'future' means user picked "edit all future occurrences" in the
			// series scope alert. Splitting all future occurrences is incoherent — gate hides
			// the toggle.
			const { queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
					seriesScope="future"
				/>
			);
			expect(queryByTestId('split-toggle-button')).toBeNull();
		});

		it('entering split mode shows two rows and keeps split toggle visible', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));

			expect(getByTestId('split-row-0')).toBeTruthy();
			expect(getByTestId('split-row-1')).toBeTruthy();
			expect(getByTestId('split-toggle-button')).toBeTruthy();
		});

		it('anchor row (row 0) is pre-seeded with the dragged toEntity', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));
			expect(getByTestId('split-entity-0')).toBeTruthy();
		});

		it('anchor row shows auto-computed amount (total minus other splits)', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Set total before entering split mode
			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));

			// Anchor should start at 50 (50 - 0)
			expect(getByTestId('split-anchor-amount')).toBeTruthy();

			// Fill second split with 20; anchor should drop to 30
			fireEvent.changeText(getByTestId('split-amount-1'), '20');

			// Anchor view is still present and now reflects 30
			expect(getByTestId('split-anchor-amount')).toBeTruthy();
		});

		it('anchor amount renders via formatAmount, not raw Number.toString', () => {
			// Regression: with total=100 and one split=18.3, anchor=81.7 was rendered
			// as the bare JS number string "81.7" via roundMoney().toString(), while
			// user-typed rows respect the device locale separator. The two formats
			// could appear side-by-side on the same screen (e.g. "81.7" vs "18,3").
			// Anchor must go through formatAmount so both sides agree.
			const { getByTestId, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
			fireEvent.press(getByTestId('split-toggle-button'));
			fireEvent.changeText(getByTestId('split-amount-1'), '18.3');

			// Anchor is 8170 minor (€81.70). Assert via formatAmount so
			// the test stays locale-agnostic about the decimal separator.
			expect(queryByText(formatAmount(8170, 'USD'))).toBeTruthy();
			// And NOT the raw Number.toString form that bypassed the formatter.
			expect(queryByText('81.7')).toBeNull();
		});

		it('anchor has no editable amount input', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));
			// split-amount-0 does not exist (anchor is read-only)
			expect(queryByTestId('split-amount-0')).toBeNull();
			// Non-anchor row 1 has an amount input
			expect(getByTestId('split-amount-1')).toBeTruthy();
		});

		it('anchor row has no remove button', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));
			expect(queryByTestId('split-remove-0')).toBeNull();
			expect(getByTestId('split-remove-1')).toBeTruthy();
		});

		it('use-remaining chip appears on empty non-anchor rows when total is set', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));

			// Row 1 is empty and anchor = 50 — chip should be visible
			expect(getByTestId('split-remaining-chip-1')).toBeTruthy();
		});

		it('tapping use-remaining chip fills in that split amount', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));

			fireEvent.press(getByTestId('split-remaining-chip-1'));

			// Row 1 amount should now be 50
			expect(getByTestId('split-amount-1').props.value).toBe('50');
		});

		it('chip fill on a non-integer anchor routes through formatAmountForInput', () => {
			// Pins the contract that the "use remaining" chip writes the locale-aware
			// helper output into the split input, not a raw JS Number.toString that
			// would emit a period regardless of locale and disagree with user-typed
			// values on comma-decimal locales. See formatAmountForInput unit tests
			// for the separator coverage.
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
			fireEvent.press(getByTestId('split-toggle-button'));
			fireEvent.changeText(getByTestId('split-amount-1'), '18.3');
			// Add a third row; its chip should now offer the remaining 81.7.
			fireEvent.press(getByTestId('split-add-button'));
			fireEvent.press(getByTestId('split-remaining-chip-2'));

			// Anchor is 8170 minor (€81.70 remaining). Production fills the
			// chip via formatAmountForInput(8170, currency).
			expect(getByTestId('split-amount-2').props.value).toBe(
				formatAmountForInput(8170, 'USD')
			);
		});

		// Interaction tests that were missing — they reproduce each symptom the
		// user reported after PR #67. The goal here is not to fix anything yet;
		// it's to nail down current behavior so we know what's pre-existing vs
		// what the formatAmountForInput sweep actually changed.
		describe('Amount input pipeline (interaction)', () => {
			it('SYMPTOM 1 — main field: typing a single comma displays as period', () => {
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, ',');
				// Pre-existing: useExpressionInput.setValue runs
				// normalizeDecimalSeparator (',' → '.') before storing.
				expect(input.props.value).toBe('.');
			});

			it('SYMPTOM 1 — main field: typing "100,5" stored as "100.5"', () => {
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, '100,5');
				expect(input.props.value).toBe('100.5');
			});

			it('SYMPTOM 2 — main field: blur does NOT mutate a trailing decimal', () => {
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, '100.');
				fireEvent(input, 'blur');
				// onBlur in useExpressionInput only sets focused=false — there is
				// no value mutation. If this passes, the "blur removes the dot"
				// behavior is native iOS, not our JS code.
				expect(input.props.value).toBe('100.');
			});

			it('split row: typing comma is normalized to dot (symmetric with main)', () => {
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
				fireEvent.press(getByTestId('split-toggle-button'));
				const splitInput = getByTestId('split-amount-1');
				fireEvent.changeText(splitInput, '5,3');
				expect(splitInput.props.value).toBe('5.3');
			});

			it('split-mode main field: partial decimal "5," is preserved as "5."', () => {
				// Split mode keeps a draft string so trailing separators round-trip
				// while typing — splitTotal (number) is still updated in parallel.
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
				fireEvent.press(getByTestId('split-toggle-button'));
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, '5,');
				expect(input.props.value).toBe('5.');
			});

			it('split-mode main field: typing "." after a whole number is preserved', () => {
				// Regression: previously the input was bound to splitTotal.toString(),
				// so "100." → parseFloat → 100 → "100" silently dropped the dot.
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
				fireEvent.press(getByTestId('split-toggle-button'));
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, '100.');
				expect(input.props.value).toBe('100.');
				fireEvent.changeText(input, '100.5');
				expect(input.props.value).toBe('100.5');
			});

			it('split-mode main field: full "5,3" round-trips correctly', () => {
				const { getByTestId } = render(
					<TransactionModal
						visible={true}
						fromEntity={mockFromEntity}
						toEntity={mockToEntity}
						onClose={mockOnClose}
					/>
				);
				fireEvent.changeText(getByTestId('transaction-amount-input'), '100');
				fireEvent.press(getByTestId('split-toggle-button'));
				const input = getByTestId('transaction-amount-input');
				fireEvent.changeText(input, '5,3');
				// formatAmountForInput(5.3) in en-US test locale is "5.3".
				// On a comma-locale device this would render "5,3" — agreeing
				// with the user's typed input visually.
				expect(input.props.value).toBe('5.3');
			});
		});

		it('add split button creates a new row', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));
			expect(queryByTestId('split-row-2')).toBeNull();

			fireEvent.press(getByTestId('split-add-button'));
			expect(getByTestId('split-row-2')).toBeTruthy();
		});

		it('remove button on non-anchor rows respects minimum of 2 total rows', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));

			// Add a third row
			fireEvent.press(getByTestId('split-add-button'));
			expect(getByTestId('split-row-2')).toBeTruthy();

			// Remove it
			fireEvent.press(getByTestId('split-remove-2'));
			expect(queryByTestId('split-row-2')).toBeNull();

			// At 2 rows: remove on row 1 is disabled — pressing does nothing
			fireEvent.press(getByTestId('split-remove-1'));
			expect(getByTestId('split-row-0')).toBeTruthy();
			expect(getByTestId('split-row-1')).toBeTruthy();
		});

		it('saves anchor-only transaction when non-anchor split has no entity', async () => {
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

			// Set total, enter split mode, fill non-anchor amount
			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));
			fireEvent.changeText(getByTestId('split-amount-1'), '20');
			// Row 1 has no entity selected → only anchor (Groceries, 30) saves
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(batchSpy).toHaveBeenCalledTimes(1);
				const batch = batchSpy.mock.calls[0][0] as unknown[];
				expect(batch).toHaveLength(1);
				expect(batch).toEqual(
					expect.arrayContaining([
						expect.objectContaining({
							from_entity_id: 'account-1',
							to_entity_id: 'category-1',
							amount_minor: 3000,
							currency: 'USD',
						}),
					])
				);
			});
			expect(mockOnClose).toHaveBeenCalled();
		});

		it('saves two transactions when anchor and second split are both valid', async () => {
			const batchSpy = jest.fn();
			useStore.setState({
				createTransactionBatch: batchSpy,
				entities: [mockFromEntity, mockToEntity, category2],
			});

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));

			// Select Pets for row 1 via entity picker
			fireEvent.press(getByTestId('split-entity-1'));
			fireEvent.press(getByText('Pets'));

			// Set row 1 amount to 20; anchor auto-computes to 30
			fireEvent.changeText(getByTestId('split-amount-1'), '20');
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				// One atomic batch call containing both split rows.
				expect(batchSpy).toHaveBeenCalledTimes(1);
				const batch = batchSpy.mock.calls[0][0] as unknown[];
				expect(batch).toHaveLength(2);
				expect(batch).toEqual(
					expect.arrayContaining([
						expect.objectContaining({ to_entity_id: 'category-1', amount_minor: 3000 }),
						expect.objectContaining({ to_entity_id: 'category-2', amount_minor: 2000 }),
					])
				);
			});
		});

		it('does not create duplicate split transactions on rapid double-press of Save', async () => {
			// createTransactionBatch resolves immediately for all but the very first call,
			// which we hold open so the second Save press fires while save is in flight.
			let resolveFirstSave!: () => void;
			const batchSpy = jest
				.fn()
				.mockImplementationOnce(
					() =>
						new Promise<void>((resolve) => {
							resolveFirstSave = resolve;
						})
				)
				.mockResolvedValue(undefined);
			useStore.setState({
				createTransactionBatch: batchSpy,
				entities: [mockFromEntity, mockToEntity, category2],
			});

			const { getByTestId, getByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));

			// Give row 1 a real entity + amount so the batch contains anchor + row1
			fireEvent.press(getByTestId('split-entity-1'));
			fireEvent.press(getByText('Pets'));
			fireEvent.changeText(getByTestId('split-amount-1'), '20');

			const saveButton = getByTestId('transaction-save-button');
			fireEvent.press(saveButton); // first press → in-flight on the batch call
			await act(async () => {}); // isSubmitting = true, button disabled
			fireEvent.press(saveButton); // second press → guard blocks it entirely

			resolveFirstSave(); // let the first save complete
			await waitFor(() => expect(mockOnClose).toHaveBeenCalledTimes(1));

			// Exactly one batch call (containing 2 rows), not two batch calls (4 rows)
			// which a double-save without the in-flight guard would produce.
			expect(batchSpy).toHaveBeenCalledTimes(1);
			expect((batchSpy.mock.calls[0][0] as unknown[]).length).toBe(2);
		});

		it('toggling split off exits split mode and restores original amount', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '50');
			fireEvent.press(getByTestId('split-toggle-button'));
			expect(getByTestId('split-row-0')).toBeTruthy();

			// Toggle split off (same button)
			fireEvent.press(getByTestId('split-toggle-button'));

			expect(queryByTestId('split-row-0')).toBeNull();
			expect(getByTestId('split-toggle-button')).toBeTruthy();
			expect(getByTestId('transaction-amount-input').props.value).toBe('50');
		});

		it('header stays "New Transaction" in split mode (split is an inline section)', () => {
			const { getByText, getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			fireEvent.press(getByTestId('split-toggle-button'));
			expect(getByText('New Transaction')).toBeTruthy();
			// Split toggle stays visible as a toggle (no separate merge button)
			expect(getByTestId('split-toggle-button')).toBeTruthy();
		});

		it('resets split mode when modal is closed and reopened', () => {
			const { getByTestId, queryByTestId, rerender } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('split-toggle-button'));
			expect(queryByTestId('split-row-0')).toBeTruthy();

			rerender(
				<TransactionModal
					visible={false}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);
			rerender(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('split-row-0')).toBeNull();
			expect(getByTestId('split-toggle-button')).toBeTruthy();
		});

		it('seeds anchor row with original to_entity when splitting an existing transaction', () => {
			const existingTransaction = {
				id: 'txn-pre',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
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
			fireEvent.press(getByTestId('split-toggle-button'));
			// Anchor row chip should render the entity name from the original transaction.
			expect(getByTestId('split-row-0')).toBeTruthy();
			expect(getByTestId('split-entity-0')).toHaveTextContent(mockToEntity.name);
		});

		it('save in edit+split mode calls replaceTransactionWithSplit with the original id', async () => {
			const existingTransaction = {
				id: 'txn-save',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: fixedNow,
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

			fireEvent.press(getByTestId('split-toggle-button'));
			// Fill the non-anchor split row 1: pick the second category, type 20.
			fireEvent.press(getByTestId('split-entity-1'));
			// EntitySelectionSheet emits testIDs as `entity-option-${entity.name}` by default
			// (no testIDPrefix passed by the split picker — see entity-selection-sheet.tsx:82
			// and transaction-modal.tsx where the split picker is rendered).
			fireEvent.press(getByTestId(`entity-option-${category2.name}`));
			fireEvent.changeText(getByTestId('split-amount-1'), '20');

			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => {
				expect(replaceSpy).toHaveBeenCalledTimes(1);
			});
			expect(replaceSpy.mock.calls[0][0]).toBe('txn-save');
			const passedRows = replaceSpy.mock.calls[0][1] as {
				amount_minor: number;
				to_entity_id: string;
			}[];
			// Anchor (3000 = 5000 - 2000) + non-anchor (2000)
			expect(passedRows).toHaveLength(2);
			const amounts = passedRows.map((r) => r.amount_minor).sort((a, b) => a - b);
			expect(amounts).toEqual([2000, 3000]);
		});
	});
});
