import { describe, expect, test, beforeEach } from 'bun:test';
import { sql } from 'drizzle-orm';
import {
	getAllTransactions,
	createTransaction,
	createTransactionBatch,
	confirmTransaction,
	confirmTransactionsBatch,
	updateTransactionNotificationId,
	updateTransactionNotificationIdsBatch,
} from '../transactions';
import { resetWithTestEntities } from './transactions-seed';
import { getDrizzleDb } from '../drizzle-client';

describe('transactions.ts', () => {
	beforeEach(resetWithTestEntities);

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
});
