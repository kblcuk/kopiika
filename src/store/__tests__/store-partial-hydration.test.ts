import { describe, expect, test, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import type { Transaction } from '@/src/types';
import { useStore } from '../index';
import * as db from '@/src/db';
import * as notifications from '@/src/services/notifications';
import { makeEntity, resetStoreForTest } from './store-test-setup';

// Between hydration phases the store lacks confirmed pre-period rows. An action
// on such a row must still reach the DB instead of silently doing nothing.
describe('actions on a row the store has not loaded yet', () => {
	const account = makeEntity('account-1', 'account');
	const category = makeEntity('category-1', 'category');
	const makeRow = (id: string, overrides: Partial<Transaction> = {}): Transaction => ({
		id,
		from_entity_id: account.id,
		to_entity_id: category.id,
		amount_minor: 10000,
		currency: 'USD',
		timestamp: new Date('2025-06-15T12:00:00Z').getTime(),
		is_confirmed: true,
		...overrides,
	});
	let cancelSpy: ReturnType<typeof spyOn>;

	beforeEach(async () => {
		await resetStoreForTest();
		cancelSpy = spyOn(notifications, 'cancelNotification');
		for (const entity of [account, category]) {
			await db.createEntity(entity);
		}
		await db.createTransactionBatch([
			makeRow('unloaded', { notification_id: 'notif-unloaded' }),
			makeRow('bystander'),
		]);
		useStore.setState({ entities: [account, category], recurrenceTemplates: [] });
	});

	afterEach(() => {
		mock.restore();
	});

	for (const scope of ['single', 'future'] as const) {
		test(`updateTransactionWithScope '${scope}' updates only that row`, async () => {
			await useStore
				.getState()
				.updateTransactionWithScope('unloaded', { amount_minor: 777 }, scope);

			expect((await db.getTransactionById('unloaded'))?.amount_minor).toBe(777);
			expect((await db.getTransactionById('bystander'))?.amount_minor).toBe(10000);
		});

		test(`deleteTransactionWithScope '${scope}' deletes only that row and cancels its reminder`, async () => {
			await useStore.getState().deleteTransactionWithScope('unloaded', scope);

			expect(await db.getTransactionById('unloaded')).toBeNull();
			expect(await db.getTransactionById('bystander')).not.toBeNull();
			expect(cancelSpy.mock.calls).toEqual([['notif-unloaded']]);
		});
	}

	test('replaceTransactionWithSplit replaces the row and cancels its reminder', async () => {
		await useStore
			.getState()
			.replaceTransactionWithSplit('unloaded', [
				makeRow('part-1', { amount_minor: 4000 }),
				makeRow('part-2', { amount_minor: 6000 }),
			]);

		expect((await db.getAllTransactions()).map((t) => t.id).sort()).toEqual([
			'bystander',
			'part-1',
			'part-2',
		]);
		expect(cancelSpy.mock.calls).toEqual([['notif-unloaded']]);
	});
});
