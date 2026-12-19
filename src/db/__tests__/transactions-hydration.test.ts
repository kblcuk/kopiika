import { describe, expect, test, beforeEach } from 'bun:test';
import type { Transaction, BalanceSeedGroup } from '@/src/types';
import {
	getAllTransactions,
	createTransaction,
	deleteTransaction,
	getTransactionsSince,
	getBalanceSeedGroups,
	getTransactionsPageAfter,
} from '../transactions';
import { resetWithTestEntities } from './transactions-seed';
import { partitionForPhase1 } from '@/src/store/hydration-seed';

describe('transactions.ts', () => {
	beforeEach(resetWithTestEntities);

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
