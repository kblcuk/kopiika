import { describe, expect, test, beforeEach } from 'bun:test';
import type { Transaction } from '@/src/types';
import {
	getAllTransactions,
	createTransaction,
	deleteTransaction,
	getTransactionsBySeriesId,
	updateTransactionsBySeriesFuture,
	createTransactionBatch,
	replaceTransactionAtomic,
} from '../transactions';
import { resetWithTestEntities } from './transactions-seed';

describe('transactions.ts', () => {
	beforeEach(resetWithTestEntities);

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
});
