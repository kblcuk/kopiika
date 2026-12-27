import { beforeEach, describe, expect, test } from 'bun:test';
import { getTableColumns, type Table } from 'drizzle-orm';
import * as db from '@/src/db';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import { entities, recurrenceTemplates, transactions } from '@/src/db/drizzle-schema';
import type { Entity, Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { applyOperation } from '../apply-operation';
import { account, category, makeTx, seedEntities } from './apply-operation-fixtures';

// Every value differs from what the insert path would fill in on its own, so a
// column missing from an insert list comes back changed. The `$inferSelect`
// types make a new column a type error here until the fixture carries it.
const fullTransaction: typeof transactions.$inferSelect = {
	id: 'full-tx',
	from_entity_id: account.id,
	to_entity_id: category.id,
	amount_minor: 1234,
	currency: 'USD',
	timestamp: 1700000000000,
	note: 'a note',
	series_id: 'series-1',
	split_id: 'split-1',
	is_confirmed: false,
	notification_id: 'os-handle-1',
	created_at: 1700000000001,
	updated_at: 1700000000002,
};

const fullEntity: typeof entities.$inferSelect = {
	id: 'full-entity',
	type: 'account',
	name: 'Full',
	currency: 'USD',
	icon: 'wallet',
	color: '#123456',
	row: 2,
	position: 3,
	include_in_total: false,
	is_deleted: true,
	is_default: true,
	is_investment: true,
	created_at: 1700000000001,
	updated_at: 1700000000002,
};

const fullTemplate: typeof recurrenceTemplates.$inferSelect = {
	id: 'full-template',
	from_entity_id: account.id,
	to_entity_id: category.id,
	amount_minor: 1234,
	currency: 'USD',
	note: 'a note',
	rule: '{"type":"monthly"}',
	start_date: 1700000000000,
	end_date: 1800000000000,
	end_count: 7,
	is_deleted: true,
	created_at: 1700000000001,
	updated_at: 1700000000002,
};

async function importAll(data: {
	entities?: Entity[];
	transactions?: Transaction[];
	recurrenceTemplates?: RecurrenceTemplate[];
}): Promise<void> {
	await applyOperation(
		{
			kind: 'import.replace_all',
			entities: [account, category, ...(data.entities ?? [])],
			plans: [],
			transactions: data.transactions ?? [],
			recurrenceTemplates: data.recurrenceTemplates ?? [],
			marketValueSnapshots: [],
		},
		'local',
		{ entities: [], recurrenceTemplates: [] }
	);
}

describe('every insert path persists every column', () => {
	beforeEach(async () => {
		resetDrizzleDb();
		await seedEntities();
	});

	const fixtures: [string, Table, Record<string, unknown>][] = [
		['transactions', transactions, fullTransaction],
		['entities', entities, fullEntity],
		['recurrence_templates', recurrenceTemplates, fullTemplate],
	];
	test.each(fixtures)('the %s fixture sets every column', (_name, table, row) => {
		const unset = Object.keys(getTableColumns(table)).filter((column) => row[column] == null);
		expect(unset).toEqual([]);
	});

	test('createTransaction', async () => {
		await db.createTransaction(fullTransaction);
		expect(await db.getTransactionById(fullTransaction.id)).toEqual(fullTransaction);
	});

	test('createTransactionBatch', async () => {
		await db.createTransactionBatch([fullTransaction]);
		expect(await db.getTransactionById(fullTransaction.id)).toEqual(fullTransaction);
	});

	test('replaceTransactionAtomic', async () => {
		await db.createTransaction(makeTx({ id: 'replaced' }));
		await db.replaceTransactionAtomic('replaced', [fullTransaction]);
		expect(await db.getTransactionById(fullTransaction.id)).toEqual(fullTransaction);
	});

	test('import.replace_all keeps every transaction column but the OS reminder handle', async () => {
		await importAll({ transactions: [fullTransaction] });
		expect(await db.getTransactionById(fullTransaction.id)).toEqual({
			...fullTransaction,
			notification_id: null,
		});
	});

	test('createEntity', async () => {
		await db.createEntity(fullEntity);
		expect(await db.getEntityById(fullEntity.id)).toEqual(fullEntity);
	});

	test('import.replace_all entities', async () => {
		await importAll({ entities: [fullEntity] });
		expect(await db.getEntityById(fullEntity.id)).toEqual(fullEntity);
	});

	test('createRecurrenceTemplate', async () => {
		await db.createRecurrenceTemplate(fullTemplate);
		expect(await db.getRecurrenceTemplateById(fullTemplate.id)).toEqual(fullTemplate);
	});

	test('import.replace_all recurrence templates', async () => {
		await importAll({ recurrenceTemplates: [fullTemplate] });
		expect(await db.getRecurrenceTemplateById(fullTemplate.id)).toEqual(fullTemplate);
	});
});
