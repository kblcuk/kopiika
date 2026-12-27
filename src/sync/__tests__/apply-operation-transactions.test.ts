import { describe, expect, test, beforeEach } from 'bun:test';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { buildRecurringTemplate } from '@/src/utils/transaction-builder';
import { civilDateToTimestamp, occurrenceId } from '@/src/utils/recurrence';
import { applyOperation } from '../apply-operation';
import { seedEntities, makeTx } from './apply-operation-fixtures';
import { TransactionValidationError } from '@/src/utils/transaction-validation';

async function seedTemplate() {
	return db.createRecurrenceTemplate(
		buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 500,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		})
	);
}

describe('applyOperation — transaction.create', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('persists the transaction and returns the stamped row', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'transaction.create', transaction: makeTx() },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		expect(result.kind).toBe('transaction.create');
		if (result.kind !== 'transaction.create') throw new Error('wrong kind');
		expect(result.created.id).toBe('tx-1');
		expect(result.created.amount_minor).toBe(1234);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'tx-1')?.amount_minor).toBe(1234);
	});

	test('defaults is_confirmed when omitted', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'transaction.create', transaction: makeTx({ is_confirmed: undefined }) },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.create') throw new Error('wrong kind');
		expect(typeof result.created.is_confirmed).toBe('boolean');
	});

	test('throws on an invalid transaction (same source and destination)', async () => {
		const entities = await seedEntities();

		expect(
			applyOperation(
				{ kind: 'transaction.create', transaction: makeTx({ to_entity_id: 'acc-1' }) },
				'local',
				{ entities, recurrenceTemplates: [] }
			)
		).rejects.toThrow(TransactionValidationError);
	});
});

describe('applyOperation — transaction.batch_create', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('persists every row and returns them stamped', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{
				kind: 'transaction.batch_create',
				transactions: [
					makeTx({ id: 'tx-a', amount_minor: 100 }),
					makeTx({ id: 'tx-b', amount_minor: 200 }),
				],
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.batch_create') throw new Error('wrong kind');
		expect(result.created.map((t) => t.id).sort()).toEqual(['tx-a', 'tx-b']);

		const all = await db.getAllTransactions();
		expect(all.filter((t) => t.id === 'tx-a' || t.id === 'tx-b')).toHaveLength(2);
	});

	test('rejects the whole batch when any row is invalid', async () => {
		const entities = await seedEntities();

		expect(
			applyOperation(
				{
					kind: 'transaction.batch_create',
					transactions: [
						makeTx({ id: 'tx-a' }),
						makeTx({ id: 'tx-b', amount_minor: -5 }),
					],
				},
				'local',
				{ entities, recurrenceTemplates: [] }
			)
		).rejects.toThrow(TransactionValidationError);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'tx-a')).toBeUndefined();
	});
});

describe('applyOperation — transaction.update', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('applies the patch and returns the stamped row', async () => {
		const entities = await seedEntities();
		const created = await db.createTransaction(makeTx({ amount_minor: 1000 }));

		const result = await applyOperation(
			{ kind: 'transaction.update', id: created.id, updates: { amount_minor: 5000 } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.update') throw new Error('wrong kind');
		expect(result.updated?.amount_minor).toBe(5000);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === created.id)?.amount_minor).toBe(5000);
	});

	test('applies a note-only patch without touching the amount', async () => {
		const entities = await seedEntities();
		const created = await db.createTransaction(makeTx({ amount_minor: 1000 }));

		const result = await applyOperation(
			{ kind: 'transaction.update', id: created.id, updates: { note: 'lunch' } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.update') throw new Error('wrong kind');
		expect(result.updated?.note).toBe('lunch');
		expect(result.updated?.amount_minor).toBe(1000);
	});

	test('returns updated:null when the transaction is unknown', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'transaction.update', id: 'missing', updates: { amount_minor: 5000 } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.update') throw new Error('wrong kind');
		expect(result.updated).toBeNull();
		expect(await db.getAllTransactions()).toHaveLength(0);
	});
});

describe('applyOperation — transaction.delete', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('removes the row from the database', async () => {
		const entities = await seedEntities();
		const created = await db.createTransaction(makeTx());

		const result = await applyOperation(
			{ kind: 'transaction.delete', id: created.id },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		expect(result.kind).toBe('transaction.delete');

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === created.id)).toBeUndefined();
	});

	// The user can move an occurrence to another date; excluding that date instead
	// of the generated slot lets backfill resurrect the occurrence.
	test('excludes the slot of a date-edited series row, not its current date', async () => {
		const entities = await seedEntities();
		const template = await seedTemplate();
		await db.createTransaction(
			makeTx({
				id: occurrenceId(template.id, '2023-11-14'),
				series_id: template.id,
				timestamp: civilDateToTimestamp('2023-11-20'),
			})
		);

		const result = await applyOperation(
			{ kind: 'transaction.delete', id: occurrenceId(template.id, '2023-11-14') },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.delete') throw new Error('wrong kind');
		const slot = civilDateToTimestamp('2023-11-14');
		expect(result.seriesExclusion).toEqual({ templateId: template.id, timestamp: slot });
		expect(await db.getExclusionsForTemplate(template.id)).toEqual([slot]);
		expect(await db.getAllTransactions()).toEqual([]);
	});

	test('returns deleted:null when the transaction is unknown', async () => {
		const result = await applyOperation(
			{ kind: 'transaction.delete', id: 'missing' },
			'local',
			{
				entities: [],
				recurrenceTemplates: [],
			}
		);

		if (result.kind !== 'transaction.delete') throw new Error('wrong kind');
		expect(result.deleted).toBeNull();
	});
});

describe('applyOperation — transaction.split', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('replaces the original with the split rows atomically', async () => {
		const entities = await seedEntities();
		await db.createTransaction(makeTx({ id: 'split-orig', amount_minor: 3000 }));

		const result = await applyOperation(
			{
				kind: 'transaction.split',
				originalId: 'split-orig',
				rows: [
					makeTx({ id: 'split-a', amount_minor: 1000 }),
					makeTx({ id: 'split-b', amount_minor: 2000 }),
				],
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.split') throw new Error('wrong kind');
		expect(result.created.map((t) => t.id).sort()).toEqual(['split-a', 'split-b']);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'split-orig')).toBeUndefined();
		expect(all.filter((t) => t.id === 'split-a' || t.id === 'split-b')).toHaveLength(2);
	});

	test('strips series_id from split children and excludes the original occurrence', async () => {
		const entities = await seedEntities();
		const template = await seedTemplate();
		const original = await db.createTransaction(
			makeTx({ id: 'split-rec', series_id: template.id })
		);

		const result = await applyOperation(
			{
				kind: 'transaction.split',
				originalId: 'split-rec',
				rows: [makeTx({ id: 'split-c', series_id: template.id })],
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.split') throw new Error('wrong kind');
		expect(result.created[0]!.series_id ?? null).toBeNull();

		const exclusions = await db.getExclusionsForTemplate(template.id);
		expect(exclusions).toContain(original.timestamp);
	});

	test('rejects the whole split when any row is invalid; original survives', async () => {
		const entities = await seedEntities();
		await db.createTransaction(makeTx({ id: 'split-bad', amount_minor: 3000 }));

		expect(
			applyOperation(
				{
					kind: 'transaction.split',
					originalId: 'split-bad',
					rows: [
						makeTx({ id: 'split-x', amount_minor: 1000 }),
						makeTx({ id: 'split-y', amount_minor: -1 }),
					],
				},
				'local',
				{ entities, recurrenceTemplates: [] }
			)
		).rejects.toThrow(TransactionValidationError);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'split-bad')).toBeDefined();
		expect(all.find((t) => t.id === 'split-x')).toBeUndefined();
	});

	test('inserts nothing when the original is unknown', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'transaction.split', originalId: 'missing', rows: [makeTx({ id: 'stray' })] },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.split') throw new Error('wrong kind');
		expect(result.original).toBeNull();
		expect(await db.getAllTransactions()).toEqual([]);
	});

	test('preserves split_id on split children', async () => {
		const entities = await seedEntities();
		await db.createTransaction(makeTx({ id: 'sp-orig', amount_minor: 3000 }));

		const result = await applyOperation(
			{
				kind: 'transaction.split',
				originalId: 'sp-orig',
				rows: [
					makeTx({ id: 'sp-a', amount_minor: 1000, split_id: 'group-1' }),
					makeTx({ id: 'sp-b', amount_minor: 2000, split_id: 'group-1' }),
				],
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.split') throw new Error('wrong kind');
		expect(result.created.map((t) => t.split_id)).toEqual(['group-1', 'group-1']);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'sp-a')?.split_id).toBe('group-1');
	});
});

describe('applyOperation — transaction.confirm', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('confirms exactly the listed ids', async () => {
		const entities = await seedEntities();
		await db.createTransaction(makeTx({ id: 'conf-a', is_confirmed: false }));
		await db.createTransaction(makeTx({ id: 'conf-b', is_confirmed: false }));

		const result = await applyOperation(
			{ kind: 'transaction.confirm', ids: ['conf-a'] },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.confirm') throw new Error('wrong kind');
		expect(result.confirmed.map((t) => t.id)).toEqual(['conf-a']);
		expect(result.confirmed[0]!.is_confirmed).toBe(true);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'conf-a')?.is_confirmed).toBe(true);
		expect(all.find((t) => t.id === 'conf-b')?.is_confirmed).toBe(false);
	});

	test('unknown ids are skipped, not errors', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'transaction.confirm', ids: ['missing'] },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'transaction.confirm') throw new Error('wrong kind');
		expect(result.confirmed).toHaveLength(0);
	});
});
