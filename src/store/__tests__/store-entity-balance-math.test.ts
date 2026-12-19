import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Plan, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('getEntitiesWithBalance function', () => {
		test('should handle multiple entities of the same type', () => {
			const cat1: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const cat2: Entity = {
				id: 'category-2',
				type: 'category',
				name: 'Transport',
				currency: 'USD',
				row: 0,
				position: 1,
			};

			const cat3: Entity = {
				id: 'category-3',
				type: 'category',
				name: 'Entertainment',
				currency: 'USD',
				row: 0,
				position: 2,
			};

			const plan1: Plan = {
				id: 'plan-1',
				entity_id: 'category-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 30000,
			};

			const plan2: Plan = {
				id: 'plan-2',
				entity_id: 'category-2',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 15000,
			};

			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};

			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'income-1',
				to_entity_id: 'category-2',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			useStore.setState({
				entities: [cat1, cat2, cat3],
				plans: [plan1, plan2],
				transactions: [tx1, tx2],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();
			const categories = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'category'
			);
			expect(categories).toHaveLength(3);

			// Check they're sorted by order
			expect(categories[0]!.id).toBe('category-1');
			expect(categories[1]!.id).toBe('category-2');
			expect(categories[2]!.id).toBe('category-3');

			// Check balances
			expect(categories[0]!.planned).toBe(30000);
			expect(categories[0]!.actual).toBe(20000);
			expect(categories[0]!.remaining).toBe(10000);

			expect(categories[1]!.planned).toBe(15000);
			expect(categories[1]!.actual).toBe(10000);
			expect(categories[1]!.remaining).toBe(5000);

			expect(categories[2]!.planned).toBe(0); // No plan
			expect(categories[2]!.actual).toBe(0); // No transactions
			expect(categories[2]!.remaining).toBe(0);
		});

		test('should calculate income balance correctly (money flowing out is positive)', () => {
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
				position: 1,
			};

			// Income -> Account (money out from income = positive)
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			// Account -> Income (money in to income = negative, unusual but possible)
			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'income-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			useStore.setState({
				entities: [income, account],
				plans: [],
				transactions: [tx1, tx2],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();
			const incomeEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'income'
			);
			// Income: +5000 (out) -100 (in) = 4900
			expect(incomeEntities[0]!.actual).toBe(490000);
		});

		test('should calculate account balance correctly (money in is positive, money out is negative)', () => {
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
				position: 1,
			};

			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 2,
			};

			// Income -> Account (money in = positive)
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			// Account -> Category (money out = negative)
			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 150000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			useStore.setState({
				entities: [income, account, category],
				plans: [],
				transactions: [tx1, tx2],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			// Account: +5000 (in) -1500 (out) = 3500
			expect(accountEntities[0]!.actual).toBe(350000);
		});

		test('account->account transfer debits source and credits destination in one pass', () => {
			// Locks the both-sides-same-type case before the single-pass
			// balance rewrite — the source account must go -amt and the
			// destination +amt from the *same* transaction row.
			const source: Entity = {
				id: 'account-src',
				type: 'account',
				name: 'Source',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const destination: Entity = {
				id: 'account-dst',
				type: 'account',
				name: 'Destination',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			const transfer: Transaction = {
				id: 'tx-transfer',
				from_entity_id: 'account-src',
				to_entity_id: 'account-dst',
				amount_minor: 200000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};

			useStore.setState({
				entities: [source, destination],
				plans: [],
				transactions: [transfer],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();
			const accounts = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			const src = accounts.find((a) => a.id === 'account-src');
			const dst = accounts.find((a) => a.id === 'account-dst');
			expect(src!.actual).toBe(-200000);
			expect(dst!.actual).toBe(200000);
		});

		test('should only count incoming transactions for categories and savings', () => {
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
				position: 1,
			};

			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 2,
			};

			// Account -> Category (should count)
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};

			// Category -> Account (unusual, should NOT count for category)
			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'category-1',
				to_entity_id: 'account-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			// account -> saving transaction provides saving balance
			const tx3: Transaction = {
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2026-01-05').getTime(),
			};

			useStore.setState({
				entities: [account, category, saving],
				plans: [],
				transactions: [tx1, tx2, tx3],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();
			const categoryEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'category'
			);
			// Category: only incoming (300), not outgoing (50)
			expect(categoryEntities[0]!.actual).toBe(30000);

			const savingEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'saving'
			);
			// Saving: balance from account->saving transactions (net flow)
			expect(savingEntities[0]!.actual).toBe(100000);
		});
	});
});
