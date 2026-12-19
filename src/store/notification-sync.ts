import { isDue } from '@/src/utils/due';
import type { Transaction } from '@/src/types';
import { cancelNotification, updateBadgeCount } from '@/src/services/notifications';
import { syncScheduledReminders } from '@/src/services/reminders';
import { getRemindersEnabled } from '@/src/utils/app-prefs';
import type { AppState } from './types';

/**
 * Rebuild the pending reminder set from current state. Called after
 * every action that can change which occurrences are unconfirmed and not yet
 * due; the sweep itself is fingerprint-guarded, so a call that changes nothing
 * costs one pure computation and touches neither the OS nor the DB.
 *
 * Reminders alone are only correct for actions that leave `transactions`
 * unchanged (an entity rename, a virtual-occurrence exclusion). Anything that
 * adds, removes or re-dates a row wants `syncNotificationSurfaces`.
 */
export async function syncReminders(get: () => AppState): Promise<void> {
	try {
		const state = get();
		await syncScheduledReminders(state.recurrenceTemplates, state.transactions, state.entities);
	} catch (e) {
		console.warn('Failed to sync reminders', e);
	}
}

async function syncBadgeCount(get: () => AppState): Promise<void> {
	try {
		const enabled = await getRemindersEnabled();
		if (!enabled) return;
		const count = getUnconfirmedCount(get().transactions);
		await updateBadgeCount(count);
	} catch (e) {
		console.warn('Failed to sync badge count', e);
	}
}

/**
 * The two notification surfaces that must agree after anything that changes
 * which occurrences are unconfirmed-and-due: the OS app-icon badge and the
 * pending reminder set. They are refreshed together because they read
 * the same state — a caller that remembers one and forgets the other leaves the
 * badge stale until the next confirm, cold start, or hourly background task,
 * which is exactly how the midnight backfill lost its badge update.
 */
export async function syncNotificationSurfaces(get: () => AppState): Promise<void> {
	await syncBadgeCount(get);
	await syncReminders(get);
}

/** Cancel the scheduled reminders of `txs`, logging rather than throwing per row. */
export async function cancelNotifications(txs: Transaction[]): Promise<void> {
	for (const tx of txs) {
		if (!tx.notification_id) continue;
		try {
			await cancelNotification(tx.notification_id);
		} catch (e) {
			console.warn('Failed to cancel notification', e);
		}
	}
}

export function getUnconfirmedCount(transactions: Transaction[]): number {
	const now = Date.now();
	return transactions.filter((t) => t.is_confirmed === false && isDue(t.timestamp, now)).length;
}
