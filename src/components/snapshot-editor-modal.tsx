import { useState } from 'react';
import { Alert, Modal, Pressable, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/src/components/text';
import { useStore } from '@/src/store';
import type { MarketValueSnapshot } from '@/src/types';
import { colors } from '@/src/theme/colors';
import { formatAmountForInput, getCurrencySymbol, parseAmountToMinor } from '@/src/utils/format';
import { toCivilDate } from '@/src/utils/recurrence';
import {
	sharedNumericTextInputProps,
	sharedTextInputProps,
	styles,
	textInputClassNames,
} from '@/src/styles/text-input';

// Local midnight of a real `YYYY-MM-DD` day; null for anything else, including
// a day that `new Date` would roll over (2026-02-30).
function parseSnapshotDateInput(input: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
	if (!match) return null;

	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const date = new Date(year, month - 1, day);
	if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
		return null;
	}
	return date.getTime();
}

interface SnapshotEditorModalProps {
	snapshot: MarketValueSnapshot;
	entityName: string | undefined;
	onClose: () => void;
}

export function SnapshotEditorModal({ snapshot, entityName, onClose }: SnapshotEditorModalProps) {
	const updateMarketValueSnapshot = useStore((state) => state.updateMarketValueSnapshot);
	const deleteMarketValueSnapshot = useStore((state) => state.deleteMarketValueSnapshot);
	const [amountInput, setAmountInput] = useState(() =>
		formatAmountForInput(snapshot.amount_minor, snapshot.currency)
	);
	const [dateInput, setDateInput] = useState(() => toCivilDate(snapshot.date));

	const amountMinor = parseAmountToMinor(amountInput, snapshot.currency);
	const date = parseSnapshotDateInput(dateInput);
	// Recomputed on each render rather than captured on open, so an editor left
	// open past midnight accepts the new day on the next edit.
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	const isAmountValid = !Number.isNaN(amountMinor) && amountMinor >= 0;
	const isDateValid = date !== null && date <= today.getTime();

	const canSave = isAmountValid && isDateValid;

	const handleSave = async () => {
		if (!canSave) return;
		try {
			await updateMarketValueSnapshot(snapshot.id, { amount_minor: amountMinor, date });
			onClose();
		} catch (error) {
			console.error('Failed to update market value snapshot:', error);
			Alert.alert('Save failed', 'Could not update the snapshot. Please try again.');
		}
	};

	const deleteSnapshot = async () => {
		try {
			await deleteMarketValueSnapshot(snapshot.id);
			onClose();
		} catch (error) {
			console.error('Failed to delete market value snapshot:', error);
			Alert.alert('Delete failed', 'Could not delete the snapshot. Please try again.');
		}
	};

	const handleDelete = () =>
		Alert.alert('Delete Snapshot', 'Delete this market value snapshot?', [
			{ text: 'Cancel', style: 'cancel' },
			{ text: 'Delete', style: 'destructive', onPress: () => void deleteSnapshot() },
		]);

	return (
		<Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
			<SafeAreaView className="flex-1 bg-paper-50" edges={['top']}>
				<View className="flex-row items-center justify-between border-b border-paper-300 px-5 py-4">
					<Pressable onPress={onClose} hitSlop={20}>
						<Text className="font-sans text-base text-ink-muted">Cancel</Text>
					</Pressable>
					<View className="items-center">
						<Text className="font-sans-semibold text-base text-ink">Edit Snapshot</Text>
						{entityName && (
							<Text className="font-sans text-xs text-ink-muted">{entityName}</Text>
						)}
					</View>
					<Pressable onPress={() => void handleSave()} hitSlop={20} disabled={!canSave}>
						<Text
							className={`font-sans-semibold text-base ${
								canSave ? 'text-accent' : 'text-ink-muted'
							}`}
						>
							Save
						</Text>
					</Pressable>
				</View>

				<View className="px-5 pt-6">
					<View className="mb-6">
						<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
							Market Value
						</Text>
						<View className={textInputClassNames.inlineContainer}>
							<TextInput
								{...sharedNumericTextInputProps}
								keyboardType="number-pad"
								value={amountInput}
								onChangeText={setAmountInput}
								placeholder="0"
								className={textInputClassNames.primaryAmountInput}
								style={styles.input}
								placeholderTextColor={colors.ink.placeholder}
								testID="snapshot-edit-amount-input"
							/>
							<Text className={textInputClassNames.suffixLarge}>
								{getCurrencySymbol(snapshot.currency)}
							</Text>
						</View>
						{amountInput.length > 0 && !isAmountValid && (
							<Text className="mt-1 font-sans text-xs text-negative">
								Enter a valid non-negative market value.
							</Text>
						)}
					</View>

					<View className="mb-6">
						<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
							Snapshot Date
						</Text>
						<View className={textInputClassNames.container}>
							<TextInput
								{...sharedTextInputProps}
								value={dateInput}
								onChangeText={setDateInput}
								placeholder="YYYY-MM-DD"
								className={textInputClassNames.input}
								style={styles.input}
								placeholderTextColor={colors.ink.placeholder}
								autoCapitalize="none"
								autoCorrect={false}
								testID="snapshot-edit-date-input"
							/>
						</View>
						<Text className="mt-1 font-sans text-xs text-ink-muted">
							Use the `YYYY-MM-DD` format. Future dates aren&apos;t allowed.
						</Text>
						{dateInput.length > 0 && !isDateValid && (
							<Text className="mt-1 font-sans text-xs text-negative">
								Enter a valid current or past date.
							</Text>
						)}
					</View>

					<Pressable
						onPress={handleDelete}
						className="items-center rounded-lg border border-negative/30 bg-negative/10 py-3"
						testID="snapshot-edit-delete-button"
					>
						<Text className="font-sans-semibold text-base text-negative">
							Delete Snapshot
						</Text>
					</Pressable>
				</View>
			</SafeAreaView>
		</Modal>
	);
}
