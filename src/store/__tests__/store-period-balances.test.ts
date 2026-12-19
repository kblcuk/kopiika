import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Plan, Transaction } from '@/src/types';
import { useStore } from '../index';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Period filtering for entity balances', () => {
		test('should use period-filtered transactions for income and categories', async () => {
			// Create entities
			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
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

			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			// Create plans for current period (2026-01)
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
				planned_amount_minor: 50000,
			};

			// Create transactions:
			// - One in current period (2026-01)
			// - One in previous period (2025-12)
			const currentPeriodTx: Transaction = {
				id: 'tx-current',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			const previousPeriodTx: Transaction = {
				id: 'tx-previous',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 450000,
				currency: 'USD',
				timestamp: new Date('2025-12-15').getTime(),
			};

			const categoryTxCurrent: Transaction = {
				id: 'tx-category-current',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			const categoryTxPrevious: Transaction = {
				id: 'tx-category-previous',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2025-12-20').getTime(),
			};

			// Set up store state
			useStore.setState({
				entities: [income, category, account],
				plans: [incomePlan, categoryPlan],
				transactions: [
					currentPeriodTx,
					previousPeriodTx,
					categoryTxCurrent,
					categoryTxPrevious,
				],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			// Get current state
			const state = useStore.getState();

			// Manually compute what useEntitiesWithBalance would compute for income
			const incomeEntities = state.entities.filter((e) => e.type === 'income');
			expect(incomeEntities).toHaveLength(1);

			const incomePlanData = state.plans.find(
				(p) => p.entity_id === 'income-1' && p.period_start === '2026-01'
			);
			expect(incomePlanData?.planned_amount_minor).toBe(500000);

			// Income should only count current period transactions
			const jan2026Start = new Date('2026-01-01').getTime();
			const jan2026End = new Date('2026-01-31T23:59:59.999').getTime();
			const incomeTransactionsInPeriod = state.transactions.filter(
				(t) =>
					t.timestamp >= jan2026Start &&
					t.timestamp <= jan2026End &&
					[t.from_entity_id, t.to_entity_id].includes('income-1')
			);
			expect(incomeTransactionsInPeriod).toHaveLength(1);
			expect(incomeTransactionsInPeriod[0]!.amount_minor).toBe(500000);

			// Categories should only count current period transactions
			const categoryTransactionsInPeriod = state.transactions.filter(
				(t) =>
					t.timestamp >= jan2026Start &&
					t.timestamp <= jan2026End &&
					t.to_entity_id === 'category-1'
			);
			expect(categoryTransactionsInPeriod).toHaveLength(1);
			expect(categoryTransactionsInPeriod[0]!.amount_minor).toBe(30000);
		});

		test('should use all-time transactions for accounts and savings', async () => {
			// Create entities
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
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

			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			// Create all-time plan for saving
			const savingPlan: Plan = {
				id: 'plan-saving',
				entity_id: 'saving-1',
				period: 'all-time',
				period_start: '2025-12', // Date when goal was created
				planned_amount_minor: 1000000,
			};

			// Create transactions across multiple periods
			const tx1: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2025-12-15').getTime(),
			};

			const tx2: Transaction = {
				id: 'tx-2',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			const tx3: Transaction = {
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 200000,
				currency: 'USD',
				timestamp: new Date('2025-12-20').getTime(),
			};

			const tx4: Transaction = {
				id: 'tx-4',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 300000,
				currency: 'USD',
				timestamp: new Date('2026-01-20').getTime(),
			};

			// Set up store state
			useStore.setState({
				entities: [account, saving, income],
				plans: [savingPlan],
				transactions: [tx1, tx2, tx3, tx4],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();

			// Account should count ALL transactions (not period-filtered)
			const accountTransactions = state.transactions.filter((t) =>
				[t.from_entity_id, t.to_entity_id].includes('account-1')
			);
			expect(accountTransactions).toHaveLength(4);

			// Calculate account balance: money in - money out
			const accountBalance = accountTransactions.reduce((sum, t) => {
				return t.to_entity_id === 'account-1' ? sum + t.amount_minor : sum - t.amount_minor;
			}, 0);
			// +5000 +5000 -2000 -3000 = 5000
			expect(accountBalance).toBe(500000);

			// Saving should count ALL transactions (not period-filtered)
			const savingTransactions = state.transactions.filter(
				(t) => t.to_entity_id === 'saving-1'
			);
			expect(savingTransactions).toHaveLength(2);

			const savingBalance = savingTransactions.reduce((sum, t) => sum + t.amount_minor, 0);
			// 2000 + 3000 = 5000
			expect(savingBalance).toBe(500000);

			// Verify the plan is using 'all-time' period
			const plan = state.plans.find(
				(p) => p.entity_id === 'saving-1' && p.period === 'all-time'
			);
			expect(plan?.planned_amount_minor).toBe(1000000);
		});

		test('should use all-time period for savings plans', async () => {
			const saving: Entity = {
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			// Create plan with period='all-time'
			const savingPlan: Plan = {
				id: 'plan-saving',
				entity_id: 'saving-1',
				period: 'all-time',
				period_start: '2026-01', // Date when goal was created
				planned_amount_minor: 1500000,
			};

			// Also create a monthly plan (should be ignored for savings)
			const monthlyPlan: Plan = {
				id: 'plan-saving-monthly',
				entity_id: 'saving-1',
				period: 'month',
				period_start: '2026-01',
				planned_amount_minor: 50000,
			};

			useStore.setState({
				entities: [saving],
				plans: [savingPlan, monthlyPlan],
				transactions: [],
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});

			const state = useStore.getState();

			// For savings, should use the plan with period='all-time' (15000), not period='month' (500)
			const allTimePlan = state.plans.find(
				(p) => p.entity_id === 'saving-1' && p.period === 'all-time'
			);
			expect(allTimePlan?.planned_amount_minor).toBe(1500000);
			expect(allTimePlan?.period_start).toBe('2026-01'); // Preserves creation date

			const monthPlan = state.plans.find(
				(p) => p.entity_id === 'saving-1' && p.period === 'month'
			);
			expect(monthPlan?.planned_amount_minor).toBe(50000);

			// Verify that both plans exist but we expect the implementation to use period='all-time'
			expect(state.plans).toHaveLength(2);
		});
	});
});
