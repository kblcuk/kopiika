import type { Entity } from '@/src/types';
import { useStore } from '../index';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import {
	setHasRequestedPermission,
	setLastBackgroundNotificationKey,
	setRemindersEnabled,
} from '@/src/utils/app-prefs';

/** Drains the previous test's background hydration, then resets DB, prefs and store. */
export async function resetStoreForTest(): Promise<void> {
	// Drain any phase-2 hydration left running in the background by
	// the PREVIOUS test. Most tests here call `initialize()` without awaiting
	// `whenFullyHydrated()` (they only care about phase-1 state), so
	// `completePhase2` keeps running after the test body returns. Phase 2 now
	// pages the read with real idle/frame yields, so it can still be
	// in flight when the next test's `resetDrizzleDb()` below wipes the
	// database out from under it — its eventual `set({ transactions: ... })`
	// would then land mid-test and corrupt unrelated state. Awaiting it here
	// first (against the PREVIOUS test's still-live DB) lets it finish
	// harmlessly before anything is reset.
	await useStore
		.getState()
		.whenFullyHydrated()
		.catch(() => {});

	// Reset database and store state before each test
	resetDrizzleDb();
	await setRemindersEnabled(false);
	await setHasRequestedPermission(false);
	await setLastBackgroundNotificationKey(null);

	useStore.setState({
		entities: [],
		plans: [],
		transactions: [],
		balanceSeed: [],
		isFullyHydrated: false,
		currentPeriod: '2026-01',
		isLoading: false,
		draggedEntity: null,
		incomeVisible: false,
	});
}

export const makeEntity = (
	id: string,
	type: Entity['type'],
	overrides: Partial<Entity> = {}
): Entity => ({
	id,
	type,
	name: id,
	currency: 'USD',
	row: 0,
	position: 0,
	...overrides,
});
