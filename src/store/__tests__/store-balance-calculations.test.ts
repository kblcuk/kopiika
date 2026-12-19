import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { useStore } from '../index';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Balance calculations with transaction changes', () => {
		test('should update balances when adding current period transactions', async () => {
			// Set up entities
			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			// Create entities in store
			useStore.setState({
				entities: [income, account, category, saving],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			// Create them in DB
			for (const entity of [income, account, category, saving]) {
				await db.createEntity(entity);
			}

			// Add transaction: Income -> Account (5000)
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};
			await useStore.getState().addTransaction(tx1);

			let state = useStore.getState();
			expect(state.transactions).toHaveLength(1);

			// Expected balances after tx1:
			// Income: -5000 (money out, for current period)
			// Account: +5000 (money in, all-time)
			const jan2026Start = new Date('2026-01-01').getTime();
			const jan2026End = new Date('2026-01-31T23:59:59.999').getTime();

			const incomeTx = state.transactions.filter(
				(t) =>
					t.timestamp >= jan2026Start &&
					t.timestamp <= jan2026End &&
					[t.from_entity_id, t.to_entity_id].includes('income-1')
			);
			const incomeBalance = incomeTx.reduce(
				(sum, t) =>
					t.from_entity_id === 'income-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(incomeBalance).toBe(500000);

			const accountTx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const accountBalance = accountTx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(500000);

			// Add transaction: Account -> Category (300)
			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};
			await useStore.getState().addTransaction(tx2);

			state = useStore.getState();
			expect(state.transactions).toHaveLength(2);

			// Expected balances after tx2:
			// Account: +5000 -300 = 4700 (all-time)
			// Category: +300 (current period)
			const accountTx2 = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const accountBalance2 = accountTx2.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance2).toBe(470000);

			const categoryTx = state.transactions.filter(
				(t) =>
					t.timestamp >= jan2026Start &&
					t.timestamp <= jan2026End &&
					t.to_entity_id === 'category-1'
			);
			const categoryBalance = categoryTx.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(categoryBalance).toBe(30000);

			// Add transaction: Account -> Saving (1000)
			const tx3: Transaction = {
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2026-01-25').getTime(),
			};
			await useStore.getState().addTransaction(tx3);

			state = useStore.getState();
			expect(state.transactions).toHaveLength(3);

			// Expected balances after tx3:
			// Account: +5000 -300 -1000 = 3700 (all-time)
			// Saving: +1000 (all-time)
			const accountTx3 = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			const accountBalance3 = accountTx3.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance3).toBe(370000);

			const savingTx = state.transactions.filter((t) => t.to_entity_id === 'saving-1');
			const savingBalance = savingTx.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(savingBalance).toBe(100000);
		});

		test('should handle previous period transactions correctly for different entity types', async () => {
			// Set up entities
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({
				entities: [account, category, saving],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			for (const entity of [account, category, saving]) {
				await db.createEntity(entity);
			}

			// Add current period transaction: Account -> Category (500)
			const currentTx: Transaction = {
				id: 'tx-current',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};
			await useStore.getState().addTransaction(currentTx);

			// Add previous period transaction: Account -> Category (300)
			const previousTx: Transaction = {
				id: 'tx-previous',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2025-12-15').getTime(),
			};
			await useStore.getState().addTransaction(previousTx);

			// Add previous period transaction: Account -> Saving (1000)
			const previousSavingTx: Transaction = {
				id: 'tx-prev-saving',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-12-20').getTime(),
			};
			await useStore.getState().addTransaction(previousSavingTx);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(3);

			// Verify account uses all transactions (all-time)
			const accountTx = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			expect(accountTx).toHaveLength(3);
			const accountBalance = accountTx.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			// Account: -500 (current) -300 (previous) -1000 (previous) = -1800
			expect(accountBalance).toBe(-180000);

			// Verify category uses only current period
			const jan2026Start = new Date('2026-01-01').getTime();
			const jan2026End = new Date('2026-01-31T23:59:59.999').getTime();
			const categoryTx = state.transactions.filter(
				(t) =>
					t.timestamp >= jan2026Start &&
					t.timestamp <= jan2026End &&
					t.to_entity_id === 'category-1'
			);
			expect(categoryTx).toHaveLength(1); // Only current period transaction
			const categoryBalance = categoryTx.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(categoryBalance).toBe(50000); // Not 800!

			// Verify saving uses all transactions (all-time)
			const savingTx = state.transactions.filter((t) => t.to_entity_id === 'saving-1');
			expect(savingTx).toHaveLength(1);
			const savingBalance = savingTx.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(savingBalance).toBe(100000);
		});

		test('should update balances when deleting transactions', async () => {
			// Set up entities
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Add multiple transactions
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};
			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};
			const tx3: Transaction = {
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			await useStore.getState().addTransaction(tx1);
			await useStore.getState().addTransaction(tx2);
			await useStore.getState().addTransaction(tx3);

			let state = useStore.getState();
			expect(state.transactions).toHaveLength(3);

			// Initial balance: -1000 for account, +1000 for category
			let accountBalance = state.transactions.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(-100000);

			// Delete one transaction
			await useStore.getState().deleteTransaction('tx-2');

			state = useStore.getState();
			expect(state.transactions).toHaveLength(2);

			// Balance after deletion: -700 for account, +700 for category
			accountBalance = state.transactions.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(-70000);

			const categoryBalance = state.transactions
				.filter((t) => t.to_entity_id === 'category-1')
				.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(categoryBalance).toBe(70000);
		});

		test('should update balances when updating transaction amounts', async () => {
			// Set up entities
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Add transaction
			const tx: Transaction = {
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};
			await useStore.getState().addTransaction(tx);

			let state = useStore.getState();
			let accountBalance = state.transactions.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(-50000);

			// Update transaction amount
			await useStore.getState().updateTransaction('tx-1', { amount_minor: 75000 });

			state = useStore.getState();
			expect(state.transactions).toHaveLength(1);
			expect(state.transactions[0]!.amount_minor).toBe(75000);

			// Balance should reflect updated amount
			accountBalance = state.transactions.reduce(
				(sum, t) =>
					t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor,
				0
			);
			expect(accountBalance).toBe(-75000);

			const categoryBalance = state.transactions
				.filter((t) => t.to_entity_id === 'category-1')
				.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(categoryBalance).toBe(75000);
		});

		test('should correctly calculate negative balance when account spends money', async () => {
			// This tests the specific bug report: account value increases when spending
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Start with 0 balance
			let state = useStore.getState();
			let accountBalance = state.transactions
				.filter((t) => [t.from_entity_id, t.to_entity_id].includes('account-1'))
				.reduce(
					(sum, t) =>
						t.to_entity_id === 'account-1'
							? sum + t.amount_minor
							: sum - t.amount_minor,
					0
				);
			expect(accountBalance).toBe(0);

			// Spend money: Account -> Category (500)
			const tx: Transaction = {
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};
			await useStore.getState().addTransaction(tx);

			state = useStore.getState();

			// Account balance should be NEGATIVE (spent money)
			accountBalance = state.transactions
				.filter((t) => [t.from_entity_id, t.to_entity_id].includes('account-1'))
				.reduce(
					(sum, t) =>
						t.to_entity_id === 'account-1'
							? sum + t.amount_minor
							: sum - t.amount_minor,
					0
				);
			expect(accountBalance).toBe(-50000); // Should be -500, NOT +500!

			// Category should have received the money
			const categoryBalance = state.transactions
				.filter((t) => t.to_entity_id === 'category-1')
				.reduce((sum, t) => sum + t.amount_minor, 0);
			expect(categoryBalance).toBe(50000);
		});
	});
});
