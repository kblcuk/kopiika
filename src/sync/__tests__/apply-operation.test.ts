import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity } from '@/src/types';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { applyOperation } from '../apply-operation';
import { account, category, seedEntities, makeTx } from './apply-operation-fixtures';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';

describe('applyOperation — entity.create / entity.update / entity.delete', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	test('entity.create persists and returns the stamped entity', async () => {
		const result = await applyOperation({ kind: 'entity.create', entity: account }, 'local', {
			entities: [],
			recurrenceTemplates: [],
		});

		if (result.kind !== 'entity.create') throw new Error('wrong kind');
		expect(result.created.id).toBe('acc-1');
		expect(await db.getEntityById('acc-1')).not.toBeNull();
	});

	test('entity.update applies the full-row update', async () => {
		await db.createEntity(account);

		const result = await applyOperation(
			{ kind: 'entity.update', entity: { ...account, name: 'Renamed' } },
			'local',
			{ entities: [account], recurrenceTemplates: [] }
		);

		if (result.kind !== 'entity.update') throw new Error('wrong kind');
		expect(result.updated.name).toBe('Renamed');
		expect((await db.getEntityById('acc-1'))?.name).toBe('Renamed');
	});

	test('entity.update with deleteMarketValueSnapshots removes the snapshots', async () => {
		const investment: Entity = { ...account, id: 'inv-1', is_investment: true };
		await db.createEntity(investment);
		await db.createMarketValueSnapshot({
			id: 'mv-1',
			entity_id: 'inv-1',
			amount_minor: 100000,
			currency: 'USD',
			date: 1700000000000,
		});

		await applyOperation(
			{
				kind: 'entity.update',
				entity: { ...investment, is_investment: false },
				options: { deleteMarketValueSnapshots: true },
			},
			'local',
			{ entities: [investment], recurrenceTemplates: [] }
		);

		expect(await db.getMarketValueSnapshots('inv-1')).toHaveLength(0);
	});

	test('entity.delete soft-deletes and returns the re-read entity list', async () => {
		await db.createEntity(account);
		await db.createEntity(category);

		const result = await applyOperation({ kind: 'entity.delete', id: 'acc-1' }, 'local', {
			entities: [account, category],
			recurrenceTemplates: [],
		});

		if (result.kind !== 'entity.delete') throw new Error('wrong kind');
		expect(result.entities).not.toBeNull();
		expect(result.entities!.find((e) => e.id === 'acc-1')?.is_deleted).toBe(true);
		expect(result.entities!.find((e) => e.id === 'cat-1')?.is_deleted).not.toBe(true);
	});

	test('entity.delete refuses the system entity and returns null', async () => {
		const result = await applyOperation(
			{ kind: 'entity.delete', id: BALANCE_ADJUSTMENT_ENTITY_ID },
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		if (result.kind !== 'entity.delete') throw new Error('wrong kind');
		expect(result.entities).toBeNull();
	});

	test('entity.delete of an already-deleted entity is a null no-op', async () => {
		const dead: Entity = { ...account, id: 'dead-1', is_deleted: true };
		await db.createEntity(dead);

		const result = await applyOperation({ kind: 'entity.delete', id: 'dead-1' }, 'local', {
			entities: [dead],
			recurrenceTemplates: [],
		});

		if (result.kind !== 'entity.delete') throw new Error('wrong kind');
		expect(result.entities).toBeNull();
	});
});

describe('applyOperation — plan.set / plan.delete', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	const plan = {
		id: 'plan-1',
		entity_id: 'cat-1',
		period: 'all-time',
		period_start: '2026-01',
		planned_amount_minor: 10000,
	};

	test('plan.set upserts and returns the stamped plan', async () => {
		const entities = await seedEntities();

		const result = await applyOperation({ kind: 'plan.set', plan }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		if (result.kind !== 'plan.set') throw new Error('wrong kind');
		expect(result.plan?.planned_amount_minor).toBe(10000);
		const all = await db.getAllPlans();
		expect(all.find((p) => p.id === 'plan-1')?.planned_amount_minor).toBe(10000);
	});

	test('plan.set for an unknown entity returns null and persists nothing', async () => {
		const result = await applyOperation(
			{ kind: 'plan.set', plan: { ...plan, entity_id: 'ghost' } },
			'local',
			{ entities: [], recurrenceTemplates: [] }
		);

		if (result.kind !== 'plan.set') throw new Error('wrong kind');
		expect(result.plan).toBeNull();
		expect(await db.getAllPlans()).toHaveLength(0);
	});

	test('plan.delete removes the row', async () => {
		const entities = await seedEntities();
		await applyOperation({ kind: 'plan.set', plan }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		const result = await applyOperation({ kind: 'plan.delete', id: 'plan-1' }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		expect(result.kind).toBe('plan.delete');
		expect(await db.getAllPlans()).toHaveLength(0);
	});
});

describe('applyOperation — reservation.set', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	const saving: Entity = {
		id: 'sav-1',
		type: 'saving',
		name: 'Vacation',
		currency: 'USD',
		row: 0,
		position: 0,
	};

	async function seedReservationEntities(): Promise<Entity[]> {
		await db.createEntity(account);
		await db.createEntity(saving);
		return [account, saving];
	}

	test('creates an account→saving transaction for a positive delta', async () => {
		const entities = await seedReservationEntities();

		const result = await applyOperation(
			{
				kind: 'reservation.set',
				accountEntityId: 'acc-1',
				savingEntityId: 'sav-1',
				desiredTotalMinor: 5000,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'reservation.set') throw new Error('wrong kind');
		expect(result.created?.from_entity_id).toBe('acc-1');
		expect(result.created?.to_entity_id).toBe('sav-1');
		expect(result.created?.amount_minor).toBe(5000);

		const all = await db.getAllTransactions();
		expect(all.find((t) => t.id === result.created!.id)?.amount_minor).toBe(5000);
	});

	test('creates a saving→account transaction when lowering the target', async () => {
		const entities = await seedReservationEntities();
		await db.createTransaction(
			makeTx({
				id: 'resv-1',
				from_entity_id: 'acc-1',
				to_entity_id: 'sav-1',
				amount_minor: 8000,
			})
		);

		const result = await applyOperation(
			{
				kind: 'reservation.set',
				accountEntityId: 'acc-1',
				savingEntityId: 'sav-1',
				desiredTotalMinor: 3000,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'reservation.set') throw new Error('wrong kind');
		expect(result.created?.from_entity_id).toBe('sav-1');
		expect(result.created?.to_entity_id).toBe('acc-1');
		expect(result.created?.amount_minor).toBe(5000);
	});

	test('is a null no-op when the target equals the current net', async () => {
		const entities = await seedReservationEntities();
		await db.createTransaction(
			makeTx({
				id: 'resv-2',
				from_entity_id: 'acc-1',
				to_entity_id: 'sav-1',
				amount_minor: 4000,
			})
		);

		const result = await applyOperation(
			{
				kind: 'reservation.set',
				accountEntityId: 'acc-1',
				savingEntityId: 'sav-1',
				desiredTotalMinor: 4000,
			},
			'local',
			{ entities, recurrenceTemplates: [] }
		);

		if (result.kind !== 'reservation.set') throw new Error('wrong kind');
		expect(result.created).toBeNull();
		expect(await db.getAllTransactions()).toHaveLength(1);
	});

	test('throws when an entity is missing', async () => {
		expect(
			applyOperation(
				{
					kind: 'reservation.set',
					accountEntityId: 'ghost',
					savingEntityId: 'sav-1',
					desiredTotalMinor: 100,
				},
				'local',
				{ entities: [], recurrenceTemplates: [] }
			)
		).rejects.toThrow('Cannot reserve with non-existent entities');
	});
});

describe('applyOperation — market_value.*', () => {
	beforeEach(() => {
		resetDrizzleDb();
	});

	const snapshot = {
		id: 'mv-op-1',
		entity_id: 'acc-1',
		amount_minor: 250000,
		date: 1700000000000,
		currency: 'USD',
	};

	async function seedInvestment(): Promise<Entity[]> {
		const investment: Entity = { ...account, is_investment: true };
		await db.createEntity(investment);
		return [investment];
	}

	test('market_value.create persists and returns the stamped snapshot', async () => {
		const entities = await seedInvestment();

		const result = await applyOperation({ kind: 'market_value.create', snapshot }, 'local', {
			entities,
			recurrenceTemplates: [],
		});

		if (result.kind !== 'market_value.create') throw new Error('wrong kind');
		expect(result.created.id).toBe('mv-op-1');
		expect(await db.getMarketValueSnapshots('acc-1')).toHaveLength(1);
	});

	test('market_value.update patches the row; unknown id returns null', async () => {
		const entities = await seedInvestment();
		await db.createMarketValueSnapshot(snapshot);

		const result = await applyOperation(
			{ kind: 'market_value.update', id: 'mv-op-1', updates: { amount_minor: 300000 } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);
		if (result.kind !== 'market_value.update') throw new Error('wrong kind');
		expect(result.updated?.amount_minor).toBe(300000);

		const missing = await applyOperation(
			{ kind: 'market_value.update', id: 'ghost', updates: { amount_minor: 1 } },
			'local',
			{ entities, recurrenceTemplates: [] }
		);
		if (missing.kind !== 'market_value.update') throw new Error('wrong kind');
		expect(missing.updated).toBeNull();
	});

	test('market_value.delete and delete_all remove rows', async () => {
		const entities = await seedInvestment();
		await db.createMarketValueSnapshot(snapshot);
		await db.createMarketValueSnapshot({ ...snapshot, id: 'mv-op-2', date: 1700100000000 });

		await applyOperation({ kind: 'market_value.delete', id: 'mv-op-1' }, 'local', {
			entities,
			recurrenceTemplates: [],
		});
		expect((await db.getMarketValueSnapshots('acc-1')).map((s) => s.id)).toEqual(['mv-op-2']);

		await applyOperation({ kind: 'market_value.delete_all', entityId: 'acc-1' }, 'local', {
			entities,
			recurrenceTemplates: [],
		});
		expect(await db.getMarketValueSnapshots('acc-1')).toHaveLength(0);
	});
});
