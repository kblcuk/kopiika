import { useStore } from '@/src/store';
import { buildBalanceSeed } from '@/src/store/hydration-seed';
import { getPeriodRange } from '@/src/types';
import type { BalanceSeedGroup, Entity, Plan, Transaction, MarketValueSnapshot } from '@/src/types';

/**
 * Setup store state for component tests
 */
export function setupStoreForTest({
	entities = [],
	plans = [],
	transactions = [],
	marketValueSnapshots = [],
	currentPeriod = '2026-01',
}: {
	entities?: Entity[];
	plans?: Plan[];
	transactions?: Transaction[];
	marketValueSnapshots?: MarketValueSnapshot[];
	currentPeriod?: string;
} = {}) {
	useStore.setState({
		entities,
		plans,
		transactions,
		balanceSeed: [],
		marketValueSnapshots,
		currentPeriod,
		isLoading: false,
		draggedEntity: null,
		incomeVisible: false,
		// Explicit so a test that flips the pref can't leak it into the next one
		// (`setState` merges).
		bubbleGestureMode: 'tap-adds',
	});
}

/**
 * Puts the store in the phase-1 state: `groups` stand in for the confirmed
 * history before the store's current period, which phase 2 has not loaded.
 */
export function setPhase1Seed(
	groups: (Omit<BalanceSeedGroup, 'currency'> & { currency?: string })[]
) {
	const periodStart = getPeriodRange(useStore.getState().currentPeriod).start;
	useStore.setState({
		balanceSeed: buildBalanceSeed(
			groups.map((g) => ({ currency: 'USD', ...g })),
			periodStart
		),
		isFullyHydrated: false,
	});
}

/**
 * Factory function to create mock entities
 */
export function createMockEntity(
	overrides: Partial<Entity> & { id: string; type: Entity['type'] }
): Entity {
	return {
		name: `Test ${overrides.type}`,
		currency: 'USD',
		row: 0,
		position: 0,
		...overrides,
	};
}

/**
 * Factory function to create mock transactions
 */
export function createMockTransaction(
	overrides: Partial<Transaction> & { id: string; from_entity_id: string; to_entity_id: string }
): Transaction {
	return {
		// Integer minor units (USD cents). $1.00 default.
		amount_minor: 100,
		currency: 'USD',
		timestamp: Date.now(),
		...overrides,
	};
}
