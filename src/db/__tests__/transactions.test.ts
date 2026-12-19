import { describe, expect, test, beforeEach } from 'bun:test';
import { sql } from 'drizzle-orm';
import type { Transaction, Entity, BalanceSeedGroup } from '@/src/types';
import {
	getAllTransactions,
	getTransactionsByPeriod,
	getTransactionsForEntity,
	getTransactionsBetweenEntities,
	getTransactionById,
	createTransaction,
	deleteTransaction,
	updateTransaction,
	getEntityActual,
	getBatchEntityActuals,
	getTransactionsBySeriesId,
	updateTransactionsBySeriesFuture,
	createTransactionBatch,
	confirmTransaction,
	confirmTransactionsBatch,
	updateTransactionNotificationId,
	updateTransactionNotificationIdsBatch,
	replaceTransactionAtomic,
	getTransactionsSince,
	getBalanceSeedGroups,
	getTransactionsPageAfter,
} from '../transactions';
import { createEntity } from '../entities';
import { getDrizzleDb, resetDrizzleDb } from '../drizzle-client';
import { partitionForPhase1 } from '@/src/store/hydration-seed';

describe('transactions.ts', () => {
	beforeEach(async () => {
		// Reset database before each test
		resetDrizzleDb();

		// Create test entities
		const entities: Entity[] = [
			{
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			},
			{
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			},
			{
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			},
			{
				id: 'saving-1',
				type: 'saving',
				name: 'Vacation',
				currency: 'USD',
				row: 0,
				position: 0,
			},
		];

		for (const entity of entities) {
			await createEntity(entity);
		}
	});

	describe('createTransaction', () => {
		test('should create a new transaction with all fields', async () => {
			const transaction: Transaction = {
				id: 'tx-1',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'January salary',
			};

			await createTransaction(transaction);

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-1');
			expect(result).toMatchObject(transaction);
		});

		test('should create transaction without note', async () => {
			const transaction: Transaction = {
				id: 'tx-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			await createTransaction(transaction);

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-2');
			expect(result).toMatchObject({
				...transaction,
				note: null,
			});
		});

		test('should create multiple transactions', async () => {
			const transactions: Transaction[] = [
				{
					id: 'tx-1',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 500000,
					currency: 'USD',
					timestamp: Date.now(),
				},
				{
					id: 'tx-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: Date.now(),
				},
			];

			for (const tx of transactions) {
				await createTransaction(tx);
			}

			const allTx = await getAllTransactions();
			expect(allTx).toHaveLength(2);
		});
	});

	describe('getAllTransactions', () => {
		test('should return empty array when no transactions exist', async () => {
			const result = await getAllTransactions();
			expect(result).toEqual([]);
		});

		test('should return all transactions ordered by timestamp DESC', async () => {
			const now = Date.now();
			const transactions: Transaction[] = [
				{
					id: 'tx-1',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: now - 2000,
				},
				{
					id: 'tx-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 5000,
					currency: 'USD',
					timestamp: now,
				},
				{
					id: 'tx-3',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 2500,
					currency: 'USD',
					timestamp: now - 1000,
				},
			];

			for (const tx of transactions) {
				await createTransaction(tx);
			}

			const result = await getAllTransactions();
			expect(result).toHaveLength(3);
			// Should be ordered by timestamp DESC
			expect(result[0]!.id).toBe('tx-2'); // Most recent
			expect(result[1]!.id).toBe('tx-3');
			expect(result[2]!.id).toBe('tx-1'); // Oldest
		});
	});

	describe('getTransactionsByPeriod', () => {
		beforeEach(async () => {
			const jan1 = new Date('2025-01-15').getTime();
			const feb1 = new Date('2025-02-15').getTime();
			const mar1 = new Date('2025-03-15').getTime();

			const transactions: Transaction[] = [
				{
					id: 'tx-jan',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: jan1,
				},
				{
					id: 'tx-feb',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 20000,
					currency: 'USD',
					timestamp: feb1,
				},
				{
					id: 'tx-mar',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 30000,
					currency: 'USD',
					timestamp: mar1,
				},
			];

			for (const tx of transactions) {
				await createTransaction(tx);
			}
		});

		test('should return only transactions within period', async () => {
			const febStart = new Date('2025-02-01').getTime();
			const febEnd = new Date('2025-02-28 23:59:59').getTime();

			const result = await getTransactionsByPeriod(febStart, febEnd);
			expect(result).toHaveLength(1);
			expect(result[0]!.id).toBe('tx-feb');
		});

		test('should include transactions at boundary timestamps', async () => {
			const timestamp = new Date('2025-02-15').getTime();
			const result = await getTransactionsByPeriod(timestamp, timestamp);
			expect(result).toHaveLength(1);
		});

		test('should return empty array for period with no transactions', async () => {
			const aprStart = new Date('2025-04-01').getTime();
			const aprEnd = new Date('2025-04-30').getTime();

			const result = await getTransactionsByPeriod(aprStart, aprEnd);
			expect(result).toEqual([]);
		});
	});

	describe('getTransactionsForEntity', () => {
		beforeEach(async () => {
			const now = Date.now();
			const transactions: Transaction[] = [
				{
					id: 'tx-1',
					from_entity_id: 'income-1',
					to_entity_id: 'account-1',
					amount_minor: 100000,
					currency: 'USD',
					timestamp: now - 5000,
				},
				{
					id: 'tx-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: now - 3000,
				},
				{
					id: 'tx-3',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 20000,
					currency: 'USD',
					timestamp: now - 1000,
				},
				{
					id: 'tx-4',
					from_entity_id: 'income-1',
					to_entity_id: 'category-1',
					amount_minor: 5000,
					currency: 'USD',
					timestamp: now,
				},
			];

			for (const tx of transactions) {
				await createTransaction(tx);
			}
		});

		test('should return transactions where entity is sender', async () => {
			const result = await getTransactionsForEntity('income-1');
			expect(result).toHaveLength(2);
			expect(result.every((tx) => tx.from_entity_id === 'income-1')).toBe(true);
		});

		test('should return transactions where entity is receiver', async () => {
			const result = await getTransactionsForEntity('category-1');
			expect(result).toHaveLength(2);
			expect(result.every((tx) => tx.to_entity_id === 'category-1')).toBe(true);
		});

		test('should return transactions where entity is sender OR receiver', async () => {
			const result = await getTransactionsForEntity('account-1');
			expect(result).toHaveLength(3);
		});

		test('should filter by period when provided', async () => {
			const now = Date.now();
			const start = now - 4000;
			const end = now - 2000;

			const result = await getTransactionsForEntity('account-1', start, end);
			expect(result).toHaveLength(1);
			expect(result[0]!.id).toBe('tx-2');
		});

		test('should return empty array for entity with no transactions', async () => {
			// Create new entity with no transactions
			await createEntity({
				id: 'new-entity',
				type: 'account',
				name: 'New',
				currency: 'USD',
				row: 0,
				position: 10,
			});

			const result = await getTransactionsForEntity('new-entity');
			expect(result).toEqual([]);
		});
	});

	describe('getTransactionById', () => {
		test('returns the row with that id, or null when none exists', async () => {
			await createTransaction({
				id: 'by-id',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 4000,
				currency: 'USD',
				timestamp: Date.now(),
			});

			expect((await getTransactionById('by-id'))?.amount_minor).toBe(4000);
			expect(await getTransactionById('missing')).toBeNull();
		});
	});

	describe('getTransactionsBetweenEntities', () => {
		test('returns only transactions in the requested direction ordered newest first', async () => {
			const now = Date.now();
			await createTransaction({
				id: 'pair-old',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 4000,
				currency: 'USD',
				timestamp: now - 2000,
			});
			await createTransaction({
				id: 'reverse',
				from_entity_id: 'category-1',
				to_entity_id: 'account-1',
				amount_minor: 1500,
				currency: 'USD',
				timestamp: now - 1000,
			});
			await createTransaction({
				id: 'pair-new',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: now,
			});

			const result = await getTransactionsBetweenEntities('account-1', 'category-1');

			expect(result.map((tx) => tx.id)).toEqual(['pair-new', 'pair-old']);
		});
	});

	describe('deleteTransaction', () => {
		test('should delete existing transaction', async () => {
			const transaction: Transaction = {
				id: 'tx-delete',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			await createTransaction(transaction);

			const existing = await getAllTransactions();
			expect(existing.find((tx) => tx.id === 'tx-delete')).toBeDefined();

			await deleteTransaction('tx-delete');

			const result = await getAllTransactions();
			expect(result.find((tx) => tx.id === 'tx-delete')).toBeUndefined();
		});

		test('should not error when deleting non-existent transaction', () => {
			expect(deleteTransaction('non-existent')).resolves.toBeUndefined();
		});
	});

	describe('updateTransaction', () => {
		let originalTx: Transaction;

		beforeEach(async () => {
			originalTx = {
				id: 'tx-update',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
				note: 'Original note',
			};
			await createTransaction(originalTx);
		});

		test('should update amount', async () => {
			await updateTransaction('tx-update', { amount_minor: 20000 });

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result?.amount_minor).toBe(20000);
			expect(result?.note).toBe('Original note');
		});

		test('should update note', async () => {
			await updateTransaction('tx-update', { note: 'Updated note' });

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result?.note).toBe('Updated note');
			expect(result?.amount_minor).toBe(10000);
		});

		test('should update timestamp', async () => {
			const newTimestamp = Date.now() + 10000;
			await updateTransaction('tx-update', { timestamp: newTimestamp });

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result?.timestamp).toBe(newTimestamp);
		});

		test('should update multiple fields at once', async () => {
			const newTimestamp = Date.now() + 10000;
			await updateTransaction('tx-update', {
				amount_minor: 50000,
				note: 'Multi update',
				timestamp: newTimestamp,
			});

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result?.amount_minor).toBe(50000);
			expect(result?.note).toBe('Multi update');
			expect(result?.timestamp).toBe(newTimestamp);
		});

		test('should set note to empty string when empty string provided', async () => {
			await updateTransaction('tx-update', { note: '' });

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result?.note).toBe('');
		});

		test('should do nothing when no updates provided', async () => {
			await updateTransaction('tx-update', {});

			const allTx = await getAllTransactions();
			const result = allTx.find((tx) => tx.id === 'tx-update');
			expect(result).toMatchObject(originalTx);
		});
	});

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

	describe('series-aware queries', () => {
		const seriesId = 'series-1';
		// Fixed base time so cutoff calculations are deterministic across beforeEach + test calls
		const seriesBaseTime = new Date('2030-01-01T00:00:00Z').getTime();

		beforeEach(async () => {
			// Create series transactions: daily starting from seriesBaseTime
			for (let i = 0; i < 5; i++) {
				await createTransaction({
					id: `series-tx-${i}`,
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 5000,
					currency: 'USD',
					timestamp: seriesBaseTime + i * 86400000,
					series_id: seriesId,
				});
			}
			// Non-series transaction
			await createTransaction({
				id: 'standalone-tx',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: seriesBaseTime,
			});
		});

		test('getTransactionsBySeriesId returns only series transactions', async () => {
			const result = await getTransactionsBySeriesId(seriesId);
			expect(result.length).toBe(5);
			expect(result.every((t) => t.series_id === seriesId)).toBe(true);
		});

		test('updateTransactionsBySeriesFuture updates from cutoff onward', async () => {
			const cutoff = seriesBaseTime + 2 * 86400000;
			await updateTransactionsBySeriesFuture(seriesId, cutoff, { amount_minor: 99900 });
			const all = await getTransactionsBySeriesId(seriesId);
			const updated = all.filter((t) => t.timestamp >= cutoff);
			const unchanged = all.filter((t) => t.timestamp < cutoff);
			expect(updated.every((t) => t.amount_minor === 99900)).toBe(true);
			expect(unchanged.every((t) => t.amount_minor === 5000)).toBe(true);
		});

		test('createTransactionBatch inserts multiple transactions', async () => {
			const batch = [
				{
					id: 'batch-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: Date.now(),
					series_id: 'series-2',
				},
				{
					id: 'batch-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 2000,
					currency: 'USD',
					timestamp: Date.now() + 86400000,
					series_id: 'series-2',
				},
			];
			await createTransactionBatch(batch);
			const result = await getTransactionsBySeriesId('series-2');
			expect(result.length).toBe(2);
		});

		test('createTransactionBatch surfaces errors thrown inside the transaction (KII-115)', async () => {
			const dupId = 'kii-115-dup';
			const batch: Transaction[] = [
				{
					id: dupId,
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 500,
					currency: 'USD',
					timestamp: Date.now(),
				},
				{
					id: dupId,
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 600,
					currency: 'USD',
					timestamp: Date.now() + 1,
				},
			];

			let caught: unknown;
			try {
				await createTransactionBatch(batch);
			} catch (err) {
				caught = err;
			}
			expect(caught).toBeInstanceOf(Error);

			const all = await getAllTransactions();
			expect(all.find((t) => t.id === dupId)).toBeUndefined();
		});
	});

	describe('transaction confirmation', () => {
		test('createTransaction defaults to is_confirmed true', async () => {
			await createTransaction({
				id: 'tx-confirm-default',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: Date.now(),
			});
			const all = await getAllTransactions();
			const tx = all.find((t) => t.id === 'tx-confirm-default');
			expect(tx?.is_confirmed).toBe(true);
		});

		test('createTransaction persists is_confirmed false', async () => {
			await createTransaction({
				id: 'tx-unconfirmed',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: Date.now() + 86400000,
				is_confirmed: false,
			});
			const all = await getAllTransactions();
			const tx = all.find((t) => t.id === 'tx-unconfirmed');
			expect(tx?.is_confirmed).toBe(false);
		});

		test('confirmTransaction flips is_confirmed to true', async () => {
			await createTransaction({
				id: 'tx-to-confirm',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: Date.now(),
				is_confirmed: false,
			});
			await confirmTransaction('tx-to-confirm');
			const all = await getAllTransactions();
			const tx = all.find((t) => t.id === 'tx-to-confirm');
			expect(tx?.is_confirmed).toBe(true);
		});

		test('confirmTransactionsBatch confirms multiple transactions', async () => {
			await createTransaction({
				id: 'tx-batch-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 1000,
				currency: 'USD',
				timestamp: Date.now(),
				is_confirmed: false,
			});
			await createTransaction({
				id: 'tx-batch-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2000,
				currency: 'USD',
				timestamp: Date.now(),
				is_confirmed: false,
			});
			await createTransaction({
				id: 'tx-batch-3',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 3000,
				currency: 'USD',
				timestamp: Date.now(),
				is_confirmed: true,
			});

			await confirmTransactionsBatch(['tx-batch-1', 'tx-batch-2']);

			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'tx-batch-1')?.is_confirmed).toBe(true);
			expect(all.find((t) => t.id === 'tx-batch-2')?.is_confirmed).toBe(true);
			expect(all.find((t) => t.id === 'tx-batch-3')?.is_confirmed).toBe(true);
		});

		test('confirmTransactionsBatch handles empty array', async () => {
			await confirmTransactionsBatch([]);
			// Should not throw
		});

		test('createTransactionBatch persists is_confirmed', async () => {
			await createTransactionBatch([
				{
					id: 'batch-c-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: Date.now(),
					is_confirmed: false,
				},
				{
					id: 'batch-c-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 2000,
					currency: 'USD',
					timestamp: Date.now(),
					is_confirmed: true,
				},
			]);
			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'batch-c-1')?.is_confirmed).toBe(false);
			expect(all.find((t) => t.id === 'batch-c-2')?.is_confirmed).toBe(true);
		});
	});

	describe('notification id updates', () => {
		test('updateTransactionNotificationId sets and clears a single notification id', async () => {
			await createTransaction({
				id: 'notif-single',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: Date.now(),
			});

			await updateTransactionNotificationId('notif-single', 'notification-1');
			let all = await getAllTransactions();
			expect(all.find((t) => t.id === 'notif-single')?.notification_id).toBe(
				'notification-1'
			);

			await updateTransactionNotificationId('notif-single', null);
			all = await getAllTransactions();
			expect(all.find((t) => t.id === 'notif-single')?.notification_id).toBeNull();
		});

		test('updateTransactionNotificationIdsBatch updates multiple transactions and ignores empty input', async () => {
			await createTransactionBatch([
				{
					id: 'notif-batch-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: Date.now(),
				},
				{
					id: 'notif-batch-2',
					from_entity_id: 'account-1',
					to_entity_id: 'saving-1',
					amount_minor: 2000,
					currency: 'USD',
					timestamp: Date.now() + 1,
				},
			]);

			await updateTransactionNotificationIdsBatch([
				{ id: 'notif-batch-1', notificationId: 'notif-a' },
				{ id: 'notif-batch-2', notificationId: 'notif-b' },
			]);

			let all = await getAllTransactions();
			expect(all.find((t) => t.id === 'notif-batch-1')?.notification_id).toBe('notif-a');
			expect(all.find((t) => t.id === 'notif-batch-2')?.notification_id).toBe('notif-b');

			await updateTransactionNotificationIdsBatch([]);

			all = await getAllTransactions();
			expect(all.find((t) => t.id === 'notif-batch-1')?.notification_id).toBe('notif-a');
			expect(all.find((t) => t.id === 'notif-batch-2')?.notification_id).toBe('notif-b');
		});
		// KII-177: the batch used to await each UPDATE separately, so a failure
		// midway left earlier rows committed. A trigger aborts the second update;
		// the first must roll back with it.
		test('updateTransactionNotificationIdsBatch is atomic: a mid-batch failure rolls back every row', async () => {
			const [first] = await createTransactionBatch([
				{
					id: 'notif-atomic-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: Date.now(),
				},
				{
					id: 'notif-atomic-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 2000,
					currency: 'USD',
					timestamp: Date.now() + 1,
				},
			]);
			const db = await getDrizzleDb();
			db.run(
				sql.raw(`CREATE TRIGGER fail_notif BEFORE UPDATE OF notification_id ON transactions
					WHEN NEW.id = 'notif-atomic-2' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
			);

			await expect(
				updateTransactionNotificationIdsBatch([
					{ id: 'notif-atomic-1', notificationId: 'notif-a' },
					{ id: 'notif-atomic-2', notificationId: 'notif-b' },
				])
			).rejects.toThrow();

			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'notif-atomic-1')).toMatchObject({
				notification_id: null,
				updated_at: first?.updated_at,
			});
			expect(all.find((t) => t.id === 'notif-atomic-2')?.notification_id).toBeNull();
		});
	});

	describe('replaceTransactionAtomic', () => {
		test('deletes the original and inserts the new rows atomically', async () => {
			const original: Transaction = {
				id: 'orig-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2000,
				currency: 'USD',
				timestamp: 1000,
				note: 'Sandwich + sparkling',
			};
			await createTransaction(original);

			const children: Transaction[] = [
				{
					id: 'child-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1200,
					currency: 'USD',
					timestamp: 1000,
					note: 'Sandwich + sparkling',
				},
				{
					id: 'child-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 800,
					currency: 'USD',
					timestamp: 1000,
					note: 'Sandwich + sparkling',
				},
			];

			await replaceTransactionAtomic('orig-1', children);

			const all = await getAllTransactions();
			const ids = new Set(all.map((t) => t.id));
			expect(ids.has('orig-1')).toBe(false);
			expect(ids.has('child-1')).toBe(true);
			expect(ids.has('child-2')).toBe(true);
		});

		test('rolls back the delete when an insert fails (PK conflict)', async () => {
			const original: Transaction = {
				id: 'orig-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 1000,
				currency: 'USD',
				timestamp: 2000,
			};
			await createTransaction(original);

			// Pre-existing row with the same id as one of the children — insert will conflict.
			const sibling: Transaction = {
				id: 'sibling',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 100,
				currency: 'USD',
				timestamp: 3000,
			};
			await createTransaction(sibling);

			const children: Transaction[] = [
				{
					id: 'child-x',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 500,
					currency: 'USD',
					timestamp: 2000,
				},
				{
					// PK collision — will throw, must roll back the delete of orig-2 and the insert of child-x.
					id: 'sibling',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 500,
					currency: 'USD',
					timestamp: 2000,
				},
			];

			await expect(replaceTransactionAtomic('orig-2', children)).rejects.toBeDefined();

			const all = await getAllTransactions();
			const ids = new Set(all.map((t) => t.id));
			expect(ids.has('orig-2')).toBe(true); // delete rolled back
			expect(ids.has('child-x')).toBe(false); // insert rolled back
			expect(ids.has('sibling')).toBe(true); // pre-existing row untouched
		});

		test('adds the original timestamp to the series exclusions list', async () => {
			// Seed a recurrence template via direct DB op so we don't depend on store.
			const { createRecurrenceTemplate } = await import('../recurrence-templates');
			const templateId = 'tmpl-1';
			await createRecurrenceTemplate({
				id: templateId,
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: 500,
				end_date: null,
				end_count: null,
				created_at: 0,
			});

			const recurringOccurrence: Transaction = {
				id: 'occ-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: 1500,
				series_id: templateId,
			};
			await createTransaction(recurringOccurrence);

			const children: Transaction[] = [
				{
					id: 'split-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 3000,
					currency: 'USD',
					timestamp: 1500,
				},
				{
					id: 'split-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 2000,
					currency: 'USD',
					timestamp: 1500,
				},
			];

			await replaceTransactionAtomic('occ-1', children, {
				seriesExclusion: { templateId, timestamp: 1500 },
			});

			const { getExclusionsForTemplate } = await import('../recurrence-exclusions');
			expect(await getExclusionsForTemplate(templateId)).toContain(1500);
		});

		test('replaces the orphaned row and skips the exclusion when the template is missing', async () => {
			const original: Transaction = {
				id: 'orig-no-tmpl',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 1500,
				currency: 'USD',
				timestamp: 4000,
				series_id: 'tmpl-missing',
			};
			await createTransaction(original);

			const children: Transaction[] = [
				{
					id: 'child-rb-1',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: 4000,
				},
				{
					id: 'child-rb-2',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 500,
					currency: 'USD',
					timestamp: 4000,
				},
			];

			// `series_id` has no FK, so a split target can be an occurrence whose
			// template is gone (e.g. after an export/import round-trip dropped it).
			// The split must still go through: the children carry no series_id, and
			// with no series left the exclusion is moot, so skip it rather than
			// rejecting the whole replace.
			await replaceTransactionAtomic('orig-no-tmpl', children, {
				seriesExclusion: { templateId: 'tmpl-missing', timestamp: 4000 },
			});

			const all = await getAllTransactions();
			const ids = new Set(all.map((t) => t.id));
			expect(ids.has('orig-no-tmpl')).toBe(false);
			expect(ids.has('child-rb-1')).toBe(true);
			expect(ids.has('child-rb-2')).toBe(true);

			const { getExclusionsForTemplate } = await import('../recurrence-exclusions');
			expect(await getExclusionsForTemplate('tmpl-missing')).toEqual([]);
		});
	});

	// KII-123: deleting a recurrence occurrence must atomically (a) remove the
	// transaction row and (b) record the exclusion, otherwise a crash between
	// the two steps would let backfill resurrect the deleted occurrence.
	describe('deleteTransaction with seriesExclusion', () => {
		test('atomically deletes the row and inserts the exclusion', async () => {
			const { createRecurrenceTemplate } = await import('../recurrence-templates');
			const { getExclusionsForTemplate } = await import('../recurrence-exclusions');
			await createRecurrenceTemplate({
				id: 'tmpl-del-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2500,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: 500,
				created_at: 0,
			});
			await createTransaction({
				id: 'occ-del-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: 7000,
				series_id: 'tmpl-del-1',
			});

			await deleteTransaction('occ-del-1', {
				seriesExclusion: { templateId: 'tmpl-del-1', timestamp: 7000 },
			});

			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'occ-del-1')).toBeUndefined();
			expect(await getExclusionsForTemplate('tmpl-del-1')).toEqual([7000]);
		});

		test('deletes the orphaned row and skips the exclusion when the template is missing', async () => {
			await createTransaction({
				id: 'occ-del-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: 8000,
				series_id: 'tmpl-gone',
			});

			// `series_id` has no FK, so an occurrence can outlive its template. The
			// delete must still succeed: with no series left there is nothing to
			// resurrect the row, so the exclusion is moot and is skipped rather than
			// rejecting the whole delete (which surfaced as "Could not delete").
			await deleteTransaction('occ-del-2', {
				seriesExclusion: { templateId: 'tmpl-gone', timestamp: 8000 },
			});

			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'occ-del-2')).toBeUndefined();

			const { getExclusionsForTemplate } = await import('../recurrence-exclusions');
			expect(await getExclusionsForTemplate('tmpl-gone')).toEqual([]);
		});

		test('plain deleteTransaction (no series) still works', async () => {
			await createTransaction({
				id: 'plain-del',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 500,
				currency: 'USD',
				timestamp: 9000,
			});
			await deleteTransaction('plain-del');
			const all = await getAllTransactions();
			expect(all.find((t) => t.id === 'plain-del')).toBeUndefined();
		});
	});

	test('persists split_id through create and read', async () => {
		await createTransaction({
			id: 'sp-tx-1',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 1000,
			currency: 'USD',
			timestamp: 1700000000000,
			split_id: 'sp-group-1',
		});

		const all = await getAllTransactions();
		expect(all.find((t) => t.id === 'sp-tx-1')?.split_id).toBe('sp-group-1');
	});

	test('defaults split_id to null when not supplied', async () => {
		await createTransaction({
			id: 'sp-tx-2',
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 1000,
			currency: 'USD',
			timestamp: 1700000000000,
		});

		const all = await getAllTransactions();
		expect(all.find((t) => t.id === 'sp-tx-2')?.split_id).toBeNull();
	});

	describe('phase-1 hydration queries (KII-144)', () => {
		const CUTOFF = 1_750_000_000_000;

		const mk = (over: Partial<Transaction>): Transaction => ({
			id: over.id!,
			from_entity_id: 'account-1',
			to_entity_id: 'category-1',
			amount_minor: 100,
			currency: 'USD',
			timestamp: CUTOFF - 1000,
			note: null,
			is_confirmed: true,
			...over,
		});

		const rows: Transaction[] = [
			mk({ id: 'p1-old-a', amount_minor: 100 }),
			mk({ id: 'p1-old-b', amount_minor: 250 }),
			mk({
				id: 'p1-old-reverse',
				from_entity_id: 'category-1',
				to_entity_id: 'account-1',
				amount_minor: 40,
			}),
			mk({ id: 'p1-old-unconf', amount_minor: 999, is_confirmed: false }),
			mk({ id: 'p1-old-series', amount_minor: 500, series_id: 'series-1' }),
			mk({ id: 'p1-recent', timestamp: CUTOFF + 1000 }),
			mk({ id: 'p1-at-cutoff', timestamp: CUTOFF }),
		];

		beforeEach(async () => {
			for (const r of rows) {
				await createTransaction(r);
			}
		});

		test('getTransactionsSince returns recent, unconfirmed, and series rows only', async () => {
			const result = await getTransactionsSince(CUTOFF);
			expect(result.map((t) => t.id).sort()).toEqual([
				'p1-at-cutoff',
				'p1-old-series',
				'p1-old-unconf',
				'p1-recent',
			]);
		});

		test('getBalanceSeedGroups matches the JS partition oracle', async () => {
			const dbGroups = await getBalanceSeedGroups(CUTOFF);
			const { seedGroups: oracle } = partitionForPhase1(rows, CUTOFF);
			const sort = (g: BalanceSeedGroup[]) =>
				[...g].sort((a, b) =>
					`${a.from_entity_id}|${a.to_entity_id}|${a.currency}`.localeCompare(
						`${b.from_entity_id}|${b.to_entity_id}|${b.currency}`
					)
				);
			expect(sort(dbGroups)).toEqual(sort(oracle));
			// And explicitly: the two confirmed old rows collapse into one 350 group,
			// the reverse-direction row keeps its own group.
			expect(sort(dbGroups)).toEqual([
				{
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					currency: 'USD',
					total_minor: 350,
				},
				{
					from_entity_id: 'category-1',
					to_entity_id: 'account-1',
					currency: 'USD',
					total_minor: 40,
				},
			]);
		});
	});

	describe('getTransactionsPageAfter (KII-144 round 2 — keyset pagination)', () => {
		// Distinct timestamps so newest-first order is unambiguous.
		const rows: Transaction[] = [
			{
				id: 'page-1',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 100,
				currency: 'USD',
				timestamp: 1000,
			},
			{
				id: 'page-2',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 200,
				currency: 'USD',
				timestamp: 2000,
			},
			{
				id: 'page-3',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 300,
				currency: 'USD',
				timestamp: 3000,
			},
			{
				id: 'page-4',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 400,
				currency: 'USD',
				timestamp: 4000,
			},
			{
				id: 'page-5',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 500,
				currency: 'USD',
				timestamp: 5000,
			},
		];

		beforeEach(async () => {
			for (const r of rows) {
				await createTransaction(r);
			}
		});

		test('returns newest-first pages, cursoring off the last row, that concatenate to exactly getAllTransactions()', async () => {
			const page0 = await getTransactionsPageAfter(2, null);
			expect(page0.map((t) => t.id)).toEqual(['page-5', 'page-4']);

			const cursor0 = { timestamp: page0[1]!.timestamp, id: page0[1]!.id };
			const page1 = await getTransactionsPageAfter(2, cursor0);
			expect(page1.map((t) => t.id)).toEqual(['page-3', 'page-2']);

			const cursor1 = { timestamp: page1[1]!.timestamp, id: page1[1]!.id };
			const page2 = await getTransactionsPageAfter(2, cursor1);
			expect(page2.map((t) => t.id)).toEqual(['page-1']);

			const full = await getAllTransactions();
			expect([...page0, ...page1, ...page2]).toEqual(full);
		});

		test('a delete landing between two page reads is not skipped or duplicated (the OFFSET failure mode this replaced)', async () => {
			// With OFFSET pagination, deleting 'page-4' (the 2nd row) after page 0
			// but before page 1 would shift every later row up by one, causing
			// page 1 (OFFSET 2) to skip 'page-3'. The keyset cursor pins to
			// 'page-4' itself, so deleting some OTHER row has no effect on where
			// the cursor resumes.
			const page0 = await getTransactionsPageAfter(2, null);
			expect(page0.map((t) => t.id)).toEqual(['page-5', 'page-4']);

			await deleteTransaction('page-3'); // a row NOT yet read, ahead of the cursor

			const cursor0 = { timestamp: page0[1]!.timestamp, id: page0[1]!.id };
			const page1 = await getTransactionsPageAfter(2, cursor0);
			// 'page-3' is gone (deleted); 'page-2' and 'page-1' are unaffected —
			// no skip, no duplicate.
			expect(page1.map((t) => t.id)).toEqual(['page-2', 'page-1']);
		});
	});

	describe('tied-timestamp ordering (KII-144 round 2)', () => {
		// Three rows sharing one timestamp — batch imports and backfill commonly
		// stamp several rows with a single `Date.now()`. `id ASC` is the
		// deterministic tiebreaker both getAllTransactions() and
		// getTransactionsPageAfter's keyset cursor rely on to agree on a single
		// total order.
		const TIE_TS = 5000;

		beforeEach(async () => {
			await createTransaction({
				id: 'newer',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 100,
				currency: 'USD',
				timestamp: 6000,
			});
			for (const id of ['tie-c', 'tie-a', 'tie-b']) {
				await createTransaction({
					id,
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 100,
					currency: 'USD',
					timestamp: TIE_TS,
				});
			}
			await createTransaction({
				id: 'older',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 100,
				currency: 'USD',
				timestamp: 4000,
			});
		});

		test('getAllTransactions orders tied timestamps by id ASC', async () => {
			const all = await getAllTransactions();
			expect(all.map((t) => t.id)).toEqual(['newer', 'tie-a', 'tie-b', 'tie-c', 'older']);
		});

		test('getTransactionsPageAfter walks a tied-timestamp group in id ASC order across pages, exactly matching getAllTransactions', async () => {
			const full = await getAllTransactions();

			const pages: Transaction[][] = [];
			let cursor: { timestamp: number; id: string } | null = null;
			for (;;) {
				const page = await getTransactionsPageAfter(2, cursor);
				pages.push(page);
				if (page.length < 2) break;
				const last = page[page.length - 1]!;
				cursor = { timestamp: last.timestamp, id: last.id };
			}

			expect(pages.map((p) => p.map((t) => t.id))).toEqual([
				['newer', 'tie-a'],
				['tie-b', 'tie-c'],
				['older'],
			]);
			expect(pages.flat()).toEqual(full);
		});
	});
});
