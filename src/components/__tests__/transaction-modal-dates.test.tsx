import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { TransactionModal } from '../transaction-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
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

	describe('Recurrence UI', () => {
		it('does not render a "Generate ahead" horizon picker after enabling repeat', () => {
			const { getByTestId, queryByTestId, queryByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Sanity: horizon picker not present before toggling repeat.
			expect(queryByText('Generate ahead')).toBeNull();

			// Enable repeat — frequency / end-mode UI should appear.
			fireEvent.press(getByTestId('repeat-toggle'));
			expect(getByTestId('repeat-freq-monthly')).toBeTruthy();
			expect(getByTestId('repeat-end-never')).toBeTruthy();

			// Horizon UI must remain absent — it is now derived automatically.
			expect(queryByText('Generate ahead')).toBeNull();
			expect(queryByTestId('repeat-horizon-30')).toBeNull();
			expect(queryByTestId('repeat-horizon-90')).toBeNull();
			expect(queryByTestId('repeat-horizon-180')).toBeNull();
			expect(queryByTestId('repeat-horizon-365')).toBeNull();
		});

		it('seeds a default end count when switching to "After N"', () => {
			const addRecurringSpy = jest.fn();
			useStore.setState({ addRecurringTransaction: addRecurringSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '20');
			fireEvent.press(getByTestId('repeat-toggle'));
			fireEvent.press(getByTestId('repeat-end-count'));

			// Visible value in the input matches what save will persist — no silent "forever".
			expect(getByTestId('repeat-end-count-input').props.value).toBe('12');

			fireEvent.press(getByTestId('transaction-save-button'));

			expect(addRecurringSpy).toHaveBeenCalledWith(
				expect.any(Object),
				expect.objectContaining({ endCount: 12, endDate: null })
			);
		});

		it('seeds a default end date when switching to "Until date"', () => {
			const addRecurringSpy = jest.fn();
			useStore.setState({ addRecurringTransaction: addRecurringSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '20');
			fireEvent.press(getByTestId('repeat-toggle'));
			fireEvent.press(getByTestId('repeat-end-until'));
			fireEvent.press(getByTestId('transaction-save-button'));

			// Default seed is selectedDate + 1 year. With fixedNow = 2026-01-15, that's
			// approximately 2027-01-15.
			const oneYearOut = new Date(fixedNow);
			oneYearOut.setFullYear(oneYearOut.getFullYear() + 1);

			expect(addRecurringSpy).toHaveBeenCalledWith(
				expect.any(Object),
				expect.objectContaining({
					endDate: oneYearOut.getTime(),
					endCount: null,
				})
			);
		});

		it('+1 year reads as selected on entering "Until date", matching the seeded default', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('repeat-toggle'));
			fireEvent.press(getByTestId('repeat-end-until'));

			expect(
				getByTestId('transaction-repeat-end-preset-1y').props.accessibilityState.selected
			).toBe(true);
			expect(
				getByTestId('transaction-repeat-end-preset-6m').props.accessibilityState.selected
			).toBe(false);
		});

		it('+6 months sets the end date six months out from the transaction date', () => {
			const addRecurringSpy = jest.fn();
			useStore.setState({ addRecurringTransaction: addRecurringSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('transaction-amount-input'), '20');
			fireEvent.press(getByTestId('repeat-toggle'));
			fireEvent.press(getByTestId('repeat-end-until'));
			fireEvent.press(getByTestId('transaction-repeat-end-preset-6m'));
			fireEvent.press(getByTestId('transaction-save-button'));

			// fixedNow is 2026-01-15, so six months out is 2026-07-15.
			const sixMonthsOut = new Date(fixedNow);
			sixMonthsOut.setMonth(sixMonthsOut.getMonth() + 6);

			expect(addRecurringSpy).toHaveBeenCalledWith(
				expect.any(Object),
				expect.objectContaining({ endDate: sixMonthsOut.getTime() })
			);
		});

		it('hides the presets when the end mode is not "until"', () => {
			const { getByTestId, queryByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('repeat-toggle'));

			expect(queryByTestId('transaction-repeat-end-preset-1y')).toBeNull();
		});
	});

	describe('Date quick presets', () => {
		it('tapping Yesterday saves the previous civil day', async () => {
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

			fireEvent.changeText(getByTestId('transaction-amount-input'), '20');
			fireEvent.press(getByTestId('transaction-date-preset-yesterday'));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => expect(batchSpy).toHaveBeenCalled());

			// Yesterday relative to the frozen clock, computed the same way the
			// component does — via local components, so the assertion holds in any
			// runner timezone.
			const expected = new Date(fixedNow);
			expected.setDate(expected.getDate() - 1);

			const saved = new Date(batchSpy.mock.calls[0][0][0].timestamp);
			expect(saved.getFullYear()).toBe(expected.getFullYear());
			expect(saved.getMonth()).toBe(expected.getMonth());
			expect(saved.getDate()).toBe(expected.getDate());
		});

		it('Today is selected by default and Yesterday is not', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			expect(
				getByTestId('transaction-date-preset-today').props.accessibilityState.selected
			).toBe(true);
			expect(
				getByTestId('transaction-date-preset-yesterday').props.accessibilityState.selected
			).toBe(false);
		});

		it('selection follows the tapped preset', () => {
			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('transaction-date-preset-yesterday'));

			expect(
				getByTestId('transaction-date-preset-yesterday').props.accessibilityState.selected
			).toBe(true);
			expect(
				getByTestId('transaction-date-preset-today').props.accessibilityState.selected
			).toBe(false);
			// No assertion on the field's own text here: on iOS the native compact
			// picker IS the field's value, so there is no text of ours to read. The
			// Android text is `formatFullDate`, covered directly in format.test.ts.
		});

		it("the date field never repeats the chips' relative wording", () => {
			const { queryAllByText } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
				/>
			);

			// Exactly one "Today" in the whole form — the chip. The field printing
			// it as well is the redundancy this layout removes.
			expect(queryAllByText('Today')).toHaveLength(1);
			expect(queryAllByText('Yesterday')).toHaveLength(1);
		});

		it('preserves time-of-day when editing an existing transaction', async () => {
			// 09:17:33 on a day well before the frozen clock, so neither preset is
			// selected on open and the tap is an unambiguous move to yesterday.
			const existingTransaction = {
				id: 'txn-old',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 25000,
				currency: 'USD',
				timestamp: new Date(2025, 10, 4, 9, 17, 33, 0).getTime(),
			};
			const updateTransactionSpy = jest.fn();
			useStore.setState({ updateTransaction: updateTransactionSpy });

			const { getByTestId } = render(
				<TransactionModal
					visible={true}
					fromEntity={mockFromEntity}
					toEntity={mockToEntity}
					onClose={mockOnClose}
					existingTransaction={existingTransaction}
				/>
			);

			fireEvent.press(getByTestId('transaction-date-preset-yesterday'));
			fireEvent.press(getByTestId('transaction-save-button'));

			await waitFor(() => expect(updateTransactionSpy).toHaveBeenCalled());

			const [, updates] = updateTransactionSpy.mock.calls[0];
			const saved = new Date(updates.timestamp);
			const expected = new Date(fixedNow);
			expected.setDate(expected.getDate() - 1);

			expect(saved.getDate()).toBe(expected.getDate());
			// The edit path saves `selectedDate.getTime()` raw, so the row's own
			// 09:17:33 must survive the tap rather than being reset to midnight or
			// to the current clock time.
			expect(saved.getHours()).toBe(9);
			expect(saved.getMinutes()).toBe(17);
			expect(saved.getSeconds()).toBe(33);
		});
	});

	// The "+" mini-menu passes the kind it was opened for. A kind is a
	// pair of type filters plus a seed — the pickers never offer a pairing the
	// transaction rules would reject anyway.
});
