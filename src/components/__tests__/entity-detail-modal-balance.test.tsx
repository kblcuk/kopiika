import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { EntityDetailModal } from '../entity-detail-modal';
import { setupStoreForTest } from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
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

	describe('Balance Adjustment (Account Entities)', () => {
		const mockAccountEntity: EntityWithBalance = {
			id: 'account-1',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			icon: 'wallet',
			row: 0,
			position: 0,
			// KII-120: minor units. $1,000.00 balance.
			actual: 100000,
			planned: 0,
			remaining: -100000,
			upcoming: 0,
		};

		it('shows editable actual amount field for account entities', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Should have an input for actual amount
			const actualInput = getByTestId('entity-detail-actual-input');
			expect(actualInput).toBeTruthy();
			expect(actualInput.props.value).toBe('1000');
		});

		it('does not show editable actual amount for non-account entities', () => {
			const { queryByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			// Should NOT have an input for actual amount
			const actualInput = queryByTestId('entity-detail-actual-input');
			expect(actualInput).toBeNull();
		});

		it('does not show planned amount input for accounts', () => {
			const { queryByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('entity-detail-amount-input')).toBeNull();
		});

		it('shows total including savings when reserved > 0', () => {
			const entityWithReservation = {
				...mockAccountEntity,
				actual: 100000, // $1,000
				reserved: 30000, // $300
			};
			const { getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={entityWithReservation}
					onClose={mockOnClose}
				/>
			);

			expect(getByText('Total (incl. savings)')).toBeTruthy();
			// 130000 minor → "1,300.00"
			expect(getByText(formatAmount(130000, 'USD'))).toBeTruthy();
		});

		it('creates positive adjustment transaction when increasing balance', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance from 1000 to 1500
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '1500');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						to_entity_id: 'account-1',
						amount_minor: 50000, // 1500 - 1000
						currency: 'USD',
						note: expect.stringContaining('Balance correction'),
					})
				);
			});
		});

		it('creates negative adjustment transaction when decreasing balance', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance from 1000 to 800
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '800');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: 'account-1',
						to_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						amount_minor: 20000, // 1000 - 800
						currency: 'USD',
						note: expect.stringContaining('Balance correction'),
					})
				);
			});
		});

		it('does not create adjustment transaction when balance unchanged', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Don't change balance (or change to same value)
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '1000');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				// Should not create adjustment transaction
				expect(addTransactionSpy).not.toHaveBeenCalled();
				// But should still update entity
				expect(updateEntitySpy).toHaveBeenCalled();
			});

			expect(setPlanSpy).not.toHaveBeenCalled();
		});

		it('does not create adjustment transaction if actual amount was not edited', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Only change name, don't touch actual amount
			fireEvent.changeText(getByTestId('entity-detail-name-input'), 'Savings Account');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				// Should not create adjustment transaction
				expect(addTransactionSpy).not.toHaveBeenCalled();
				// But should still update entity
				expect(updateEntitySpy).toHaveBeenCalled();
			});
		});

		it('includes correct note in adjustment transaction', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '1250');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				const call = addTransactionSpy.mock.calls[0][0];
				expect(call.note).toContain('Balance correction');
				expect(call.note).toContain('1,000'); // formatAmount adds commas
				expect(call.note).toContain('1,250');
			});
		});

		it('handles zero as target balance', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance to 0
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '0');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: 'account-1',
						to_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						amount_minor: 100000,
					})
				);
				// Check note separately to avoid exact format matching
				const call = addTransactionSpy.mock.calls[0][0];
				expect(call.note).toContain('Balance correction');
			});
		});

		it('handles decimal balance with dot separator', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance to 1001.15 (increase by 1.15)
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '1001.15');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						amount_minor: 115,
					})
				);
			});
		});

		it('handles decimal balance with comma separator (European format)', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			const setPlanSpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
				setPlan: setPlanSpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			// Change balance to 1001,15 (European format, increase by 1.15)
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '1001,15');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						amount_minor: 115,
					})
				);
			});
		});

		it('displays minor-unit amounts cleanly (KII-120: float drift impossible)', () => {
			// Pre-KII-120 this test guarded against `actual: 1000.1500000000091`
			// (IEEE 754 drift) bleeding into the input as "1000.1500000000091".
			// Post-migration, `actual` is an integer minor-unit count so the
			// drift source is gone by construction — but the formatter still
			// has to produce a clean major-unit string for input editing.
			const entity = {
				...mockAccountEntity,
				actual: 100015, // $1,000.15 in minor units
			};

			const { getByTestId } = render(
				<EntityDetailModal visible={true} entity={entity} onClose={mockOnClose} />
			);

			const actualInput = getByTestId('entity-detail-actual-input');
			expect(actualInput.props.value).toBe('1000.15');
		});

		it('replaces a default zero when typing a new balance', () => {
			const zeroBalanceAccount = {
				...mockAccountEntity,
				actual: 0,
			};

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={zeroBalanceAccount}
					onClose={mockOnClose}
				/>
			);

			const actualInput = getByTestId('entity-detail-actual-input');
			expect(actualInput.props.value).toBe('0');

			fireEvent.changeText(actualInput, '05');

			expect(getByTestId('entity-detail-actual-input').props.value).toBe('5');
		});

		it('creates adjustment from zero starting balance', async () => {
			const addTransactionSpy = jest.fn();
			const updateEntitySpy = jest.fn();

			useStore.setState({
				addTransaction: addTransactionSpy,
				updateEntity: updateEntitySpy,
			});

			const zeroBalanceAccount: EntityWithBalance = {
				...mockAccountEntity,
				actual: 0,
				remaining: 0,
			};

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={zeroBalanceAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '500');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						to_entity_id: 'account-1',
						amount_minor: 50000,
						note: expect.stringContaining('Balance correction'),
					})
				);
			});
		});

		it('creates adjustment when updateEntity triggers a store re-render', async () => {
			// Use updateEntity that actually triggers re-render via Zustand set()
			// to verify the async closure isn't broken by the re-render cycle.
			const addTransactionSpy = jest.fn();
			const balanceAdjEntity = {
				id: BALANCE_ADJUSTMENT_ENTITY_ID,
				type: 'account' as const,
				name: 'Balance Adjustments',
				currency: 'USD',
				icon: 'refresh-cw',
				row: 0,
				position: -1,
			};
			const accountEntity = {
				id: 'account-1',
				type: 'account' as const,
				name: 'Checking',
				currency: 'USD',
				icon: 'wallet',
				row: 0,
				position: 0,
			};

			setupStoreForTest({
				entities: [balanceAdjEntity, accountEntity],
				currentPeriod: '2026-01',
			});

			useStore.setState({
				updateEntity: async (entity) => {
					useStore.setState((state) => ({
						entities: state.entities.map((e) => (e.id === entity.id ? entity : e)),
					}));
				},
				addTransaction: addTransactionSpy,
			});

			const zeroBalanceAccount: EntityWithBalance = {
				...accountEntity,
				actual: 0,
				planned: 0,
				remaining: 0,
				upcoming: 0,
			};

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={zeroBalanceAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '500');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						to_entity_id: 'account-1',
						amount_minor: 50000,
					})
				);
			});
		});

		it('creates adjustment when updateEntity + setDefaultAccount both re-render', async () => {
			// Simulate full save path: updateEntity re-renders, then
			// setDefaultAccount re-renders again, then addTransaction runs.
			const addTransactionSpy = jest.fn();
			const balanceAdjEntity = {
				id: BALANCE_ADJUSTMENT_ENTITY_ID,
				type: 'account' as const,
				name: 'Balance Adjustments',
				currency: 'USD',
				icon: 'refresh-cw',
				row: 0,
				position: -1,
			};
			const accountEntity = {
				id: 'account-1',
				type: 'account' as const,
				name: 'Checking',
				currency: 'USD',
				icon: 'wallet',
				row: 0,
				position: 0,
			};

			setupStoreForTest({
				entities: [balanceAdjEntity, accountEntity],
				currentPeriod: '2026-01',
			});

			useStore.setState({
				updateEntity: async (entity) => {
					useStore.setState((state) => ({
						entities: state.entities.map((e) => (e.id === entity.id ? entity : e)),
					}));
				},
				setDefaultAccount: async (accountId) => {
					useStore.setState((state) => ({
						entities: state.entities.map((e) =>
							e.type === 'account' ? { ...e, is_default: e.id === accountId } : e
						),
					}));
				},
				addTransaction: addTransactionSpy,
			});

			const zeroBalanceAccount: EntityWithBalance = {
				...accountEntity,
				actual: 0,
				planned: 0,
				remaining: 0,
				upcoming: 0,
			};

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={zeroBalanceAccount}
					onClose={mockOnClose}
				/>
			);

			// Change balance AND toggle default account (to trigger both re-renders)
			fireEvent.changeText(getByTestId('entity-detail-actual-input'), '500');
			fireEvent(getByTestId('entity-detail-is-default-switch'), 'valueChange', true);
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addTransactionSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
						to_entity_id: 'account-1',
						amount_minor: 50000,
					})
				);
			});
		});
	});
});
