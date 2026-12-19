import { describe, expect, test, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import type { Transaction } from '@/src/types';
import { useStore } from '../index';
import { sql } from 'drizzle-orm';
import { getDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import * as notifications from '@/src/services/notifications';
import { makeEntity, resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Untested store actions', () => {
		test('updateTransactionWithScope updates recurrence template and future transactions only', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const template: RecurrenceTemplate = {
				id: 'series-1',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				note: 'Original',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-01').getTime(),
				created_at: Date.now(),
			};
			const transactions: Transaction[] = [
				{
					id: 'series-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'series-tx-2',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-02-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'series-tx-3',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-03-01').getTime(),
					series_id: template.id,
				},
			];

			await db.createRecurrenceTemplate(template);
			await db.createTransactionBatch(transactions);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions,
				recurrenceTemplates: [template],
				marketValueSnapshots: [],
			});

			await useStore
				.getState()
				.updateTransactionWithScope(
					'series-tx-2',
					{ amount_minor: 25000, note: 'Updated future' },
					'future'
				);

			const dbSeries = await db.getTransactionsBySeriesId(template.id);
			expect(dbSeries.find((tx) => tx.id === 'series-tx-1')).toMatchObject({
				amount_minor: 10000,
				note: null,
			});
			expect(dbSeries.find((tx) => tx.id === 'series-tx-2')).toMatchObject({
				amount_minor: 25000,
				note: 'Updated future',
			});
			expect(dbSeries.find((tx) => tx.id === 'series-tx-3')).toMatchObject({
				amount_minor: 25000,
				note: 'Updated future',
			});

			const updatedTemplate = await db.getRecurrenceTemplateById(template.id);
			expect(updatedTemplate).toMatchObject({ amount_minor: 25000, note: 'Updated future' });
		});

		test('updateTransactionWithScope future preserves existing in-memory exclusions', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const excludedTimestamp = new Date('2026-02-01').getTime();
			const template: RecurrenceTemplate = {
				id: 'series-future-edit-preserve-exclusions',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-01').getTime(),
				created_at: Date.now(),
			};
			const transactions: Transaction[] = [
				{
					id: 'preserve-edit-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'preserve-edit-tx-3',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-03-01').getTime(),
					series_id: template.id,
				},
			];

			await db.createRecurrenceTemplate(template);
			await db.addExclusion(template.id, excludedTimestamp);
			await db.createTransactionBatch(transactions);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions,
				recurrenceTemplates: [{ ...template, exclusions: [excludedTimestamp] }],
				marketValueSnapshots: [],
			});

			await useStore
				.getState()
				.updateTransactionWithScope(
					'preserve-edit-tx-3',
					{ amount_minor: 25000 },
					'future'
				);

			expect(
				useStore.getState().recurrenceTemplates.find((item) => item.id === template.id)
					?.exclusions
			).toEqual([excludedTimestamp]);
		});

		test('updateTransactionWithScope future still applies to the rows when the template is gone', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Two materialized occurrences sharing an orphaned series_id (the template
			// row no longer exists — series_id has no FK, e.g. after an import dropped
			// the template). "Update all future" must still write to the surviving
			// occurrences instead of silently no-opping. Mirrors the delete/split
			// orphan tolerance fixed in this branch.
			const earlier: Transaction = {
				id: 'orphan-update-1',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-01').getTime(),
				series_id: 'ghost-template',
			};
			const later: Transaction = {
				id: 'orphan-update-2',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-02-01').getTime(),
				series_id: 'ghost-template',
			};
			await db.createTransactionBatch([earlier, later]);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [earlier, later],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			await useStore
				.getState()
				.updateTransactionWithScope('orphan-update-2', { amount_minor: 25000 }, 'future');

			const dbSeries = await db.getTransactionsBySeriesId('ghost-template');
			// The earlier occurrence is untouched…
			expect(dbSeries.find((t) => t.id === 'orphan-update-1')).toMatchObject({
				amount_minor: 10000,
			});
			// …the selected one and onward are updated.
			expect(dbSeries.find((t) => t.id === 'orphan-update-2')).toMatchObject({
				amount_minor: 25000,
			});
			// Store mirror agrees with the DB.
			const storeLater = useStore
				.getState()
				.transactions.find((t) => t.id === 'orphan-update-2');
			expect(storeLater?.amount_minor).toBe(25000);
		});

		test('deactivateTemplatesForEntity removes future occurrences and soft-deletes affected templates', async () => {
			const now = new Date('2026-01-15').getTime();
			spyOn(Date, 'now').mockReturnValue(now);

			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const template: RecurrenceTemplate = {
				id: 'series-4',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-01').getTime(),
				created_at: now,
			};
			const transactions: Transaction[] = [
				{
					id: 'deactivate-past',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'deactivate-future',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-02-01').getTime(),
					series_id: template.id,
					notification_id: 'notif-deactivate-future',
				},
			];

			await db.createRecurrenceTemplate(template);
			await db.createTransactionBatch(transactions);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions,
				recurrenceTemplates: [template],
				marketValueSnapshots: [],
			});

			const cancelSpy = spyOn(notifications, 'cancelNotification');

			await useStore.getState().deactivateTemplatesForEntity(account.id);

			expect((await db.getTransactionsBySeriesId(template.id)).map((tx) => tx.id)).toEqual([
				'deactivate-past',
			]);
			expect(await db.getRecurrenceTemplateById(template.id)).toMatchObject({
				is_deleted: true,
			});
			expect(useStore.getState().transactions.map((tx) => tx.id)).toEqual([
				'deactivate-past',
			]);
			expect(cancelSpy).toHaveBeenCalledWith('notif-deactivate-future');

			mock.restore();
		});

		// A failed DB write must leave the DB and the store in agreement,
		// and must not cancel the reminders of rows that survive the rollback.
		describe('when the recurrence write fails', () => {
			const now = new Date('2026-01-15').getTime();
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			const makeTemplate = (id: string): RecurrenceTemplate => ({
				id,
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-01').getTime(),
				created_at: now,
				is_deleted: false,
			});
			const makeOccurrence = (seriesId: string, date: string): Transaction => ({
				id: `${seriesId}-${date}`,
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date(date).getTime(),
				series_id: seriesId,
				notification_id: `notif-${seriesId}-${date}`,
			});

			// Two series, so the entity path has a "first one succeeds, second one
			// fails" order. The trigger aborts only the second template's write.
			const templates = [makeTemplate('series-a'), makeTemplate('series-b')];
			const transactions = templates.flatMap((t) => [
				makeOccurrence(t.id, '2026-01-01'),
				makeOccurrence(t.id, '2026-02-01'),
				makeOccurrence(t.id, '2026-03-01'),
			]);
			let cancelSpy: ReturnType<typeof spyOn>;

			beforeEach(async () => {
				spyOn(Date, 'now').mockReturnValue(now);
				cancelSpy = spyOn(notifications, 'cancelNotification');
				for (const entity of [account, category]) {
					await db.createEntity(entity);
				}
				for (const template of templates) {
					await db.createRecurrenceTemplate(template);
				}
				await db.createTransactionBatch(transactions);
				useStore.setState({
					entities: [account, category],
					plans: [],
					transactions,
					recurrenceTemplates: templates,
					marketValueSnapshots: [],
				});
				const drizzle = await getDrizzleDb();
				drizzle.run(
					sql.raw(`CREATE TRIGGER fail_retire BEFORE UPDATE ON recurrence_templates
						WHEN NEW.id = 'series-b' BEGIN SELECT RAISE(ABORT, 'boom'); END`)
				);
			});

			afterEach(() => {
				mock.restore();
			});

			const expectNothingChanged = async () => {
				const dbIds = (await db.getAllTransactions()).map((t) => t.id).sort();
				expect(dbIds).toEqual(transactions.map((t) => t.id).sort());
				expect((await db.getAllRecurrenceTemplates()).map((t) => t.id).sort()).toEqual([
					'series-a',
					'series-b',
				]);
				expect(useStore.getState().transactions).toEqual(transactions);
				expect(useStore.getState().recurrenceTemplates).toEqual(templates);
				expect(cancelSpy).not.toHaveBeenCalled();
			};

			test('deactivateTemplatesForEntity rolls back every series', async () => {
				await expect(
					useStore.getState().deactivateTemplatesForEntity(account.id)
				).rejects.toThrow();
				await expectNothingChanged();
			});

			test("deleteTransactionWithScope 'future' keeps the rows and their reminders", async () => {
				await expect(
					useStore.getState().deleteTransactionWithScope('series-b-2026-02-01', 'future')
				).rejects.toThrow();
				await expectNothingChanged();
			});
		});
	});
});
