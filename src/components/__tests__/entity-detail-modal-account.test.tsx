import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import { EntityDetailModal } from '../entity-detail-modal';
import {
	setupStoreForTest,
	createMockEntity,
	createMockTransaction,
} from '@/src/test-utils-component';
import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';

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

	describe('Default Account Toggle', () => {
		const mockAccountEntity: EntityWithBalance = {
			id: 'account-1',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			icon: 'wallet',
			row: 0,
			position: 0,
			actual: 1000,
			planned: 0,
			remaining: -1000,
			upcoming: 0,
		};

		it('shows default account toggle for account entities', () => {
			const { getByTestId, getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('entity-detail-is-default-switch')).toBeTruthy();
			expect(getByText('Default account')).toBeTruthy();
			expect(getByText('Pre-selected when adding transactions')).toBeTruthy();
		});

		it('does not show default account toggle for non-account entities', () => {
			const { queryByTestId } = render(
				<EntityDetailModal visible={true} entity={mockEntity} onClose={mockOnClose} />
			);

			expect(queryByTestId('entity-detail-is-default-switch')).toBeNull();
		});

		it('initializes toggle to off when entity is not default', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			const toggle = getByTestId('entity-detail-is-default-switch');
			expect(toggle.props.value).toBe(false);
		});

		it('initializes toggle to on when entity is default', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, is_default: true }}
					onClose={mockOnClose}
				/>
			);

			const toggle = getByTestId('entity-detail-is-default-switch');
			expect(toggle.props.value).toBe(true);
		});

		it('calls setDefaultAccount when toggling on', async () => {
			const setDefaultAccountSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			useStore.setState({
				setDefaultAccount: setDefaultAccountSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent(getByTestId('entity-detail-is-default-switch'), 'valueChange', true);
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setDefaultAccountSpy).toHaveBeenCalledWith('account-1');
			});
		});

		it('calls setDefaultAccount(null) when toggling off', async () => {
			const setDefaultAccountSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			useStore.setState({
				setDefaultAccount: setDefaultAccountSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, is_default: true }}
					onClose={mockOnClose}
				/>
			);

			fireEvent(getByTestId('entity-detail-is-default-switch'), 'valueChange', false);
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(setDefaultAccountSpy).toHaveBeenCalledWith(null);
			});
		});

		it('does not call setDefaultAccount when toggle unchanged', async () => {
			const setDefaultAccountSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			useStore.setState({
				setDefaultAccount: setDefaultAccountSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalled();
			});
			expect(setDefaultAccountSpy).not.toHaveBeenCalled();
		});
	});

	describe('Account Reservations (Reserved For)', () => {
		const mockAccountEntity: EntityWithBalance = {
			id: 'account-1',
			type: 'account',
			name: 'Main Card',
			currency: 'EUR',
			icon: 'wallet',
			row: 0,
			position: 0,
			actual: 1000,
			planned: 0,
			remaining: -1000,
			upcoming: 0,
			reserved: 250,
		};

		it('shows "Reserved for" section with per-saving breakdown', () => {
			const savingEntity = createMockEntity({
				id: 'saving-1',
				type: 'saving',
				name: 'Emergency Fund',
				icon: 'shield',
			});
			const savingEntity2 = createMockEntity({
				id: 'saving-2',
				type: 'saving',
				name: 'Vacation',
				icon: 'palmtree',
			});

			setupStoreForTest({
				entities: [
					createMockEntity({ id: 'account-1', type: 'account', name: 'Main Card' }),
					savingEntity,
					savingEntity2,
				],
				transactions: [
					createMockTransaction({
						id: 'tx-1',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-1',
						amount_minor: 10000,
					}),
					createMockTransaction({
						id: 'tx-2',
						from_entity_id: 'account-1',
						to_entity_id: 'saving-2',
						amount_minor: 15000,
					}),
				],
			});

			const { getAllByText, getByTestId, getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={mockAccountEntity}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('account-reservations-section')).toBeTruthy();
			expect(getByText('Reserved for')).toBeTruthy();
			expect(getByTestId('account-reservations-pie-chart')).toBeTruthy();
			expect(getByTestId('account-reservation-row-saving-1')).toBeTruthy();
			expect(getByTestId('account-reservation-row-saving-2')).toBeTruthy();
			expect(getAllByText('Emergency Fund').length).toBeGreaterThan(0);
			expect(getAllByText('Vacation').length).toBeGreaterThan(0);
		});

		it('shows empty state when no reservations exist', () => {
			setupStoreForTest({
				entities: [
					createMockEntity({ id: 'account-1', type: 'account', name: 'Main Card' }),
				],
				transactions: [],
			});

			const { getByText } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, reserved: 0 }}
					onClose={mockOnClose}
				/>
			);

			expect(
				getByText('Drag a savings goal onto this account to reserve funds')
			).toBeTruthy();
		});

		it('does not show "Reserved for" section for non-account entities', () => {
			const { queryByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, type: 'category', id: 'cat-1' }}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('account-reservations-section')).toBeNull();
		});
	});

	describe('Investment Account', () => {
		const mockInvestmentAccount: EntityWithBalance = {
			id: 'inv-account',
			type: 'account',
			name: 'Brokerage',
			currency: 'USD',
			icon: 'trending-up',
			row: 0,
			position: 0,
			actual: 5000,
			planned: 0,
			remaining: -5000,
			upcoming: 0,
			is_investment: true,
			latestMarketValue: 7500,
		};

		const mockAccountEntity: EntityWithBalance = {
			id: 'account-1',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			icon: 'wallet',
			row: 0,
			position: 0,
			actual: 1000,
			planned: 0,
			remaining: -1000,
			upcoming: 0,
		};

		it('shows investment toggle for account entities', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('entity-detail-investment-switch')).toBeTruthy();
		});

		it('initializes investment toggle to on for investment accounts', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			const toggle = getByTestId('entity-detail-investment-switch');
			expect(toggle.props.value).toBe(true);
		});

		it('shows market value input when investment mode is enabled', () => {
			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			expect(getByTestId('entity-detail-market-value-input')).toBeTruthy();
		});

		it('hides market value input when investment mode is disabled', () => {
			const { queryByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, is_investment: false }}
					onClose={mockOnClose}
				/>
			);

			expect(queryByTestId('entity-detail-market-value-input')).toBeNull();
		});

		it('saves is_investment when toggling investment mode', async () => {
			const updateEntitySpy = jest.fn();
			useStore.setState({ updateEntity: updateEntitySpy });

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={{ ...mockAccountEntity, is_investment: false }}
					onClose={mockOnClose}
				/>
			);

			fireEvent(getByTestId('entity-detail-investment-switch'), 'valueChange', true);
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalledWith(
					expect.objectContaining({
						id: 'account-1',
						is_investment: true,
					})
				);
			});
		});

		it('does not delete snapshots immediately when disabling investment mode', async () => {
			const updateEntityWithOptionsSpy = jest.fn();
			useStore.setState({
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				updateEntityWithOptions: updateEntityWithOptionsSpy,
			});

			(Alert.alert as jest.Mock).mockImplementation((title, _message, buttons) => {
				if (title === 'Turn Off Investment Account?') {
					const confirmButton = buttons?.find((b: AlertButton) => b.text === 'Confirm');
					confirmButton?.onPress?.();
				}
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent(getByTestId('entity-detail-investment-switch'), 'valueChange', false);

			expect(updateEntityWithOptionsSpy).not.toHaveBeenCalled();

			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntityWithOptionsSpy).toHaveBeenCalledWith(
					expect.objectContaining({ id: 'inv-account', is_investment: false }),
					{ deleteMarketValueSnapshots: true }
				);
			});
		});

		it('does not delete snapshots if user disables investment mode then cancels modal', () => {
			const updateEntityWithOptionsSpy = jest.fn();
			useStore.setState({
				marketValueSnapshots: [
					{
						id: 'snap-1',
						entity_id: 'inv-account',
						amount_minor: 750000,
						currency: 'USD',
						date: new Date('2026-01-15').getTime(),
					},
				],
				updateEntityWithOptions: updateEntityWithOptionsSpy,
			});

			(Alert.alert as jest.Mock).mockImplementation((title, _message, buttons) => {
				if (title === 'Turn Off Investment Account?') {
					const confirmButton = buttons?.find((b: AlertButton) => b.text === 'Confirm');
					confirmButton?.onPress?.();
				}
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent(getByTestId('entity-detail-investment-switch'), 'valueChange', false);
			fireEvent.press(getByTestId('entity-detail-cancel-button'));

			expect(updateEntityWithOptionsSpy).not.toHaveBeenCalled();
		});

		it('creates market value snapshot when saving with market value input', async () => {
			const addMarketValueSnapshotSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			useStore.setState({
				addMarketValueSnapshot: addMarketValueSnapshotSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent.changeText(getByTestId('entity-detail-market-value-input'), '8000');
			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(addMarketValueSnapshotSpy).toHaveBeenCalledWith(
					expect.objectContaining({
						entity_id: 'inv-account',
						amount_minor: 800000,
						currency: 'USD',
					})
				);
			});
		});

		it('does not create snapshot when market value input is empty', async () => {
			const addMarketValueSnapshotSpy = jest.fn();
			const updateEntitySpy = jest.fn();
			useStore.setState({
				addMarketValueSnapshot: addMarketValueSnapshotSpy,
				updateEntity: updateEntitySpy,
			});

			const { getByTestId } = render(
				<EntityDetailModal
					visible={true}
					entity={mockInvestmentAccount}
					onClose={mockOnClose}
				/>
			);

			fireEvent.press(getByTestId('entity-detail-save-button'));

			await waitFor(() => {
				expect(updateEntitySpy).toHaveBeenCalled();
			});
			expect(addMarketValueSnapshotSpy).not.toHaveBeenCalled();
		});
	});
});
