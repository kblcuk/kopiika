import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Balance Adjustment System Entity', () => {
		test('should include balance adjustment entity in store but filter from account lists', async () => {
			// Create a regular account
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			await db.createEntity(account);

			// Initialize store (this should create the system entity)
			await useStore.getState().initialize();

			const state = useStore.getState();

			// System entity should be in state.entities
			const systemEntity = state.entities.find((e) => e.id === BALANCE_ADJUSTMENT_ENTITY_ID);
			expect(systemEntity).toBeDefined();
			expect(systemEntity?.name).toBe('Balance Adjustments');

			// System entity should exist in database
			const dbSystemEntity = await db.getEntityById(BALANCE_ADJUSTMENT_ENTITY_ID);
			expect(dbSystemEntity).not.toBeNull();

			// Should have both the regular account AND the system entity
			expect(state.entities).toHaveLength(2);

			// But getEntitiesWithBalance should filter out the system entity
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			expect(accountEntities).toHaveLength(1);
			expect(accountEntities[0]!.id).toBe('account-1');
		});

		test('should prevent deletion of system entity', async () => {
			// Initialize to create system entity
			await useStore.getState().initialize();

			// Try to delete system entity
			await useStore.getState().deleteEntity(BALANCE_ADJUSTMENT_ENTITY_ID);

			// System entity should still exist in database
			const dbEntity = await db.getEntityById(BALANCE_ADJUSTMENT_ENTITY_ID);
			expect(dbEntity).not.toBeNull();
		});

		test('should allow transactions with balance adjustment entity to affect account balance', async () => {
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			// Set up store
			await db.createEntity(account);
			await useStore.getState().initialize();

			// Create adjustment transaction: system -> account (+500)
			const adjustment: Transaction = {
				id: 'tx-adjust',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'Balance correction: 0 → 500',
			};

			await useStore.getState().addTransaction(adjustment);

			const state = useStore.getState();

			// Account balance should be +500
			const accountTx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const accountBalance = accountTx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(50000);
		});

		test('should handle multiple adjustments correctly', async () => {
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			await db.createEntity(account);
			await useStore.getState().initialize();

			// First adjustment: +1000
			const adjustment1: Transaction = {
				id: 'tx-adjust-1',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'Balance correction: 0 → 1000',
			};
			await useStore.getState().addTransaction(adjustment1);

			// Second adjustment: -200 (correction downward)
			const adjustment2: Transaction = {
				id: 'tx-adjust-2',
				from_entity_id: 'account-1',
				to_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				amount_minor: 20000,
				currency: 'USD',
				timestamp: Date.now() + 1000,
				note: 'Balance correction: 1000 → 800',
			};
			await useStore.getState().addTransaction(adjustment2);

			const state = useStore.getState();

			// Account balance should be +1000 -200 = 800
			const accountTx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const accountBalance = accountTx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(80000);

			// Should have 2 transactions
			expect(state.transactions).toHaveLength(2);
		});

		test('should handle adjustments for multiple accounts independently', async () => {
			const account1: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const account2: Entity = {
				id: 'account-2',
				type: 'account',
				name: 'Savings',
				currency: 'USD',
				row: 0,
				position: 1,
			};

			await db.createEntity(account1);
			await db.createEntity(account2);
			await useStore.getState().initialize();

			// Adjustment for account 1: +500
			const adjustment1: Transaction = {
				id: 'tx-adjust-1',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'Balance correction for account 1',
			};
			await useStore.getState().addTransaction(adjustment1);

			// Adjustment for account 2: +1000
			const adjustment2: Transaction = {
				id: 'tx-adjust-2',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-2',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: Date.now() + 1000,
				note: 'Balance correction for account 2',
			};
			await useStore.getState().addTransaction(adjustment2);

			const state = useStore.getState();

			// Account 1 balance should be +500
			const account1Tx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const account1Balance = account1Tx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(account1Balance).toBe(50000);

			// Account 2 balance should be +1000
			const account2Tx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-2')
			);
			const account2Balance = account2Tx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-2' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(account2Balance).toBe(100000);

			// Should have 2 transactions
			expect(state.transactions).toHaveLength(2);
		});

		test('should recreate system entity on initialize if missing (e.g. after data reset)', async () => {
			// Simulate data reset: system entity removed from DB
			await useStore.getState().initialize();
			resetDrizzleDb();

			// Re-initialize — should recreate the system entity
			await useStore.getState().initialize();

			const state = useStore.getState();
			const systemEntity = state.entities.find((e) => e.id === BALANCE_ADJUSTMENT_ENTITY_ID);
			expect(systemEntity).toBeDefined();

			// And balance adjustments should work
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			await db.createEntity(account);
			await useStore.getState().initialize();

			const adjustment: Transaction = {
				id: 'tx-adjust-after-reset',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'Balance correction after reset',
			};
			await useStore.getState().addTransaction(adjustment);

			expect(useStore.getState().transactions).toHaveLength(1);
			expect(useStore.getState().transactions[0]!.amount_minor).toBe(50000);
		});

		test('should include adjustment transactions in account balance calculations via getEntitiesWithBalance', async () => {
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			await db.createEntity(account);
			await db.createEntity(income);
			await useStore.getState().initialize();

			// Regular transaction: income -> account (5000)
			const regularTx: Transaction = {
				id: 'tx-regular',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: Date.now(),
			};
			await useStore.getState().addTransaction(regularTx);

			// Adjustment transaction: system -> account (+200)
			const adjustmentTx: Transaction = {
				id: 'tx-adjust',
				from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
				to_entity_id: 'account-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: Date.now() - 1000,
				note: 'Balance correction',
			};
			await useStore.getState().addTransaction(adjustmentTx);

			const state = useStore.getState();

			// Use getEntitiesWithBalance to get account with calculated balance
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);

			// Account balance should include both regular and adjustment transactions
			// +5000 (from income) +200 (adjustment) = 5200
			expect(accountEntities[0]!.actual).toBe(520000);
		});

		test('should return upcoming: 0 when no future transactions exist', () => {
			const category: Entity = {
				id: 'cat-1',
				type: 'category',
				name: 'Groceries',
				currency: 'EUR',
				row: 0,
				position: 0,
			};
			const account: Entity = {
				id: 'acc-1',
				type: 'account',
				name: 'Checking',
				currency: 'EUR',
				row: 0,
				position: 1,
			};
			const tx: Transaction = {
				id: 'tx-past',
				from_entity_id: 'acc-1',
				to_entity_id: 'cat-1',
				amount_minor: 5000,
				currency: 'EUR',
				timestamp: new Date('2026-01-10').getTime(), // past
			};
			useStore.setState({
				entities: [category, account],
				plans: [],
				transactions: [tx],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});
			const state = useStore.getState();
			const cats = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				'2026-01',
				'category'
			);
			expect(cats[0]!.upcoming).toBe(0);
			expect(cats[0]!.actual).toBe(5000);
		});
		test('should handle decimal amounts without floating point precision issues', async () => {
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'EUR',
				row: 0,
				position: 0,
			};
			await db.createEntity(account);
			await useStore.getState().initialize();

			// Create multiple small decimal transactions that can cause floating point issues
			// Classic example: 0.1 + 0.2 = 0.30000000000000004 in JavaScript
			const transactions: Transaction[] = [
				{
					id: 'tx-1',
					from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
					to_entity_id: 'account-1',
					amount_minor: 10,
					currency: 'EUR',
					timestamp: Date.now(),
				},
				{
					id: 'tx-2',
					from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
					to_entity_id: 'account-1',
					amount_minor: 20,
					currency: 'EUR',
					timestamp: Date.now() - 1000,
				},
				{
					id: 'tx-3',
					from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
					to_entity_id: 'account-1',
					amount_minor: 115,
					currency: 'EUR',
					timestamp: Date.now() - 2000,
				},
			];

			for (const tx of transactions) {
				await useStore.getState().addTransaction(tx);
			}

			const state = useStore.getState();
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);

			const account1 = accountEntities.find((e) => e.id === 'account-1');
			expect(account1).toBeDefined();

			// A float sum of 0.1 + 0.2 + 1.15 lands on 1.4500000000000002, which
			// `toBeCloseTo(1.45, 2)` would paper over. The integer minor-unit sum is exact.
			expect(account1!.actual).toBe(145);
		});

		test('decimal sums stay exact across thousands of transactions', async () => {
			// 1000 × 10-cent rows. REAL accumulation would drift to ~99.999...; in
			// integer minor units the SUM lands exactly on 10,000 cents (€100). Drift
			// compounds with N and the sync op-log needs bit-stable replay across
			// devices.
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'EUR',
				row: 0,
				position: 0,
			};
			await db.createEntity(account);
			await useStore.getState().initialize();

			const N = 1000;
			// Anchor every timestamp safely in the past so each row is
			// `is_confirmed: true` (defaultIsConfirmed confirms anything due).
			const baseTs = Date.now() - N - 1000;
			const batch: Transaction[] = [];
			for (let i = 0; i < N; i++) {
				batch.push({
					id: `tx-${i}`,
					from_entity_id: BALANCE_ADJUSTMENT_ENTITY_ID,
					to_entity_id: 'account-1',
					amount_minor: 10, // €0.10
					currency: 'EUR',
					timestamp: baseTs + i,
				});
			}
			await useStore.getState().createTransactionBatch(batch);

			const state = useStore.getState();
			const [account1] = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			expect(account1!.actual).toBe(N * 10);
			expect(Number.isInteger(account1!.actual)).toBe(true);
		});
	});
});
