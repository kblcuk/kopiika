import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Plan, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { resetDrizzleDb } from '@/src/db/drizzle-client';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('setPlan', () => {
		test('should prevent setting plan for non-existent entity', async () => {
			const plan: Plan = {
				id: 'plan-1',
				entity_id: 'non-existent-entity',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 100000,
			};

			await useStore.getState().setPlan(plan);

			const state = useStore.getState();
			expect(state.plans).toHaveLength(0);

			// Verify it wasn't written to database
			const dbPlan = await db.getPlanForEntity('non-existent-entity', '2026-01');
			expect(dbPlan).toBeNull();
		});

		test('should allow setting plan for existing entity', async () => {
			const entity: Entity = {
				id: 'entity-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			useStore.setState({ entities: [entity] });
			await db.createEntity(entity);

			const plan: Plan = {
				id: 'plan-1',
				entity_id: 'entity-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 100000,
			};

			await useStore.getState().setPlan(plan);

			const state = useStore.getState();
			expect(state.plans).toHaveLength(1);
			expect(state.plans[0]).toMatchObject(plan);

			// Verify it was written to database
			const dbPlan = await db.getPlanForEntity('entity-1', '2026-01');
			expect(dbPlan).toMatchObject(plan);
		});

		test('should update existing plan', async () => {
			const entity: Entity = {
				id: 'entity-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};

			const plan: Plan = {
				id: 'plan-1',
				entity_id: 'entity-1',
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 100000,
			};

			useStore.setState({ entities: [entity], plans: [plan] });
			await db.createEntity(entity);
			await db.upsertPlan(plan);

			const updatedPlan: Plan = {
				...plan,
				planned_amount_minor: 200000,
			};

			await useStore.getState().setPlan(updatedPlan);

			const state = useStore.getState();
			expect(state.plans).toHaveLength(1);
			expect(state.plans[0]!.planned_amount_minor).toBe(200000);

			// Verify it was updated in database
			const dbPlan = await db.getPlanForEntity('entity-1', '2026-01');
			expect(dbPlan?.planned_amount_minor).toBe(200000);
		});
	});

	describe('addTransaction', () => {
		test('should reject transaction with non-existent from_entity', async () => {
			useStore.setState({
				entities: [
					{
						id: 'entity-1',
						type: 'account',
						name: 'Checking',
						currency: 'USD',
						row: 0,
						position: 0,
					},
				],
			});

			const transaction: Transaction = {
				id: 'tx-1',
				from_entity_id: 'non-existent',
				to_entity_id: 'entity-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			await expect(useStore.getState().addTransaction(transaction)).rejects.toMatchObject({
				name: 'TransactionValidationError',
				code: 'MISSING_FROM',
			});

			expect(useStore.getState().transactions).toHaveLength(0);
			expect(await db.getAllTransactions()).toHaveLength(0);
		});

		test('should reject transaction with non-existent to_entity', async () => {
			useStore.setState({
				entities: [
					{
						id: 'entity-1',
						type: 'account',
						name: 'Checking',
						currency: 'USD',
						row: 0,
						position: 0,
					},
				],
			});

			const transaction: Transaction = {
				id: 'tx-1',
				from_entity_id: 'entity-1',
				to_entity_id: 'non-existent',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			await expect(useStore.getState().addTransaction(transaction)).rejects.toMatchObject({
				name: 'TransactionValidationError',
				code: 'MISSING_TO',
			});

			expect(useStore.getState().transactions).toHaveLength(0);
			expect(await db.getAllTransactions()).toHaveLength(0);
		});

		test('should allow transaction between existing entities', async () => {
			const entities: Entity[] = [
				{
					id: 'entity-1',
					type: 'income',
					name: 'Salary',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'entity-2',
					type: 'account',
					name: 'Checking',
					currency: 'USD',
					row: 0,
					position: 0,
				},
			];

			useStore.setState({ entities });
			for (const entity of entities) {
				await db.createEntity(entity);
			}

			const transaction: Transaction = {
				id: 'tx-1',
				from_entity_id: 'entity-1',
				to_entity_id: 'entity-2',
				amount_minor: 500000,
				currency: 'USD',
				timestamp: Date.now(),
			};

			await useStore.getState().addTransaction(transaction);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(1);
			expect(state.transactions[0]).toMatchObject(transaction);
			expect(state.transactions[0]!.is_confirmed).toBe(true);

			// Verify it was written to database
			const dbTransactions = await db.getAllTransactions();
			expect(dbTransactions).toHaveLength(1);
			expect(dbTransactions[0]).toMatchObject(transaction);
		});
	});

	describe('deleteEntity', () => {
		test('should remove entity and its plans from store', async () => {
			const entities: Entity[] = [
				{
					id: 'entity-1',
					type: 'account',
					name: 'Checking',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'entity-2',
					type: 'category',
					name: 'Groceries',
					currency: 'USD',
					row: 0,
					position: 0,
				},
			];

			const plans: Plan[] = [
				{
					id: 'plan-1',
					entity_id: 'entity-1',
					period: 'all-time',
					period_start: '2026-01',
					planned_amount_minor: 100000,
				},
				{
					id: 'plan-2',
					entity_id: 'entity-2',
					period: 'all-time',
					period_start: '2026-01',
					planned_amount_minor: 50000,
				},
			];

			useStore.setState({ entities, plans });
			for (const entity of entities) {
				await db.createEntity(entity);
			}
			for (const plan of plans) {
				await db.upsertPlan(plan);
			}

			await useStore.getState().deleteEntity('entity-1');

			const state = useStore.getState();
			expect(state.entities).toHaveLength(3);
			expect(state.entities.find((e) => e.id === 'entity-2')).toBeTruthy();
			expect(state.entities.find((e) => e.id === 'entity-1')?.is_deleted).toBe(true);
			expect(state.plans).toHaveLength(1);
			expect(state.plans[0]!.id).toBe('plan-2');

			// Verify it was soft-deleted in the database
			const dbEntity = await db.getEntityById('entity-1');
			expect(dbEntity?.is_deleted).toBe(true);
			const dbPlan = await db.getPlanForEntity('entity-1', '2026-01');
			expect(dbPlan).toBeNull();
		});

		test('should preserve transactions when deleting an entity with history', async () => {
			const income: Entity = {
				id: 'income-1',
				type: 'income',
				name: 'Salary',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			const transaction: Transaction = {
				id: 'tx-1',
				from_entity_id: income.id,
				to_entity_id: account.id,
				amount_minor: 10000,
				currency: 'USD',
				timestamp: new Date('2026-01-15').getTime(),
			};

			useStore.setState({ entities: [income, account], transactions: [transaction] });
			await db.createEntity(income);
			await db.createEntity(account);
			await db.createTransaction(transaction);

			await useStore.getState().deleteEntity(account.id);

			const state = useStore.getState();
			expect(state.transactions).toHaveLength(1);
			expect(state.transactions[0]!.to_entity_id).toBe(account.id);
			expect(state.entities.find((e) => e.id === account.id)?.is_deleted).toBe(true);
		});
	});

	describe('Investment Accounts', () => {
		const investmentAccount: Entity = {
			id: 'inv-account',
			type: 'account',
			name: 'Brokerage',
			currency: 'USD',
			row: 0,
			position: 0,
			is_investment: true,
		};

		const normalAccount: Entity = {
			id: 'norm-account',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			row: 0,
			position: 0,
			is_investment: false,
		};

		test('getEntitiesWithBalance includes latestMarketValue for investment accounts', () => {
			const snapshots = [
				{
					id: 'snap-1',
					entity_id: 'inv-account',
					amount_minor: 500000,
					currency: 'USD',
					date: new Date('2026-01-01').getTime(),
				},
				{
					id: 'snap-2',
					entity_id: 'inv-account',
					amount_minor: 750000,
					currency: 'USD',
					date: new Date('2026-02-01').getTime(),
				},
			];

			const result = getEntitiesWithBalance(
				[investmentAccount, normalAccount],
				[],
				[],
				'2026-01',
				{ marketValueSnapshots: snapshots }
			).account;

			const inv = result.find((e) => e.id === 'inv-account');
			const norm = result.find((e) => e.id === 'norm-account');

			expect(inv?.latestMarketValue).toBe(750000);
			expect(norm?.latestMarketValue).toBeNull();
		});

		test('getEntitiesWithBalance returns null latestMarketValue when no snapshots', () => {
			const result = getEntitiesWithBalance([investmentAccount], [], [], '2026-01', {
				marketValueSnapshots: [],
			}).account;

			expect(result[0]!.latestMarketValue).toBeNull();
		});

		test('getEntitiesWithBalance ignores snapshots for non-investment accounts', () => {
			const snapshots = [
				{
					id: 'snap-1',
					entity_id: 'norm-account',
					amount_minor: 999900,
					currency: 'USD',
					date: new Date('2026-01-01').getTime(),
				},
			];

			const result = getEntitiesWithBalance([normalAccount], [], [], '2026-01', {
				marketValueSnapshots: snapshots,
			}).account;

			expect(result[0]!.latestMarketValue).toBeNull();
		});

		test('store actions manage market value snapshots', async () => {
			resetDrizzleDb();
			await db.createEntity(investmentAccount);

			const snapshot = {
				id: 'snap-1',
				entity_id: 'inv-account',
				amount_minor: 300000,
				currency: 'USD',
				date: Date.now(),
			};

			await useStore.getState().addMarketValueSnapshot(snapshot);
			expect(useStore.getState().marketValueSnapshots).toContainEqual(
				expect.objectContaining(snapshot)
			);

			await useStore.getState().updateMarketValueSnapshot('snap-1', { amount_minor: 350000 });
			expect(
				useStore.getState().marketValueSnapshots.find((s) => s.id === 'snap-1')
					?.amount_minor
			).toBe(350000);

			await useStore.getState().deleteMarketValueSnapshot('snap-1');
			expect(
				useStore.getState().marketValueSnapshots.find((s) => s.id === 'snap-1')
			).toBeUndefined();
		});
	});

	test('addEntity persists the entity and mirrors it into state', async () => {
		await useStore.getState().addEntity({
			id: 'char-add-1',
			type: 'account',
			name: 'Char Add',
			currency: 'EUR',
			row: 0,
			position: 0,
		});

		const inState = useStore.getState().entities.find((e) => e.id === 'char-add-1');
		expect(inState?.name).toBe('Char Add');
		expect(inState?.currency).toBe('EUR');

		const inDb = await db.getEntityById('char-add-1');
		expect(inDb?.name).toBe('Char Add');
	});

	test('updateEntity persists changes and mirrors the stamped row into state', async () => {
		await db.createEntity({
			id: 'char-upd-1',
			type: 'category',
			name: 'Before',
			currency: 'USD',
			row: 0,
			position: 0,
		});
		await useStore.getState().initialize();

		const current = useStore.getState().entities.find((e) => e.id === 'char-upd-1')!;
		await useStore.getState().updateEntity({ ...current, name: 'After', color: '#ff0000' });

		const inState = useStore.getState().entities.find((e) => e.id === 'char-upd-1');
		expect(inState?.name).toBe('After');
		expect(inState?.color).toBe('#ff0000');

		const inDb = await db.getEntityById('char-upd-1');
		expect(inDb?.name).toBe('After');
	});

	test('deletePlan removes the plan from state and DB', async () => {
		await db.createEntity({
			id: 'char-plan-ent',
			type: 'category',
			name: 'Plan Holder',
			currency: 'USD',
			row: 0,
			position: 0,
		});
		await useStore.getState().initialize();
		await useStore.getState().setPlan({
			id: 'char-plan-1',
			entity_id: 'char-plan-ent',
			period: 'all-time',
			period_start: '2026-01',
			planned_amount_minor: 5000,
		});

		await useStore.getState().deletePlan('char-plan-1');

		expect(useStore.getState().plans.find((p) => p.id === 'char-plan-1')).toBeUndefined();
		const allPlans = await db.getAllPlans();
		expect(allPlans.find((p) => p.id === 'char-plan-1')).toBeUndefined();
	});
});
