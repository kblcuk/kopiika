import { describe, expect, test, beforeEach } from 'bun:test';
import { createTransaction, getEntityActual, getBatchEntityActuals } from '../transactions';
import { resetWithTestEntities } from './transactions-seed';

describe('transactions.ts', () => {
	beforeEach(resetWithTestEntities);

	describe('getEntityActual', () => {
		const jan2025Start = new Date('2025-01-01').getTime();
		const jan2025End = new Date('2025-01-31 23:59:59').getTime();

		test('should calculate inflow - outflow for account', async () => {
			// Income -> Account: +1000
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// Account -> Category: -100
			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			// Account -> Saving: -200
			await createTransaction({
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2025-01-25').getTime(),
			});

			const actual = await getEntityActual('account-1', jan2025Start, jan2025End);
			// 1000 (in) - 300 (out) = 700
			expect(actual).toBe(70000);
		});

		test('should calculate inflow for category (money received)', async () => {
			// Account -> Category: +100
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// Account -> Category: +50
			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			const actual = await getEntityActual('category-1', jan2025Start, jan2025End);
			// Categories only receive money, so actual = inflow
			expect(actual).toBe(15000);
		});

		test('should calculate outflow for income (money distributed)', async () => {
			// Income -> Account: -1000
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// Income -> Category: -500
			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'income-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			const actual = await getEntityActual('income-1', jan2025Start, jan2025End);
			// Income distributes money, so actual = -outflow
			expect(actual).toBe(-150000);
		});

		test('should only include transactions within period', async () => {
			// January transaction
			await createTransaction({
				id: 'tx-jan',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// February transaction (outside period)
			await createTransaction({
				id: 'tx-feb',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 200000,
				currency: 'USD',
				timestamp: new Date('2025-02-15').getTime(),
			});

			const actual = await getEntityActual('account-1', jan2025Start, jan2025End);
			expect(actual).toBe(100000); // Only January transaction
		});

		test('should return 0 when no transactions exist for entity in period', async () => {
			const actual = await getEntityActual('account-1', jan2025Start, jan2025End);
			expect(actual).toBe(0);
		});

		test('should handle transactions at period boundaries', async () => {
			// Transaction at start of period
			await createTransaction({
				id: 'tx-start',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: jan2025Start,
			});

			// Transaction at end of period
			await createTransaction({
				id: 'tx-end',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: jan2025End,
			});

			const actual = await getEntityActual('account-1', jan2025Start, jan2025End);
			expect(actual).toBe(30000);
		});

		test('should handle negative balance (overspending)', async () => {
			// Small income
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// Large outflow
			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 50000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			const actual = await getEntityActual('account-1', jan2025Start, jan2025End);
			expect(actual).toBe(-40000); // Overspent by 400
		});
	});

	describe('getBatchEntityActuals', () => {
		const jan2025Start = new Date('2025-01-01').getTime();
		const jan2025End = new Date('2025-01-31 23:59:59').getTime();

		test('should return empty Map when given empty array', async () => {
			const results = await getBatchEntityActuals([], jan2025Start, jan2025End);
			expect(results).toBeInstanceOf(Map);
			expect(results.size).toBe(0);
		});

		test('should return results for multiple entities', async () => {
			// Create transactions for multiple entities
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			await createTransaction({
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 30000,
				currency: 'USD',
				timestamp: new Date('2025-01-25').getTime(),
			});

			const results = await getBatchEntityActuals(
				['income-1', 'account-1', 'category-1', 'saving-1'],
				jan2025Start,
				jan2025End
			);

			expect(results.size).toBe(4);
			expect(results.get('income-1')).toBe(-100000); // Outflow
			expect(results.get('account-1')).toBe(50000); // 1000 in - 500 out
			expect(results.get('category-1')).toBe(20000); // Inflow only
			expect(results.get('saving-1')).toBe(30000); // Inflow only
		});

		test('should return 0 for entities with no transactions', async () => {
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			const results = await getBatchEntityActuals(
				['income-1', 'account-1', 'category-1', 'saving-1'],
				jan2025Start,
				jan2025End
			);

			// category-1 and saving-1 have no transactions
			expect(results.get('category-1')).toBe(0);
			expect(results.get('saving-1')).toBe(0);
		});

		test('should only include transactions within period', async () => {
			// January transaction
			await createTransaction({
				id: 'tx-jan',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			// February transaction (outside period)
			await createTransaction({
				id: 'tx-feb',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 200000,
				currency: 'USD',
				timestamp: new Date('2025-02-15').getTime(),
			});

			const results = await getBatchEntityActuals(['account-1'], jan2025Start, jan2025End);

			expect(results.get('account-1')).toBe(100000); // Only January transaction
		});

		test('should be consistent with getEntityActual', async () => {
			// Create various transactions
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-05').getTime(),
			});

			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 15000,
				currency: 'USD',
				timestamp: new Date('2025-01-10').getTime(),
			});

			await createTransaction({
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 25000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			const entityIds = ['income-1', 'account-1', 'category-1', 'saving-1'];

			// Get results from batch function
			const batchResults = await getBatchEntityActuals(entityIds, jan2025Start, jan2025End);

			// Get results from individual function for each entity
			for (const entityId of entityIds) {
				const individualResult = await getEntityActual(entityId, jan2025Start, jan2025End);
				expect(batchResults.get(entityId)).toBe(individualResult);
			}
		});

		test('should handle complex transaction flows', async () => {
			// Multiple transactions for the same entities
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: new Date('2025-01-01').getTime(),
			});

			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2025-01-05').getTime(),
			});

			await createTransaction({
				id: 'tx-3',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: new Date('2025-01-10').getTime(),
			});

			await createTransaction({
				id: 'tx-4',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 20000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			await createTransaction({
				id: 'tx-5',
				from_entity_id: 'account-1',
				to_entity_id: 'saving-1',
				amount_minor: 15000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			const results = await getBatchEntityActuals(
				['income-1', 'account-1', 'category-1', 'saving-1'],
				jan2025Start,
				jan2025End
			);

			expect(results.get('income-1')).toBe(-500000);
			expect(results.get('account-1')).toBe(450000); // 5000 in - 500 out
			expect(results.get('category-1')).toBe(15000); // 100 + 50
			expect(results.get('saving-1')).toBe(35000); // 200 + 150
		});

		test('should handle subset of entities', async () => {
			await createTransaction({
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 100000,
				currency: 'USD',
				timestamp: new Date('2025-01-15').getTime(),
			});

			await createTransaction({
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2025-01-20').getTime(),
			});

			// Only ask for account and category, not income and saving
			const results = await getBatchEntityActuals(
				['account-1', 'category-1'],
				jan2025Start,
				jan2025End
			);

			expect(results.size).toBe(2);
			expect(results.get('account-1')).toBe(90000); // 1000 in - 100 out
			expect(results.get('category-1')).toBe(10000);
			expect(results.has('income-1')).toBe(false);
			expect(results.has('saving-1')).toBe(false);
		});
	});
});
