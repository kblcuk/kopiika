import { describe, expect, test, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import type { Entity, Plan, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	// ─────────────────────────────────────────────────────────
	// Upcoming transactions
	// ─────────────────────────────────────────────────────────
	describe('Upcoming transactions (future-dated)', () => {
		const NOW = new Date('2026-01-15T12:00:00Z').getTime();
		const PAST = new Date('2026-01-10T12:00:00Z').getTime();
		const FUTURE = new Date('2026-01-20T12:00:00Z').getTime();

		beforeEach(() => {
			spyOn(Date, 'now').mockReturnValue(NOW);
		});

		afterEach(() => {
			mock.restore();
		});

		const baseEntities: Entity[] = [
			{
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'EUR',
				row: 0,
				position: 0,
			},
			{
				id: 'acc-1',
				type: 'account',
				name: 'Checking',
				currency: 'EUR',
				row: 0,
				position: 1,
			},
			{
				id: 'cat-1',
				type: 'category',
				name: 'Rent',
				currency: 'EUR',
				row: 0,
				position: 2,
			},
			{
				id: 'sav-1',
				type: 'saving',
				name: 'Holiday',
				currency: 'EUR',
				row: 0,
				position: 3,
			},
		];

		const basePlans: Plan[] = [
			{
				id: 'plan-cat',
				entity_id: 'cat-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 100000,
			},
			{
				id: 'plan-sav',
				entity_id: 'sav-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 500000,
			},
			{
				id: 'plan-inc',
				entity_id: 'income-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 300000,
			},
		];

		function setup(transactions: Transaction[]) {
			useStore.setState({
				entities: baseEntities,
				plans: basePlans,
				transactions,
				currentPeriod: '2026-01',
				isLoading: false,
				draggedEntity: null,
				incomeVisible: false,
			});
			const state = useStore.getState();
			// `[0]!` is safe — every test seeds baseEntities with one of each type.
			return {
				income: getEntitiesWithBalance(
					state.entities,
					state.plans,
					transactions,
					'2026-01',
					'income'
				)[0]!,
				account: getEntitiesWithBalance(
					state.entities,
					state.plans,
					transactions,
					'2026-01',
					'account'
				)[0]!,
				category: getEntitiesWithBalance(
					state.entities,
					state.plans,
					transactions,
					'2026-01',
					'category'
				)[0]!,
				saving: getEntitiesWithBalance(
					state.entities,
					state.plans,
					transactions,
					'2026-01',
					'saving'
				)[0]!,
			};
		}

		test('future transaction is NOT counted in actual', () => {
			const { category } = setup([
				{
					id: 'tx-future',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 40000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			expect(category.actual).toBe(0);
			expect(category.remaining).toBe(100000); // planned unchanged
		});

		test('future transaction is counted in upcoming', () => {
			const { category } = setup([
				{
					id: 'tx-future',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 40000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			expect(category.upcoming).toBe(40000);
		});

		test('past + future transactions: actual excludes future, upcoming excludes past', () => {
			const { category } = setup([
				{
					id: 'tx-past',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 20000,
					currency: 'EUR',
					timestamp: PAST,
				},
				{
					id: 'tx-future',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 15000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			expect(category.actual).toBe(20000);
			expect(category.upcoming).toBe(15000);
			expect(category.remaining).toBe(80000); // 1000 - 200 (actual only)
		});

		test('remaining is based on actual only, not actual + upcoming', () => {
			const { category } = setup([
				{
					id: 'tx-past',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 30000,
					currency: 'EUR',
					timestamp: PAST,
				},
				{
					id: 'tx-future',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 90000, // would overspend if counted
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			// planned = 1000; actual = 300 → remaining = 700, NOT -200
			expect(category.remaining).toBe(70000);
		});

		test('account actual excludes future inflows', () => {
			const { account } = setup([
				{
					id: 'tx-income-past',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 300000,
					currency: 'EUR',
					timestamp: PAST,
				},
				{
					id: 'tx-income-future',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 100000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			expect(account.actual).toBe(300000);
			expect(account.upcoming).toBe(100000);
		});

		test('account actual excludes future outflows', () => {
			const { account } = setup([
				{
					id: 'tx-in',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 500000,
					currency: 'EUR',
					timestamp: PAST,
				},
				{
					id: 'tx-out-future',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 200000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			// actual = +5000 only; upcoming = -2000 (outflow)
			expect(account.actual).toBe(500000);
			expect(account.upcoming).toBe(-200000);
		});

		test('income upcoming counts inflow that has not yet left income', () => {
			const { income } = setup([
				{
					id: 'tx-past',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 100000,
					currency: 'EUR',
					timestamp: PAST,
				},
				{
					id: 'tx-future',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 200000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
			]);
			// income "actual" = money that has left income = 1000
			// income "upcoming" = money scheduled to leave = 2000
			expect(income.actual).toBe(100000);
			expect(income.upcoming).toBe(200000);
		});

		test('saving balance comes from account->saving transactions', () => {
			const { saving } = setup([
				{
					id: 'tx-reserve',
					from_entity_id: 'acc-1',
					to_entity_id: 'sav-1',
					amount_minor: 50000,
					currency: 'EUR',
					timestamp: PAST,
				},
			]);
			expect(saving.actual).toBe(50000);
			expect(saving.upcoming).toBe(0);
		});

		test('multiple future transactions are summed in upcoming', () => {
			const { category } = setup([
				{
					id: 'tx-f1',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 10000,
					currency: 'EUR',
					timestamp: FUTURE,
				},
				{
					id: 'tx-f2',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 25000,
					currency: 'EUR',
					timestamp: FUTURE + 1000,
				},
			]);
			expect(category.upcoming).toBe(35000);
			expect(category.actual).toBe(0);
		});

		test('future transactions outside current period are not counted', () => {
			// Category uses current-period (month) scoping.
			// A future tx in Feb 2026 should not appear in Jan 2026 upcoming.
			const { category } = setup([
				{
					id: 'tx-future-wrong-month',
					from_entity_id: 'acc-1',
					to_entity_id: 'cat-1',
					amount_minor: 99900,
					currency: 'EUR',
					timestamp: new Date('2026-02-15').getTime(), // Feb — outside Jan period
				},
			]);
			// period = '2026-01'; Feb tx is outside that range entirely
			expect(category.upcoming).toBe(0);
			expect(category.actual).toBe(0);
		});

		test('account upcoming excludes future txns outside current period', () => {
			// Accounts show upcoming only for the current month
			const { account } = setup([
				{
					id: 'tx-acc-future',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 80000,
					currency: 'EUR',
					timestamp: new Date('2026-04-01').getTime(), // April — outside Jan period
				},
			]);
			expect(account.upcoming).toBe(0);
		});

		test('account upcoming includes future txns within current period', () => {
			const { account } = setup([
				{
					id: 'tx-acc-future-same-month',
					from_entity_id: 'income-1',
					to_entity_id: 'acc-1',
					amount_minor: 50000,
					currency: 'EUR',
					timestamp: new Date('2026-01-20T12:00:00Z').getTime(), // Jan 20 — within Jan period, after NOW (Jan 15)
				},
			]);
			expect(account.upcoming).toBe(50000);
		});

		test('saving upcoming excludes future txns outside current period', () => {
			const { saving } = setup([
				{
					id: 'tx-sav-future-far',
					from_entity_id: 'acc-1',
					to_entity_id: 'sav-1',
					amount_minor: 30000,
					currency: 'EUR',
					timestamp: new Date('2026-06-01').getTime(), // June — outside Jan period
				},
			]);
			expect(saving.upcoming).toBe(0);
		});
	});
});
