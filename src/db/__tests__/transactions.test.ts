import { describe, expect, test, beforeEach } from 'bun:test';
import type { Transaction } from '@/src/types';
import {
	getAllTransactions,
	getTransactionsByPeriod,
	getTransactionsForEntity,
	getTransactionsBetweenEntities,
	getTransactionById,
	createTransaction,
	deleteTransaction,
	updateTransaction,
} from '../transactions';
import { resetWithTestEntities } from './transactions-seed';
import { createEntity } from '../entities';

describe('transactions.ts', () => {
	beforeEach(resetWithTestEntities);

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
});
