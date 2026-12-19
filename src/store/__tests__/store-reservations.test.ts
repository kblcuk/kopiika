import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { getPeriodRange } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('reserveToSaving action', () => {
		const account: Entity = {
			id: 'account-1',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		const saving1: Entity = {
			id: 'saving-1',
			type: 'saving',
			name: 'Vacation',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		const saving2: Entity = {
			id: 'saving-2',
			type: 'saving',
			name: 'Emergency',
			currency: 'USD',
			row: 0,
			position: 1,
		};

		async function setupSavingEntities() {
			useStore.setState({
				entities: [account, saving1, saving2],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});
			for (const entity of [account, saving1, saving2]) {
				await db.createEntity(entity);
			}
		}

		test('creates account -> saving transaction when desiredTotal > current net', async () => {
			await setupSavingEntities();

			await useStore.getState().reserveToSaving('account-1', 'saving-1', 50000);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(1);
			expect(state.transactions[0]!.from_entity_id).toBe('account-1');
			expect(state.transactions[0]!.to_entity_id).toBe('saving-1');
			expect(state.transactions[0]!.amount_minor).toBe(50000);
		});

		test('creates saving -> account transaction when desiredTotal < current net', async () => {
			await setupSavingEntities();

			// First reserve 50000
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 50000);
			expect(useStore.getState().transactions).toHaveLength(1);

			// Now reduce to 20000 — should create saving -> account for delta (30000)
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 20000);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(2);
			const releaseTx = state.transactions[0]!; // newest first
			expect(releaseTx.from_entity_id).toBe('saving-1');
			expect(releaseTx.to_entity_id).toBe('account-1');
			expect(releaseTx.amount_minor).toBe(30000);
		});

		test('is a no-op when desiredTotal equals current net', async () => {
			await setupSavingEntities();

			await useStore.getState().reserveToSaving('account-1', 'saving-1', 50000);
			expect(useStore.getState().transactions).toHaveLength(1);

			// Reserve same amount again — no new transaction
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 50000);
			expect(useStore.getState().transactions).toHaveLength(1);
		});

		test('with desiredTotal=0 creates saving -> account for full amount', async () => {
			await setupSavingEntities();

			// Reserve 80000
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 80000);
			expect(useStore.getState().transactions).toHaveLength(1);

			// Set desired to 0 — release everything
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 0);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(2);
			const releaseTx = state.transactions[0]!; // newest first
			expect(releaseTx.from_entity_id).toBe('saving-1');
			expect(releaseTx.to_entity_id).toBe('account-1');
			expect(releaseTx.amount_minor).toBe(80000);
		});

		test('computes the delta from the DB, so a pre-period reservation hidden in the seed is not double-counted during phase 1', async () => {
			await setupSavingEntities();
			const periodStart = getPeriodRange('2026-01').start;

			// Pre-period confirmed reservation: phase 1 collapses this into a
			// `balanceSeed` aggregate (src/store/hydration-seed.ts) — invisible to
			// `state.transactions` until phase 2's background full-table swap
			// lands. The delta must come from the DB, not that incomplete view.
			await db.createTransaction({
				id: 'old-reservation',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: periodStart - 86_400_000,
				note: null,
				is_confirmed: true,
			});

			await useStore.getState().initialize();
			// Phase 1 has opened the gate but the background swap has not landed:
			// the pre-period reservation is only visible via the seed.
			expect(useStore.getState().isFullyHydrated).toBe(false);
			expect(useStore.getState().transactions).toHaveLength(0);
			expect(useStore.getState().balanceSeed).toEqual([
				{
					id: '__balance_seed__:account-1:saving-1:USD',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 30000,
					currency: 'USD',
					timestamp: periodStart - 1,
					note: null,
					is_confirmed: true,
				},
			]);

			// Re-affirming the SAME total (30000) must be a no-op: the net
			// reservation is already 30000. Reading the store before hydration
			// completes would see net reservation 0 (the seed hides the only
			// reservation row) and wrongly create a second 30000 top-up.
			await useStore.getState().reserveToSaving('account-1', 'saving-1', 30000);

			expect((await db.getAllTransactions()).map((t) => t.id)).toEqual(['old-reservation']);
		});

		test('account reserved field reflects transaction-derived savings', () => {
			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const txns: Transaction[] = [
				{
					id: 'tx-income',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 500000,
					currency: 'USD',
					timestamp: new Date('2026-01-15').getTime(),
				},
				{
					id: 'tx-res-1',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 50000,
					currency: 'USD',
					timestamp: new Date('2026-01-16').getTime(),
				},
				{
					id: 'tx-res-2',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-2',
					amount_minor: 30000,
					currency: 'USD',
					timestamp: new Date('2026-01-17').getTime(),
				},
			];

			const accountEntities = getEntitiesWithBalance(
				[income, account, saving1, saving2],
				[],
				txns,
				'2026-01',
				'account'
			);

			// actual = 5000 - 500 - 300 = 4200
			expect(accountEntities[0]!.actual).toBe(420000);
			// reserved = sum of net account->saving flows (800)
			expect(accountEntities[0]!.reserved).toBe(80000);

			// Savings get their balance from transactions
			const savingEntities = getEntitiesWithBalance(
				[income, account, saving1, saving2],
				[],
				txns,
				'2026-01',
				'saving'
			);

			expect(savingEntities[0]!.actual).toBe(50000); // saving-1
			expect(savingEntities[1]!.actual).toBe(30000); // saving-2
		});

		test('saving balance aggregates transactions from multiple accounts', () => {
			const account2: Entity = {
				id: 'account-2',
				type: 'account',
				name: 'Cash',
				currency: 'USD',
				row: 0,
				position: 1,
			};

			const txns: Transaction[] = [
				{
					id: 'tx-res-1',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 50000,
					currency: 'USD',
					timestamp: new Date('2026-01-10').getTime(),
				},
				{
					id: 'tx-res-2',
					from_entity_id: 'account-2',
					to_entity_id: 'saving-1',
					amount_minor: 20000,
					currency: 'USD',
					timestamp: new Date('2026-01-11').getTime(),
				},
			];

			const savingEntities = getEntitiesWithBalance(
				[account, account2, saving1, saving2],
				[],
				txns,
				'2026-01',
				'saving'
			);

			// saving-1 should sum both accounts' transactions
			expect(savingEntities[0]!.actual).toBe(70000);
			// saving-2 has no transactions
			expect(savingEntities[1]!.actual).toBe(0);

			// Each account's reserved field should only reflect its own savings txns
			const accountEntities = getEntitiesWithBalance(
				[account, account2, saving1, saving2],
				[],
				txns,
				'2026-01',
				'account'
			);

			expect(accountEntities[0]!.reserved).toBe(50000); // account-1
			expect(accountEntities[1]!.reserved).toBe(20000); // account-2
		});
	});
});
