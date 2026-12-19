import { useMemo } from 'react';
import { View, Pressable } from 'react-native';
import { Text } from './text';
import type { Entity, EntityWithBalance, Transaction } from '@/src/types';
import { formatAmount } from '@/src/utils/format';
import { getIcon } from '@/src/constants/icon-registry';
import { getEntityColors } from '@/src/utils/entity-colors';
import { AllocationPieChart, type AllocationPieSlice } from '@/src/components/allocation-pie-chart';
import { assignSliceColors } from '@/src/utils/chart-slice-colors';
import {
	getReservationsForSaving,
	getReservationsForAccount,
} from '@/src/utils/savings-transactions';

interface SavingReservationsSectionProps {
	entity: EntityWithBalance;
	transactions: Transaction[];
	entities: Entity[];
	accounts: EntityWithBalance[];
	onSelectAccount: (account: EntityWithBalance) => void;
}

/** "Reserved from": the accounts holding funds for a saving. */
export function SavingReservationsSection({
	entity,
	transactions,
	entities,
	accounts,
	onSelectAccount,
}: SavingReservationsSectionProps) {
	// For saving entities: derive per-account reservation amounts from transactions
	const savingReservations = useMemo(() => {
		return getReservationsForSaving(transactions, entities, entity.id)
			.map(({ accountEntityId, amount }) => {
				const account = accounts.find((a) => a.id === accountEntityId);
				return account ? { amount, account } : null;
			})
			.filter(Boolean) as {
			amount: number;
			account: EntityWithBalance;
		}[];
	}, [entity, transactions, entities, accounts]);

	return (
		<View className="mb-6" testID="saving-reservations-section">
			<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
				Reserved from
			</Text>
			{savingReservations.length > 0 ? (
				<View className="rounded-lg bg-paper-100">
					{savingReservations.map(({ amount, account }, index) => {
						const AccountIcon = getIcon(account.icon || 'circle');
						const accountColors = getEntityColors('account', account.color);
						return (
							<Pressable
								key={account.id}
								onPress={() => onSelectAccount(account)}
								className={`flex-row items-center px-4 py-3 ${
									index > 0 ? 'border-t border-paper-300' : ''
								}`}
								testID={`saving-reservation-row-${account.id}`}
							>
								<View
									className="mr-3 h-8 w-8 items-center justify-center rounded-full"
									style={{
										backgroundColor: accountColors.bgColor,
									}}
								>
									<AccountIcon size={16} color={accountColors.iconColor} />
								</View>
								<Text className="flex-1 font-sans text-base text-ink">
									{account.name}
								</Text>
								<Text
									className="font-sans-semibold text-base text-ink"
									style={{ fontVariant: ['tabular-nums'] }}
								>
									{formatAmount(amount, entity.currency)}
								</Text>
							</Pressable>
						);
					})}
				</View>
			) : (
				<Text className="text-ink-faint font-sans text-sm">
					Drag an account onto this saving to reserve funds
				</Text>
			)}
		</View>
	);
}

interface AccountReservationsSectionProps {
	entity: EntityWithBalance;
	transactions: Transaction[];
	entities: Entity[];
	savings: EntityWithBalance[];
	onSelectSaving: (saving: EntityWithBalance) => void;
}

/** "Reserved for": the savings an account holds funds for, as a pie chart and rows. */
export function AccountReservationsSection({
	entity,
	transactions,
	entities,
	savings,
	onSelectSaving,
}: AccountReservationsSectionProps) {
	// For account entities: derive per-saving reservation amounts from transactions
	const accountReservations = useMemo(() => {
		return getReservationsForAccount(transactions, entities, entity.id)
			.map(({ savingEntityId, amount }) => {
				const saving = savings.find((s) => s.id === savingEntityId);
				return saving ? { amount, saving } : null;
			})
			.filter(Boolean) as {
			amount: number;
			saving: EntityWithBalance;
		}[];
	}, [entity, transactions, entities, savings]);

	const accountReservationChartSlices = useMemo<AllocationPieSlice[]>(() => {
		const slices = accountReservations.map(({ amount, saving }) => ({
			id: saving.id,
			label: saving.name,
			value: amount,
		}));
		const sliceColors = assignSliceColors(slices);
		return slices.map((slice, index) => ({ ...slice, color: sliceColors[index]! }));
	}, [accountReservations]);

	return (
		<View className="mt-4" testID="account-reservations-section">
			<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
				Reserved for
			</Text>
			{accountReservations.length > 0 ? (
				<>
					<AllocationPieChart
						slices={accountReservationChartSlices}
						currency={entity.currency}
						totalLabel="Reserved"
						onSlicePress={(slice) => {
							const reservation = accountReservations.find(
								(r) => r.saving.id === slice.id
							);
							if (reservation) {
								onSelectSaving(reservation.saving);
							}
						}}
						containerClassName="pb-4"
						testID="account-reservations-pie-chart"
					/>
					<View className="rounded-lg bg-paper-100">
						{accountReservations.map(({ amount, saving }, index) => {
							const SavingIcon = getIcon(saving.icon || 'circle');
							const savingColors = getEntityColors('saving', saving.color);
							return (
								<Pressable
									key={saving.id}
									onPress={() => onSelectSaving(saving)}
									className={`flex-row items-center px-4 py-3 ${
										index > 0 ? 'border-t border-paper-300' : ''
									}`}
									testID={`account-reservation-row-${saving.id}`}
								>
									<View
										className="mr-3 h-8 w-8 items-center justify-center rounded-full"
										style={{
											backgroundColor: savingColors.bgColor,
										}}
									>
										<SavingIcon size={16} color={savingColors.iconColor} />
									</View>
									<Text className="flex-1 font-sans text-base text-ink">
										{saving.name}
									</Text>
									<Text
										className="font-sans-semibold text-base text-ink"
										style={{
											fontVariant: ['tabular-nums'],
										}}
									>
										{formatAmount(amount, entity.currency)}
									</Text>
								</Pressable>
							);
						})}
					</View>
				</>
			) : (
				<Text className="text-ink-faint font-sans text-sm">
					Drag a savings goal onto this account to reserve funds
				</Text>
			)}
		</View>
	);
}
