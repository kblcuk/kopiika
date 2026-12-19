import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Plan } from '@/src/types';
import { getPeriodRange } from '@/src/types';
import { useStore } from '../index';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('initialize', () => {
		test('should filter out orphaned plans during initialization', async () => {
			// Setup: Create entities, then manually delete one after creating its plan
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
					id: 'entity-temp',
					type: 'category',
					name: 'Temp',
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
					entity_id: 'entity-temp',
					period: 'all-time',
					period_start: '2026-01',
					planned_amount_minor: 50000,
				},
			];

			// Add data to database
			for (const entity of entities) {
				await db.createEntity(entity);
			}
			for (const plan of plans) {
				await db.upsertPlan(plan);
			}

			// Delete entity-temp (cascade deletes plan-2)
			await db.deleteEntity('entity-temp');

			await useStore.getState().initialize();

			const state = useStore.getState();
			// Should have entity-1 + soft-deleted entity-temp + system entity
			expect(state.entities).toHaveLength(3);
			expect(state.entities.find((e) => e.id === 'entity-temp')?.is_deleted).toBe(true);
			// Should filter out orphaned plan
			expect(state.plans).toHaveLength(1);
			expect(state.plans[0]!.id).toBe('plan-1');
		});

		test('should load all data when no orphaned plans exist', async () => {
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

			// Add data to database
			for (const entity of entities) {
				await db.createEntity(entity);
			}
			for (const plan of plans) {
				await db.upsertPlan(plan);
			}

			await useStore.getState().initialize();

			const state = useStore.getState();
			// Should have entity-1, entity-2 + system entity
			expect(state.entities).toHaveLength(3);
			expect(state.plans).toHaveLength(2);
			expect(state.transactions).toHaveLength(0);
		});

		test('should deduplicate concurrent initialization calls', async () => {
			const originalInfo = console.info;
			const hydrationLogs: string[] = [];
			console.info = (...args) => {
				hydrationLogs.push(args.join(' '));
			};

			try {
				await Promise.all([
					useStore.getState().initialize(),
					useStore.getState().initialize(),
				]);
			} finally {
				console.info = originalInfo;
			}

			expect(
				hydrationLogs.filter((message) => message === 'Hydrating store from database')
			).toHaveLength(1);
		});
	});

	describe('updateTransaction during phase-1 hydration', () => {
		test('edits a pre-period row that only the DB holds yet', async () => {
			const account: Entity = {
				id: 'account-1',
				type: 'account',
				name: 'Checking',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const category: Entity = {
				id: 'category-1',
				type: 'category',
				name: 'Groceries',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			useStore.setState({ currentPeriod: '2026-01' });
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}
			await db.createTransaction({
				id: 'old-tx',
				from_entity_id: 'account-1',
				to_entity_id: 'category-1',
				amount_minor: 1000,
				currency: 'USD',
				timestamp: getPeriodRange('2026-01').start - 86_400_000,
				note: null,
				is_confirmed: true,
			});

			await useStore.getState().initialize();
			// Phase 1: the confirmed pre-period row is folded into the seed.
			expect(useStore.getState().isFullyHydrated).toBe(false);
			expect(useStore.getState().transactions).toHaveLength(0);

			await useStore.getState().updateTransaction('old-tx', { note: 'edited' });
			await useStore.getState().whenFullyHydrated();

			expect((await db.getTransactionById('old-tx'))?.note).toBe('edited');
			expect(useStore.getState().transactions.find((t) => t.id === 'old-tx')?.note).toBe(
				'edited'
			);
		});
	});
});
