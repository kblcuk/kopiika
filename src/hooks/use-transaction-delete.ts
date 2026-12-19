import { useCallback } from 'react';
import { Alert } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';
import type { Transaction } from '@/src/types';
import type { useStore } from '@/src/store';
import {
	showSeriesDeleteConfirm,
	showSeriesScopeAlert,
	type SeriesScope,
} from '@/src/components/series-action-sheet';

type DeleteBindings = Pick<
	ReturnType<typeof useStore.getState>,
	| 'deleteTransaction'
	| 'deleteTransactionWithScope'
	| 'materializeOccurrence'
	| 'excludeOccurrence'
>;

/**
 * The transaction form's Delete button: asks for confirmation (and for a scope
 * on a series occurrence the form was not opened with one for), closes the form
 * at once and deletes in the background, alerting if that fails.
 */
export function useTransactionDelete(
	existingTransaction: Transaction | undefined,
	seriesScope: SeriesScope | undefined,
	onClose: () => void,
	{
		deleteTransaction,
		deleteTransactionWithScope,
		materializeOccurrence,
		excludeOccurrence,
	}: DeleteBindings
): () => void {
	return useCallback(() => {
		if (!existingTransaction) return;
		// Close immediately so the user sees the row disappear; surface any
		// background failure via Alert. Caller does `onClose()` synchronously,
		// then `void runDelete(...)` to dispatch the async deletion.
		const runDelete = async (deleter: () => Promise<unknown>) => {
			try {
				await deleter();
			} catch (error) {
				console.error('Failed to delete transaction:', error);
				Alert.alert(
					'Delete failed',
					'Could not delete this transaction. Please try again.'
				);
			}
		};
		if (existingTransaction.series_id) {
			const deleteWithScope = (scope: SeriesScope) => {
				void KeyboardController.dismiss();
				onClose();
				void runDelete(async () => {
					// Single-scope delete of a virtual occurrence is just an exclusion —
					// no row exists, so skip the materialize-then-delete round-trip.
					if (existingTransaction.isVirtual && scope === 'single') {
						return excludeOccurrence(existingTransaction);
					}
					// Future-scope still needs a real row for the id-based scoped delete.
					if (existingTransaction.isVirtual)
						await materializeOccurrence(existingTransaction);
					return deleteTransactionWithScope(existingTransaction.id, scope);
				});
			};
			if (seriesScope) {
				// Scope was already chosen when this occurrence was opened for
				// editing — confirm, but don't ask the same question twice.
				showSeriesDeleteConfirm(seriesScope, () => deleteWithScope(seriesScope));
			} else {
				// No scope picked up front (e.g. the refund picker opens the modal
				// directly), so this delete is the first chance to ask.
				showSeriesScopeAlert('delete', deleteWithScope);
			}
		} else {
			Alert.alert('Delete Transaction', 'Are you sure you want to delete this transaction?', [
				{ text: 'Cancel', style: 'cancel' },
				{
					text: 'Delete',
					style: 'destructive',
					onPress: () => {
						void KeyboardController.dismiss();
						onClose();
						void runDelete(() => deleteTransaction(existingTransaction.id));
					},
				},
			]);
		}
	}, [
		existingTransaction,
		seriesScope,
		deleteTransaction,
		deleteTransactionWithScope,
		materializeOccurrence,
		excludeOccurrence,
		onClose,
	]);
}
