import { describe, expect, test, beforeEach } from 'bun:test';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { buildRecurringTemplate } from '@/src/utils/transaction-builder';
import { applyOperation } from '../apply-operation';
import { account, category, seedEntities, makeTx } from './apply-operation-fixtures';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';

describe('applyOperation — import.replace_all', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('replaces the whole dataset atomically and returns the re-read state', async () => {
		// Pre-existing data that must vanish.
		await db.createEntity({ ...account, id: 'old-acc' });
		await db.createTransaction(
			makeTx({ id: 'old-tx', from_entity_id: 'old-acc', to_entity_id: 'old-acc' })
		);

		const result = await applyOperation(
			{
				kind: 'import.replace_all',
				entities: [account, category],
				plans: [
					{
						id: 'imp-plan',
						entity_id: 'cat-1',
						period: 'all-time',
						period_start: '2026-01',
						planned_amount_minor: 7000,
					},
				],
				transactions: [makeTx({ id: 'imp-tx' })],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			},
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		if (result.kind !== 'import.replace_all') throw new Error('wrong kind');
		expect(result.entities.map((e) => e.id).sort()).toEqual(['acc-1', 'cat-1']);
		expect(result.plans.map((p) => p.id)).toEqual(['imp-plan']);
		expect(result.transactions.map((t) => t.id)).toEqual(['imp-tx']);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'old-tx')).toBeUndefined();
		expect(all.find((t) => t.id === 'imp-tx')).toBeDefined();
	});

	test('preserves split_id on restored transactions (KII-146)', async () => {
		// A CSV restore must not silently un-split a split. This handler has its
		// own inline insert with an explicit column list; omitting `split_id`
		// there writes NULL, and migration 0024 cannot recover it (it runs at
		// schema upgrade, not on import). The bank's single total line would then
		// come back `new` and default-selected, re-adding a charge already held.
		const result = await applyOperation(
			{
				kind: 'import.replace_all',
				entities: [account, category],
				plans: [],
				transactions: [
					makeTx({ id: 'leg-a', amount_minor: 6000, split_id: 'sp-1' }),
					makeTx({ id: 'leg-b', amount_minor: 4000, split_id: 'sp-1' }),
					makeTx({ id: 'solo', amount_minor: 500 }),
				],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			},
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		if (result.kind !== 'import.replace_all') throw new Error('wrong kind');

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'leg-a')?.split_id).toBe('sp-1');
		expect(all.find((t) => t.id === 'leg-b')?.split_id).toBe('sp-1');
		expect(all.find((t) => t.id === 'solo')?.split_id ?? null).toBeNull();
	});

	test('defaults a missing is_confirmed like the other insert sites (KII-175)', async () => {
		// Explicit values win; a missing flag falls back to `defaultIsConfirmed`,
		// not a blanket `true` that would confirm a row dated a later day.
		const nextWeek = Date.now() + 7 * 86_400_000;
		await applyOperation(
			{
				kind: 'import.replace_all',
				entities: [account, category],
				plans: [],
				transactions: [
					makeTx({ id: 'past-unset', is_confirmed: undefined }),
					makeTx({ id: 'future-unset', timestamp: nextWeek, is_confirmed: undefined }),
					makeTx({ id: 'future-true', timestamp: nextWeek, is_confirmed: true }),
					makeTx({ id: 'past-false', is_confirmed: false }),
				],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			},
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'past-unset')?.is_confirmed).toBe(true);
		expect(all.find((t) => t.id === 'future-unset')?.is_confirmed).toBe(false);
		expect(all.find((t) => t.id === 'future-true')?.is_confirmed).toBe(true);
		expect(all.find((t) => t.id === 'past-false')?.is_confirmed).toBe(false);
	});
});

describe('applyOperation — currency.set_all', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('relabels entities and transactions without touching amounts', async () => {
		const entities = await seedEntities();
		await applyOperation({ kind: 'transaction.create', transaction: makeTx() }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		const result = await applyOperation(
			{ kind: 'currency.set_all', currency: 'JPY' },
			'local',
			{
				entities,
				recurrenceTemplates: [],
			}
		);

		expect(result.kind).toBe('currency.set_all');
		if (result.kind !== 'currency.set_all') throw new Error('wrong kind');
		// The system balance-adjustment entity is seeded by migration
		// 0001_add-balance-adjustment.sql, so it is present alongside acc-1/cat-1;
		// scope the assertion to the entities this test created.
		expect(
			result.entities
				.filter((e) => e.id === 'acc-1' || e.id === 'cat-1')
				.map((e) => e.currency)
		).toEqual(['JPY', 'JPY']);
		expect(result.transactions.map((t) => t.currency)).toEqual(['JPY']);

		// Relabel, never convert: the stored minor-unit integer is untouched.
		expect(result.transactions.find((t) => t.id === 'tx-1')?.amount_minor).toBe(1234);

		const persisted = await db.getAllTransactions();
		expect(persisted.find((t) => t.id === 'tx-1')?.currency).toBe('JPY');
		expect(persisted.find((t) => t.id === 'tx-1')?.amount_minor).toBe(1234);
	});

	test('relabels recurrence templates', async () => {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 5000,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});
		await applyOperation({ kind: 'recurrence.create', template }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		const result = await applyOperation(
			{ kind: 'currency.set_all', currency: 'GBP' },
			'local',
			{
				entities,
				recurrenceTemplates: [template],
			}
		);

		if (result.kind !== 'currency.set_all') throw new Error('wrong kind');
		expect(result.recurrenceTemplates.map((t) => t.currency)).toEqual(['GBP']);
		expect(result.recurrenceTemplates[0]?.amount_minor).toBe(5000);
	});

	test('relabels market value snapshots', async () => {
		const entities = await seedEntities();
		await applyOperation(
			{
				kind: 'market_value.create',
				snapshot: {
					id: 'mv-1',
					entity_id: 'acc-1',
					amount_minor: 999,
					currency: 'USD',
					date: 1700000000000,
				},
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		const result = await applyOperation(
			{ kind: 'currency.set_all', currency: 'CHF' },
			'local',
			{
				entities,
				recurrenceTemplates: [],
			}
		);

		if (result.kind !== 'currency.set_all') throw new Error('wrong kind');
		expect(result.marketValueSnapshots.map((s) => s.currency)).toEqual(['CHF']);
		expect(result.marketValueSnapshots[0]?.amount_minor).toBe(999);
	});

	test('is idempotent — applying the same currency twice is a no-op', async () => {
		const entities = await seedEntities();
		const ctx = { entities, recurrenceTemplates: [] };

		await applyOperation({ kind: 'currency.set_all', currency: 'SEK' }, 'local', ctx);
		const second = await applyOperation(
			{ kind: 'currency.set_all', currency: 'SEK' },
			'local',
			ctx
		);

		if (second.kind !== 'currency.set_all') throw new Error('wrong kind');
		expect(second.entities.every((e) => e.currency === 'SEK')).toBe(true);
	});

	test('relabels the balance-adjustment system entity too', async () => {
		// Migration 0001_add-balance-adjustment.sql seeds this system entity on
		// every fresh DB, so it already exists — no need (and no ability, it
		// would violate the id's uniqueness) to create it here.
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'currency.set_all', currency: 'GBP' },
			'local',
			{
				entities,
				recurrenceTemplates: [],
			}
		);

		if (result.kind !== 'currency.set_all') throw new Error('wrong kind');
		const system = result.entities.find((e) => e.id === BALANCE_ADJUSTMENT_ENTITY_ID);
		expect(system?.currency).toBe('GBP');
	});

	test('preserves recurrence exclusions across a relabel', async () => {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 5000,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});
		await applyOperation({ kind: 'recurrence.create', template }, 'local', {
			entities,
			recurrenceTemplates: [],
		});
		await applyOperation(
			{ kind: 'recurrence.exclude', seriesId: template.id, timestamp: 1700000000000 },
			'local',
			{ entities, recurrenceTemplates: [template] }
		);

		const result = await applyOperation(
			{ kind: 'currency.set_all', currency: 'GBP' },
			'local',
			{
				entities,
				recurrenceTemplates: [template],
			}
		);

		if (result.kind !== 'currency.set_all') throw new Error('wrong kind');
		expect(result.recurrenceTemplates[0]?.exclusions).toEqual([1700000000000]);
	});
});
