import { describe, expect, test, beforeEach } from 'bun:test';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { buildRecurringTemplate } from '@/src/utils/transaction-builder';
import { applyOperation } from '../apply-operation';
import { seedEntities, makeTx } from './apply-operation-fixtures';
import { TransactionValidationError } from '@/src/utils/transaction-validation';

describe('applyOperation — recurrence.exclude', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('records an exclusion for the series', async () => {
		await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 500,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});
		await db.createRecurrenceTemplate(template);

		const result = await applyOperation(
			{ kind: 'recurrence.exclude', seriesId: template.id, timestamp: 1702600000000 },
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		expect(result.kind).toBe('recurrence.exclude');
		expect(await db.getExclusionsForTemplate(template.id)).toContain(1702600000000);
	});
});

describe('applyOperation — recurrence.create', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('persists the template and returns it stamped', async () => {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 900,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});

		const result = await applyOperation({ kind: 'recurrence.create', template }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		if (result.kind !== 'recurrence.create') throw new Error('wrong kind');
		expect(result.created.id).toBe(template.id);
		expect(await db.getRecurrenceTemplateById(template.id)).not.toBeNull();
	});

	test('rejects a template whose entities are invalid', async () => {
		const template = buildRecurringTemplate({
			from_entity_id: 'ghost-from',
			to_entity_id: 'ghost-to',
			amount_minor: 900,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});

		expect(
			applyOperation({ kind: 'recurrence.create', template }, 'local', {
				entities: [],
				recurrenceTemplates: [],
			})
		).rejects.toThrow(TransactionValidationError);
	});
});

describe('applyOperation — recurrence.update_future', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	async function seedSeries() {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 500,
			currency: 'USD',
			timestamp: 1700000000000,
			rule: { type: 'monthly' },
		});
		await db.createRecurrenceTemplate(template);
		await db.createTransaction(
			makeTx({ id: 'occ-past', series_id: template.id, timestamp: 1697000000000 })
		);
		await db.createTransaction(
			makeTx({ id: 'occ-anchor', series_id: template.id, timestamp: 1700000000000 })
		);
		await db.createTransaction(
			makeTx({ id: 'occ-future', series_id: template.id, timestamp: 1702600000000 })
		);
		return { entities, template };
	}

	test('updates the template and rows from the anchor onward; past rows untouched', async () => {
		const { entities, template } = await seedSeries();
		const fullTemplate = { ...template, exclusions: [] };

		const result = await applyOperation(
			{
				kind: 'recurrence.update_future',
				anchorId: 'occ-anchor',
				updates: { amount_minor: 999 },
			},
			'local',
			{
				entities,
				recurrenceTemplates: [fullTemplate],
			}
		);

		if (result.kind !== 'recurrence.update_future') throw new Error('wrong kind');
		expect(result.template?.amount_minor).toBe(999);
		expect(result.transactions.map((t) => t.id).sort()).toEqual(['occ-anchor', 'occ-future']);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'occ-past')?.amount_minor).toBe(1234);
		expect(all.find((t) => t.id === 'occ-anchor')?.amount_minor).toBe(999);
		expect(all.find((t) => t.id === 'occ-future')?.amount_minor).toBe(999);
	});

	test('orphaned series (template gone) still updates the rows, template null', async () => {
		const { entities } = await seedSeries();

		const result = await applyOperation(
			{
				kind: 'recurrence.update_future',
				anchorId: 'occ-anchor',
				updates: { amount_minor: 777 },
			},
			'local',
			{
				entities,
				recurrenceTemplates: [], // template not in ctx → treated as orphan
			}
		);

		if (result.kind !== 'recurrence.update_future') throw new Error('wrong kind');
		expect(result.template).toBeNull();
		expect(result.transactions.map((t) => t.id).sort()).toEqual(['occ-anchor', 'occ-future']);
	});

	test('unknown anchor is a no-op result', async () => {
		const entities = await seedEntities();

		const result = await applyOperation(
			{ kind: 'recurrence.update_future', anchorId: 'missing', updates: { note: 'x' } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'recurrence.update_future') throw new Error('wrong kind');
		expect(result.template).toBeNull();
		expect(result.transactions).toHaveLength(0);
	});
});

describe('applyOperation — recurrence.delete_future', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	async function seedSeries() {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 500,
			currency: 'USD',
			timestamp: 1697000000000,
			rule: { type: 'monthly' },
		});
		await db.createRecurrenceTemplate(template);
		const past = await db.createTransaction(
			makeTx({ id: 'del-past', series_id: template.id, timestamp: 1697000000000 })
		);
		const anchor = await db.createTransaction(
			makeTx({ id: 'del-anchor', series_id: template.id, timestamp: 1700000000000 })
		);
		return { entities, template, past, anchor };
	}

	test('clamps end_date to the last remaining occurrence when some remain', async () => {
		const { entities, past, anchor } = await seedSeries();

		const result = await applyOperation(
			{
				kind: 'recurrence.delete_future',
				anchorId: anchor.id,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'recurrence.delete_future') throw new Error('wrong kind');
		expect(result.deleted.map((t) => t.id)).toEqual(['del-anchor']);
		expect(result.template?.end_date).toBe(past.timestamp);
		expect(result.template?.is_deleted).not.toBe(true);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'del-anchor')).toBeUndefined();
		expect(all.find((t) => t.id === 'del-past')).toBeDefined();
	});

	test('soft-deletes the template when nothing remains', async () => {
		const { entities, past } = await seedSeries();

		const result = await applyOperation(
			{
				kind: 'recurrence.delete_future',
				anchorId: past.id,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'recurrence.delete_future') throw new Error('wrong kind');
		expect(result.template?.is_deleted).toBe(true);
		expect(await db.getAllTransactions()).toHaveLength(0);
	});

	test('deletes nothing when the anchor is unknown', async () => {
		const entities = await seedEntities();
		await db.createTransaction(makeTx({ id: 'bystander' }));

		const result = await applyOperation(
			{ kind: 'recurrence.delete_future', anchorId: 'missing' },
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'recurrence.delete_future') throw new Error('wrong kind');
		expect(result.deleted).toEqual([]);
		expect(await db.getAllTransactions()).toHaveLength(1);
	});
});

describe('applyOperation — recurrence.deactivate', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('deletes future rows and unconditionally soft-deletes the template', async () => {
		const entities = await seedEntities();
		const template = buildRecurringTemplate({
			from_entity_id: 'acc-1',
			to_entity_id: 'cat-1',
			amount_minor: 500,
			currency: 'USD',
			timestamp: 1697000000000,
			rule: { type: 'monthly' },
		});
		await db.createRecurrenceTemplate(template);
		await db.createTransaction(
			makeTx({ id: 'deact-past', series_id: template.id, timestamp: 1697000000000 })
		);
		await db.createTransaction(
			makeTx({ id: 'deact-future', series_id: template.id, timestamp: 1700000000000 })
		);

		const result = await applyOperation(
			{
				kind: 'recurrence.deactivate',
				seriesIds: [template.id],
				fromTimestamp: 1699000000000,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'recurrence.deactivate') throw new Error('wrong kind');
		// Unconditional soft-delete even though a past row remains — this is what
		// distinguishes deactivate from delete_future.
		expect(result.templates).toMatchObject([{ id: template.id, is_deleted: true }]);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === 'deact-past')).toBeDefined();
		expect(all.find((t) => t.id === 'deact-future')).toBeUndefined();
	});
});
