import { describe, expect, test, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import { sql } from 'drizzle-orm';
import type { Transaction } from '@/src/types';
import { useStore } from '../index';
import { getDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import * as notifications from '@/src/services/notifications';
import { makeEntity, resetStoreForTest } from './store-test-setup';

// A reminder may only be cancelled once the write that makes it obsolete has
// committed: a rolled-back row stays pending and still needs its reminder.
describe('reminder cancellation follows the DB write', () => {
	const now = new Date('2026-04-15T12:00:00Z').getTime();
	const account = makeEntity('account-1', 'account');
	const category = makeEntity('category-1', 'category');
	const makeDueRow = (id: string, daysAgo: number): Transaction => ({
		id,
		from_entity_id: account.id,
		to_entity_id: category.id,
		amount_minor: 10000,
		currency: 'USD',
		timestamp: now - daysAgo * 86_400_000,
		is_confirmed: false,
		notification_id: `notif-${id}`,
	});
	const transactions = [makeDueRow('due-a', 2), makeDueRow('due-b', 1)];
	let cancelSpy: ReturnType<typeof spyOn>;

	beforeEach(async () => {
		await resetStoreForTest();
		spyOn(Date, 'now').mockReturnValue(now);
		cancelSpy = spyOn(notifications, 'cancelNotification');
		for (const entity of [account, category]) {
			await db.createEntity(entity);
		}
		await db.createTransactionBatch(transactions);
		useStore.setState({ entities: [account, category], transactions, recurrenceTemplates: [] });
	});

	afterEach(() => {
		mock.restore();
	});

	const actions = [
		{
			name: 'deleteTransaction',
			run: () => useStore.getState().deleteTransaction('due-b'),
			cancelled: ['notif-due-b'],
		},
		{
			name: "deleteTransactionWithScope 'single'",
			run: () => useStore.getState().deleteTransactionWithScope('due-b', 'single'),
			cancelled: ['notif-due-b'],
		},
		{
			name: 'confirmTransaction',
			run: () => useStore.getState().confirmTransaction('due-b'),
			cancelled: ['notif-due-b'],
		},
		{
			name: 'confirmAllDueTransactions',
			run: () => useStore.getState().confirmAllDueTransactions(),
			cancelled: ['notif-due-a', 'notif-due-b'],
		},
		{
			name: 'replaceTransactionWithSplit',
			run: () =>
				useStore.getState().replaceTransactionWithSplit('due-b', [
					{ ...makeDueRow('split-1', 1), amount_minor: 4000, notification_id: undefined },
					{ ...makeDueRow('split-2', 1), amount_minor: 6000, notification_id: undefined },
				]),
			cancelled: ['notif-due-b'],
		},
	];

	for (const { name, run, cancelled } of actions) {
		test(`${name} keeps the rows and their reminders when the write fails`, async () => {
			const before = await db.getAllTransactions();
			const drizzle = await getDrizzleDb();
			// Only due-b aborts, so confirming all due rows fails after due-a's turn.
			for (const event of ['UPDATE', 'DELETE']) {
				drizzle.run(
					sql.raw(`CREATE TRIGGER fail_${event} BEFORE ${event} ON transactions
						WHEN OLD.id = 'due-b' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
				);
			}

			await expect(run()).rejects.toThrow();

			expect(await db.getAllTransactions()).toEqual(before);
			expect(useStore.getState().transactions).toEqual(transactions);
			expect(cancelSpy).not.toHaveBeenCalled();
		});

		test(`${name} cancels the reminders once the write commits`, async () => {
			await run();

			expect(cancelSpy.mock.calls.flat().sort()).toEqual(cancelled);
		});
	}
});
