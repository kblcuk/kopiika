import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Plan, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('getEntitiesWithBalance function', () => {
		test('should filter entities by type and calculate balances correctly', () => {
			// Set up entities of different types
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

			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 3,
			};

			// Set up plans - all plans use 'all-time' period
			const incomePlan: Plan = {
				id: 'plan-income',
				entity_id: 'income-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 500000,
			};

			const categoryPlan: Plan = {
				id: 'plan-category',
				entity_id: 'category-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 30000,
			};

			const savingPlan: Plan = {
				id: 'plan-saving',
				entity_id: 'saving-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 1000000,
			};

			// Set up transactions (January 2026)
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			// account -> saving transaction provides reservation-like balance
			const tx3: Transaction = {
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2026-01-22').getTime(),
			};

			useStore.setState({
				entities: [income, account, category, saving],
				plans: [incomePlan, categoryPlan, savingPlan],
				transactions: [tx1, tx2, tx3],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			// Test income entities
			const state = useStore.getState();
			const incomeEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'income'
			);
			expect(incomeEntities).toHaveLength(1);
			expect(incomeEntities[0]!.id).toBe('income-1');
			expect(incomeEntities[0]!.planned).toBe(500000);
			expect(incomeEntities[0]!.actual).toBe(500000); // Money out from income
			expect(incomeEntities[0]!.remaining).toBe(0);

			// Test account entities (all-time balance, reserved derived from account->saving txns)
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			expect(accountEntities).toHaveLength(1);
			expect(accountEntities[0]!.id).toBe('account-1');
			expect(accountEntities[0]!.planned).toBe(0); // No plan
			expect(accountEntities[0]!.actual).toBe(380000); // +5000 -200 -1000 (txns) = 3800 (full bank balance)
			expect(accountEntities[0]!.reserved).toBe(100000); // derived from account->saving txns
			expect(accountEntities[0]!.remaining).toBe(-380000);

			// Test category entities (current period only)
			const categoryEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'category'
			);
			expect(categoryEntities).toHaveLength(1);
			expect(categoryEntities[0]!.id).toBe('category-1');
			expect(categoryEntities[0]!.planned).toBe(30000);
			expect(categoryEntities[0]!.actual).toBe(20000);
			expect(categoryEntities[0]!.remaining).toBe(10000);

			// Test saving entities (balance from account->saving transactions)
			const savingEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'saving'
			);
			expect(savingEntities).toHaveLength(1);
			expect(savingEntities[0]!.id).toBe('saving-1');
			expect(savingEntities[0]!.planned).toBe(1000000);
			expect(savingEntities[0]!.actual).toBe(100000);
			expect(savingEntities[0]!.remaining).toBe(900000);
		});

		test('should use all-time transactions for accounts and savings, current period for income and categories', () => {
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

			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 3,
			};

			// December 2025 transactions (previous month)
			const txDec1: Transaction = {
				id: 'tx-dec-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 400000,
				currency: 'USD',
				timestamp: new Date('2025-12-15').getTime(),
			};

			const txDec2: Transaction = {
				id: 'tx-dec-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2025-12-20').getTime(),
			};

			// January 2026 transactions (current month)
			const txJan1: Transaction = {
				id: 'tx-jan-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			const txJan2: Transaction = {
				id: 'tx-jan-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			// account -> saving transaction to test reserved
			const txSaving: Transaction = {
				id: 'tx-saving',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 150000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};

			useStore.setState({
				entities: [income, account, category, saving],
				plans: [],
				transactions: [txDec1, txDec2, txJan1, txJan2, txSaving],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			// Income: only January transactions (5000)
			const state = useStore.getState();
			const incomeEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'income'
			);
			expect(incomeEntities[0]!.actual).toBe(500000); // Only Jan, not Dec

			// Account: all txns (4000 - 300 + 5000 - 200 - 1500 = 7000), reserved derived from txns
			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			expect(accountEntities[0]!.actual).toBe(700000); // All-time balance
			expect(accountEntities[0]!.reserved).toBe(150000); // Derived from account->saving txns

			// Category: only January transactions (200)
			const categoryEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'category'
			);
			expect(categoryEntities[0]!.actual).toBe(20000); // Only Jan, not Dec

			// Saving: balance from account->saving transactions (1500)
			const savingEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'saving'
			);
			expect(savingEntities[0]!.actual).toBe(150000); // From transactions
		});

		test('should look up plans with correct period type', () => {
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
				position: 1,
			};

			// Category has all-time plan (the standard)
			const categoryPlanAllTime: Plan = {
				id: 'plan-cat-alltime',
				entity_id: 'category-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 30000,
			};

			// Category also has a monthly plan (should be ignored - kept for potential future override feature)
			const categoryPlanMonthly: Plan = {
				id: 'plan-cat-monthly',
				entity_id: 'category-1',
				period: 'month',
				period_start: '2026-01',
				planned_amount_minor: 25000,
			};

			// Saving has all-time plan
			const savingPlanAllTime: Plan = {
				id: 'plan-saving-alltime',
				entity_id: 'saving-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 1000000,
			};

			// Saving also has monthly plan (should be ignored - kept for potential future override feature)
			const savingPlanMonthly: Plan = {
				id: 'plan-saving-monthly',
				entity_id: 'saving-1',
				period: 'month',
				period_start: '2026-01',
				planned_amount_minor: 50000,
			};

			useStore.setState({
				entities: [category, saving],
				plans: [
					categoryPlanAllTime,
					categoryPlanMonthly,
					savingPlanAllTime,
					savingPlanMonthly,
				],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			// Category should use all-time plan (300), not monthly plan (250)
			const state = useStore.getState();
			const categoryEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'category'
			);
			expect(categoryEntities[0]!.planned).toBe(30000);

			// Saving should use all-time plan (10000), not monthly plan (500)
			const savingEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'saving'
			);
			expect(savingEntities[0]!.planned).toBe(1000000);
		});

		test('should handle entities with no plans', () => {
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

			const tx: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			useStore.setState({
				entities: [income, account],
				plans: [], // No plans
				transactions: [tx],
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
			expect(incomeEntities[0]!.planned).toBe(0);
			expect(incomeEntities[0]!.actual).toBe(100000);
			expect(incomeEntities[0]!.remaining).toBe(-100000);

			const accountEntities = getEntitiesWithBalance(
				state.entities,
				state.plans,
				state.transactions,
				state.currentPeriod,
				'account'
			);
			expect(accountEntities[0]!.planned).toBe(0);
			expect(accountEntities[0]!.actual).toBe(100000);
			expect(accountEntities[0]!.remaining).toBe(-100000);
		});

		test('should handle entities with no transactions', () => {
			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const categoryPlan: Plan = {
				id: 'plan-1',
				entity_id: 'category-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 50000,
			};

			useStore.setState({
				entities: [category],
				plans: [categoryPlan],
				transactions: [], // No transactions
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
			expect(categoryEntities[0]!.planned).toBe(50000);
			expect(categoryEntities[0]!.actual).toBe(0);
			expect(categoryEntities[0]!.remaining).toBe(50000);
		});
	});
});
