import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { EntityDetailModal } from '../entity-detail-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';
import { ICON_OPTIONS } from '@/src/constants/icons';
import { formatAmount } from '@/src/utils/format';

jest.mock('expo-haptics', () => ({
	impactAsync: jest.fn(),
	notificationAsync: jest.fn(),
	selectionAsync: jest.fn(),
	ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
	NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('expo-router', () => ({
	useRouter: () => ({ push: jest.fn() }),
}));

// Mock Alert.alert
jest.spyOn(Alert, 'alert');

describe('EntityDetailModal', () => {
	const mockEntity: EntityWithBalance = {
		id: 'entity-1',
		type: 'category',
		name: 'Groceries',
		currency: 'EUR',
		icon: 'shopping-bag',
		row: 0,
		position: 0,
		actual: 250,
		planned: 500,
		remaining: 250,
		upcoming: 0,
	};

	const mockOnClose = jest.fn();

	beforeEach(() => {
		jest.clearAllMocks();
		setupStoreForTest({ currentPeriod: '2026-01' });
	});

	describe('Rendering', () => {
		it('renders modal with entity data', () => {
			const { getByText, getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			expect(getByText('Edit Entity')).toBeTruthy();
			expect(getByTestId('entity-detail-name-input')).toBeTruthy();
			expect(getByTestId('entity-detail-amount-input')).toBeTruthy();
			expect(getByTestId('entity-detail-save-button')).toBeTruthy();
		});

		it('returns null when entity is null', () => {
			const { toJSON } = render(
				<EntityDetailModal visible={true} entity={null} onClose={mockOnClose} />
			);

			expect(toJSON()).toBeNull();
		});

		it('pre-fills name input with entity name', () => {
			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			const nameInput = getByTestId('entity-detail-name-input');
			expect(nameInput.props.value).toBe('Groceries');
		});

		it.each([
			{
				type: 'category' as const,
				name: 'Groceries',
				actual: 250,
				remaining: -250,
			},
			{
				type: 'saving' as const,
				name: 'Emergency Fund',
				actual: 1200,
				remaining: -1200,
			},
		])('hides Remaining when %s has no planned amount', ({ type, name, actual, remaining }) => {
			const { queryByText, getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={{
						...mockEntity,
						type,
						name,
						actual,
						planned: 0,
						remaining,
					}}
					onClose={mockOnClose}
				/>
			);

			expect(queryByText('Remaining')).toBeNull();
			expect(getByText(formatAmount(actual, 'EUR'))).toBeTruthy();
		});

		it('never shows Remaining for income entities even with a plan', () => {
			const { queryByText, getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={{
						...mockEntity,
						type: 'income',
						name: 'Salary',
						actual: 3000,
						planned: 5000,
						remaining: 2000,
					}}
					onClose={mockOnClose}
				/>
			);

			expect(queryByText('Remaining')).toBeNull();
			expect(getByText(formatAmount(3000, 'EUR'))).toBeTruthy();
		});
	});

	describe('Name Validation', () => {
		it('does not save when name is empty', async () => {
			const updateEntitySpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), '');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			// Wait a tick to ensure no async operations
			await waitFor(() => {
				expect(updateEntitySpy).not.toHaveBeenCalled();
			});
		});

		it('does not save when name is only whitespace', async () => {
			const updateEntitySpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), '   ');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).not.toHaveBeenCalled();
			});
		});

		it('shows error when name exceeds the shared limit', () => {
			const { getByTestId, getByText } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			const nameInput = getByTestId('entity-detail-name-input');
			const longName = 'a'.repeat(101);
			fireEvent.changeText(nameInput, longName);

			expect(getByText(/Name is too long/)).toBeTruthy();
		});

		it('does not save when name is too long', async () => {
			const updateEntitySpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), 'a'.repeat(101));
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).not.toHaveBeenCalled();
			});
		});

		it('allows saving a reasonably long name', async () => {
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();
			const longName = 'Emergency fund for yearly tax buffer';

			useStore.setState({ updateEntity: updateEntitySpy, setPlan: setPlanSpy });

			const { getByTestId, queryByText } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), longName);
			expect(queryByText(/Name is too long/)).toBeNull();
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalledWith(
					expect.objectContaining({
						id: mockEntity.id,
						name: longName,
					})
				);
			});
		});
	});

	describe('Entity Update', () => {
		it('updates entity with new name', async () => {
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy, setPlan: setPlanSpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), 'Food');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalledWith(
					expect.objectContaining({
						id: 'entity-1',
						name: 'Food',
						type: 'category',
					})
				);
			});

			expect(mockOnClose).toHaveBeenCalled();
		});

		it('updates plan amount', async () => {
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();
			setupStoreForTest({
				currentPeriod: '2026-01',
				plans: [
					{
						id: 'plan-1',
						entity_id: 'entity-1',
						period: 'all-time',
						period_start: '2026-01',
						planned_amount_minor: 50000,
					},
				],
			});
			useStore.setState({ updateEntity: updateEntitySpy, setPlan: setPlanSpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-amount-input'), '600');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setPlanSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						entity_id: 'entity-1',
						planned_amount_minor: 60000,
					})
				);
			});
		});

		it('does not create a zero-value plan when saving an unplanned entity', async () => {
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();
			const deletePlanSpy = jest.fn();
			useStore.setState({
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
				deletePlan: deletePlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockEntity, planned: 0, remaining: -250 }}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('entity-detail-name-input'), 'Food');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalled();
			});

			expect(setPlanSpy).not.toHaveBeenCalled();
			expect(deletePlanSpy).not.toHaveBeenCalled();
		});

		it('preserves existing plan when updating', async () => {
			const setPlanSpy = jest.fn();
			const updateEntitySpy = jest.fn();

			// Set up with plan for current period - all plans use 'all-time' period
			useStore.setState({
				currentPeriod: '2026-01',
				plans: [
					{
						id: 'plan-1',
						entity_id: 'entity-1',
						period: 'all-time',
						period_start: '2026-01',
						planned_amount_minor: 50000,
					},
				],
				setPlan: setPlanSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setPlanSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						id: 'plan-1', // Should reuse existing plan
						period_start: '2026-01',
					})
				);
			});
		});

		it('deletes an existing plan when the planned amount is cleared', async () => {
			const setPlanSpy = jest.fn();
			const deletePlanSpy = jest.fn();
			const updateEntitySpy = jest.fn();

			setupStoreForTest({
				currentPeriod: '2026-01',
				plans: [
					{
						id: 'plan-1',
						entity_id: 'entity-1',
						period: 'all-time',
						period_start: '2026-01',
						planned_amount_minor: 50000,
					},
				],
			});
			useStore.setState({
				setPlan: setPlanSpy,
				deletePlan: deletePlanSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-amount-input'), '');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(deletePlanSpy).toHaveBeenCalledWith('plan-1');
			});

			expect(setPlanSpy).not.toHaveBeenCalled();
		});

		it('supports browsing and selecting icons in the expanded picker', async () => {
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy, setPlan: setPlanSpy });

			const { getByTestId, queryByTestId, getByText } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-icon-picker-toggle'));
			expect(queryByTestId('entity-detail-icon-option-shield')).toBeNull();
			expect(getByText(`Show all ${ICON_OPTIONS.category.length} icons`)).toBeTruthy();

			fireEvent.press(getByText(`Show all ${ICON_OPTIONS.category.length} icons`));

			expect(getByTestId('entity-detail-icon-option-shield')).toBeTruthy();

			fireEvent.press(getByTestId('entity-detail-icon-option-shield'));
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalledWith(
					expect.objectContaining({
						id: 'entity-1',
						icon: 'shield',
					})
				);
			});
		});

		it('can expand and collapse the idle icon grid without searching', () => {
			const { getByTestId, getByText, queryByTestId, queryByText } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-icon-picker-toggle'));

			expect(queryByTestId('entity-detail-icon-option-shield')).toBeNull();
			expect(queryByText('Show less icons')).toBeNull();

			fireEvent.press(getByText(`Show all ${ICON_OPTIONS.category.length} icons`));

			expect(getByTestId('entity-detail-icon-option-shield')).toBeTruthy();
			expect(getByText('Show less icons')).toBeTruthy();

			fireEvent.press(getByText('Show less icons'));

			expect(queryByTestId('entity-detail-icon-option-shield')).toBeNull();
		});
	});

	describe('Delete Functionality', () => {
		it('shows confirmation alert when delete is pressed', () => {
			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-delete-button'));

			expect(Alert.alert).toHaveBeenCalledWith(
				'Delete Entity',
				expect.stringContaining('Groceries'),
				expect.arrayContaining([
					expect.objectContaining({ text: 'Cancel' }),
					expect.objectContaining({ text: 'Delete' }),
				])
			);
		});

		it('deletes entity when confirmed', async () => {
			const deleteEntitySpy = jest.fn();
			useStore.setState({ deleteEntity: deleteEntitySpy });

			// Mock Alert.alert to auto-confirm
			(Alert.alert as jest.Mock).mockImplementation((title, message, buttons) => {
				const deleteButton = buttons.find((b: AlertButton) => b.text === 'Delete');
				if (deleteButton && deleteButton.onPress) {
					deleteButton.onPress();
				}
			});

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-delete-button'));

			await waitFor(() => {
				expect(deleteEntitySpy).toHaveBeenCalledWith('entity-1');
				expect(mockOnClose).toHaveBeenCalled();
			});
		});
	});

	describe('Cancel Button', () => {
		it('calls onClose when cancel is pressed', () => {
			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.press(getByTestId('entity-detail-cancel-button'));

			expect(mockOnClose).toHaveBeenCalled();
		});
	});

	describe('Plan Period', () => {
		it('uses all-time period for saving entities', async () => {
			const savingEntity: EntityWithBalance = {
				...mockEntity,
				type: 'saving',
				name: 'Vacation',
			};

			const setPlanSpy = jest.fn();
			useStore.setState({ setPlan: setPlanSpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={savingEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-amount-input'), '500');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setPlanSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						period: 'all-time',
					})
				);
			});
		});

		it('uses all-time period for all entity types', async () => {
			const setPlanSpy = jest.fn();
			useStore.setState({ setPlan: setPlanSpy });

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			fireEvent.changeText(getByTestId('entity-detail-amount-input'), '500');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setPlanSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						period: 'all-time',
					})
				);
			});
		});
	});
});
