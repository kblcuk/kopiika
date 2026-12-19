import { describe, expect, test, beforeEach } from 'bun:test';
import type { Transaction } from '@/src/types';
import { useStore, _resetBackfillThrottleForTests } from '../index';
import * as db from '@/src/db';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { deriveVirtualOccurrences } from '@/src/utils/recurrence-derivation';
import { toCivilDate } from '@/src/utils/recurrence';
import { makeEntity, resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Untested store actions', () => {
		test('deleteTransactionWithScope future truncates the series from the selected occurrence', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const template: RecurrenceTemplate = {
				id: 'series-2',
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
					id: 'truncate-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'truncate-tx-2',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-02-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'truncate-tx-3',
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

			await useStore.getState().deleteTransactionWithScope('truncate-tx-2', 'future');

			expect((await db.getTransactionsBySeriesId(template.id)).map((tx) => tx.id)).toEqual([
				'truncate-tx-1',
			]);
			expect(await db.getRecurrenceTemplateById(template.id)).toMatchObject({
				end_date: new Date('2026-01-01').getTime(),
				is_deleted: false,
			});
		});

		test('deleteTransactionWithScope future preserves existing in-memory exclusions when truncating', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const excludedTimestamp = new Date('2026-02-01').getTime();
			const template: RecurrenceTemplate = {
				id: 'series-future-delete-preserve-exclusions',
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
					id: 'preserve-delete-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'preserve-delete-tx-3',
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

			await useStore.getState().deleteTransactionWithScope('preserve-delete-tx-3', 'future');

			expect(
				useStore.getState().recurrenceTemplates.find((item) => item.id === template.id)
					?.exclusions
			).toEqual([excludedTimestamp]);
		});

		test('deleteTransactionWithScope single removes one occurrence and appends an exclusion', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const deletedTimestamp = new Date('2026-02-01').getTime();
			const template: RecurrenceTemplate = {
				id: 'series-single-delete',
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
					id: 'single-delete-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'single-delete-tx-2',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: deletedTimestamp,
					series_id: template.id,
				},
				{
					id: 'single-delete-tx-3',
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

			await useStore.getState().deleteTransactionWithScope('single-delete-tx-2', 'single');

			expect((await db.getTransactionsBySeriesId(template.id)).map((tx) => tx.id)).toEqual([
				'single-delete-tx-1',
				'single-delete-tx-3',
			]);
			expect(useStore.getState().transactions.map((tx) => tx.id)).toEqual([
				'single-delete-tx-1',
				'single-delete-tx-3',
			]);

			// DB-side: read from the normalized exclusions table.
			expect(await db.getExclusionsForTemplate(template.id)).toEqual([deletedTimestamp]);
			// In-memory: the store keeps exclusions on each template as number[].
			expect(
				useStore.getState().recurrenceTemplates.find((item) => item.id === template.id)
					?.exclusions ?? []
			).toEqual([deletedTimestamp]);
		});

		test('deleting a single occurrence whose template is gone still removes the row', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// A recurring occurrence whose series template no longer exists.
			// series_id has no FK constraint, so this orphaned state is representable
			// (e.g. after a partial import or template removal). The row shows up in
			// "Needs Confirmation" (is_confirmed: false, past-due) and the user swipes
			// to delete it.
			const orphan: Transaction = {
				id: 'orphan-occurrence',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() - 86_400_000,
				series_id: 'ghost-template',
				is_confirmed: false,
			};
			await db.createTransaction(orphan);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [orphan],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			// Deleting a single occurrence must succeed even though the template is
			// missing — there is no series left to resurrect it, so the exclusion is
			// moot. Today this rejects with "recurrence template ghost-template not
			// found", which surfaces as the "Could not delete" alert.
			await useStore.getState().deleteTransactionWithScope('orphan-occurrence', 'single');

			expect(useStore.getState().transactions.map((t) => t.id)).not.toContain(
				'orphan-occurrence'
			);
			expect((await db.getAllTransactions()).map((t) => t.id)).not.toContain(
				'orphan-occurrence'
			);
		});

		test('deleting future occurrences whose template is gone removes the rows and no-ops the soft-delete', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Two materialized occurrences sharing an orphaned series_id (template
			// row gone). "Delete this and all future" must remove the selected row
			// and the later one; deleteSeriesFuture finds no template row to retire,
			// so it returns null and the state map is a no-op rather than throwing.
			const earlier: Transaction = {
				id: 'orphan-future-1',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-01').getTime(),
				series_id: 'ghost-template',
			};
			const later: Transaction = {
				id: 'orphan-future-2',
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

			await useStore.getState().deleteTransactionWithScope('orphan-future-1', 'future');

			const remainingIds = useStore.getState().transactions.map((t) => t.id);
			expect(remainingIds).not.toContain('orphan-future-1');
			expect(remainingIds).not.toContain('orphan-future-2');
			expect((await db.getTransactionsBySeriesId('ghost-template')).map((t) => t.id)).toEqual(
				[]
			);
		});

		test('deleting a single future (virtual) occurrence removes it from the derived list and it stays gone', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			// Anchor everything to "now" so the derivation produces *future* virtual
			// occurrences (future occurrences are derived, never materialized).
			const now = Date.now();
			const DAY = 86_400_000;
			const template: RecurrenceTemplate = {
				id: 'series-virtual-delete',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 10000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: now - 2 * DAY,
				created_at: now,
				exclusions: [],
			};
			await db.createRecurrenceTemplate(template);

			useStore.setState({
				entities: [account, category],
				plans: [],
				transactions: [],
				recurrenceTemplates: [{ ...template }],
				marketValueSnapshots: [],
			});

			const rangeStart = now;
			const rangeEnd = now + 7 * DAY;
			const deriveForState = () => {
				const tmpl = useStore.getState().recurrenceTemplates;
				const exclusionsByTemplate = new Map(
					tmpl.map((t) => [t.id, new Set((t.exclusions ?? []).map(toCivilDate))])
				);
				return deriveVirtualOccurrences(
					tmpl,
					exclusionsByTemplate,
					useStore.getState().transactions,
					rangeStart,
					rangeEnd,
					now
				);
			};

			const before = deriveForState();
			// Pick the occurrence three days out — the one the user swipes to delete.
			const target = before.find(
				(o) => toCivilDate(o.timestamp) === toCivilDate(now + 3 * DAY)
			);
			expect(target).toBeDefined();
			expect(target!.isVirtual).toBe(true);

			// This is exactly what the row/modal delete handler does for a virtual
			// occurrence with scope 'single': record an exclusion, no row to delete.
			await useStore.getState().excludeOccurrence(target!);

			const after = deriveForState();
			const targetCivil = toCivilDate(now + 3 * DAY);
			// The deleted occurrence must be gone…
			expect(after.map((o) => toCivilDate(o.timestamp))).not.toContain(targetCivil);
			// …and its neighbours must survive.
			expect(after.map((o) => toCivilDate(o.timestamp))).toContain(
				toCivilDate(now + 2 * DAY)
			);
			expect(after.map((o) => toCivilDate(o.timestamp))).toContain(
				toCivilDate(now + 4 * DAY)
			);
			// Exactly one fewer occurrence than before.
			expect(after.length).toBe(before.length - 1);

			// And the exclusion is durably recorded in the DB (survives a reload).
			expect(await db.getExclusionsForTemplate(template.id)).toContain(target!.timestamp);
		});

		test('deleting a single past-due (materialized) occurrence is not resurrected by a later backfill', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}
			// The shared beforeEach does not reset recurrenceTemplates, so clear it
			// here to keep this series the only template in the store.
			useStore.setState({
				entities: [account, category],
				transactions: [],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			const now = Date.now();
			const DAY = 86_400_000;
			// Daily series starting 5 days ago → backfill materializes the past-due
			// occurrences as unconfirmed rows (the ones shown in the list).
			await useStore.getState().addRecurringTransaction(
				{
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: now - 5 * DAY,
				},
				{ rule: { type: 'daily' } }
			);

			const templates = useStore.getState().recurrenceTemplates;
			expect(templates).toHaveLength(1);
			const seriesId = templates[0]!.id;
			const materialized = useStore
				.getState()
				.transactions.filter((t) => t.series_id === seriesId);
			// Sanity: backfill created the past-due rows.
			expect(materialized.length).toBeGreaterThanOrEqual(3);

			// Delete a specific past-due occurrence — the one three days before now,
			// which the daily series (started 5 days ago) definitely materialized.
			// Pin by civil date rather than sort index so reordering can't silently
			// retarget the test.
			const targetCivilDay = toCivilDate(now - 3 * DAY);
			const target = materialized.find((t) => toCivilDate(t.timestamp) === targetCivilDay);
			expect(target).toBeDefined();
			expect(target!.isVirtual).toBeFalsy();
			const targetCivil = toCivilDate(target!.timestamp);
			await useStore.getState().deleteTransactionWithScope(target!.id, 'single');

			// Gone from the store and the DB right after delete.
			expect(useStore.getState().transactions.map((t) => t.id)).not.toContain(target!.id);
			expect((await db.getTransactionsBySeriesId(seriesId)).map((t) => t.id)).not.toContain(
				target!.id
			);

			// Now force another backfill (simulates an app foreground). The deleted
			// occurrence must NOT come back.
			_resetBackfillThrottleForTests();
			// backfillRecurringIfStale no-ops unless isFullyHydrated; the
			// shared beforeEach now resets it to false, so it must be set here for
			// this call to actually run instead of passing vacuously.
			useStore.setState({ isFullyHydrated: true });
			await useStore.getState().backfillRecurringIfStale();

			const afterCivilDates = (await db.getTransactionsBySeriesId(seriesId)).map((t) =>
				toCivilDate(t.timestamp)
			);
			expect(afterCivilDates).not.toContain(targetCivil);
		});

		test('deleteTransactionWithScope future soft-deletes the template when no occurrences remain', async () => {
			const account = makeEntity('account-1', 'account');
			const category = makeEntity('category-1', 'category');
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}

			const template: RecurrenceTemplate = {
				id: 'series-3',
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
					id: 'delete-all-tx-1',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-01-01').getTime(),
					series_id: template.id,
				},
				{
					id: 'delete-all-tx-2',
					from_entity_id: account.id,
					to_entity_id: category.id,
					amount_minor: 10000,
					currency: 'USD',
					timestamp: new Date('2026-02-01').getTime(),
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

			await useStore.getState().deleteTransactionWithScope('delete-all-tx-1', 'future');

			expect(await db.getTransactionsBySeriesId(template.id)).toEqual([]);
			expect(await db.getRecurrenceTemplateById(template.id)).toMatchObject({
				is_deleted: true,
			});
		});
	});
});
