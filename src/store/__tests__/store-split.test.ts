import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { useStore } from '../index';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('replaceTransactionWithSplit', () => {
		const seedAccountCategory = async (): Promise<void> => {
			const entities: Entity[] = [
				{
					id: 'acct-1',
					type: 'account',
					name: 'Main',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'cat-1',
					type: 'category',
					name: 'Food',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'cat-2',
					type: 'category',
					name: 'Drinks',
					currency: 'USD',
					row: 0,
					position: 1,
				},
			];
			for (const e of entities) await db.createEntity(e);
			useStore.setState({ entities });
		};

		test('replaces the original with N new rows in the store and DB', async () => {
			await seedAccountCategory();
			const ts = Date.now();
			const original: Transaction = {
				id: 'orig',
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 2000,
				currency: 'USD',
				timestamp: ts,
				note: 'lunch',
			};
			await db.createTransaction(original);
			useStore.setState({ transactions: [original] });

			const children: Transaction[] = [
				{
					id: 'c1',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-1',
					amount_minor: 1200,
					currency: 'USD',
					timestamp: ts,
					note: 'lunch',
				},
				{
					id: 'c2',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-2',
					amount_minor: 800,
					currency: 'USD',
					timestamp: ts,
					note: 'lunch',
				},
			];

			await useStore.getState().replaceTransactionWithSplit('orig', children);

			const ids = new Set(useStore.getState().transactions.map((t) => t.id));
			expect(ids.has('orig')).toBe(false);
			expect(ids.has('c1')).toBe(true);
			expect(ids.has('c2')).toBe(true);

			const dbIds = new Set((await db.getAllTransactions()).map((t) => t.id));
			expect(dbIds.has('orig')).toBe(false);
			expect(dbIds.has('c1')).toBe(true);
			expect(dbIds.has('c2')).toBe(true);
		});

		test('does not error when the original has a notification_id (notification path runs)', async () => {
			// Mirrors the existing deleteTransaction tests: the codebase does not spy on
			// cancelNotification (Bun's ESM bindings make it unreliable to patch the
			// store's already-bound import). We assert the happy-path behavior — the
			// action completes and the original is removed — when notification_id is
			// present, exercising the cancellation branch without mocking it.
			await seedAccountCategory();

			const ts = Date.now() + 7 * 86_400_000; // future, so it's unconfirmed
			const original: Transaction = {
				id: 'orig-n',
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 3000,
				currency: 'USD',
				timestamp: ts,
				is_confirmed: false,
				notification_id: 'sys-notif-1',
			};
			await db.createTransaction(original);
			useStore.setState({ transactions: [original] });

			const children: Transaction[] = [
				{
					id: 'cn1',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-1',
					amount_minor: 1800,
					currency: 'USD',
					timestamp: ts,
				},
				{
					id: 'cn2',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-2',
					amount_minor: 1200,
					currency: 'USD',
					timestamp: ts,
				},
			];

			await expect(
				useStore.getState().replaceTransactionWithSplit('orig-n', children)
			).resolves.toBeUndefined();

			const ids = new Set(useStore.getState().transactions.map((t) => t.id));
			expect(ids.has('orig-n')).toBe(false);
			expect(ids.has('cn1')).toBe(true);
			expect(ids.has('cn2')).toBe(true);
		});

		test('adds an exclusion to the recurrence template when the original has series_id', async () => {
			await seedAccountCategory();

			const templateId = 'tmpl-split';
			const template = {
				id: templateId,
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 2500,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: 1_000_000,
				end_date: null,
				end_count: null,
				created_at: 0,
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				recurrenceTemplates: [{ ...template, exclusions: [], is_deleted: false }],
			});

			const occurrenceTs = 1_500_000;
			const original: Transaction = {
				id: 'rec-1',
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: occurrenceTs,
				series_id: templateId,
			};
			await db.createTransaction(original);
			useStore.setState({ transactions: [original] });

			const children: Transaction[] = [
				{
					id: 'rs1',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-1',
					amount_minor: 1500,
					currency: 'USD',
					timestamp: occurrenceTs,
					series_id: templateId, // caller mistakenly passed series_id; action must strip it
				},
				{
					id: 'rs2',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-2',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: occurrenceTs,
					series_id: templateId, // caller mistakenly passed series_id; action must strip it
				},
			];

			await useStore.getState().replaceTransactionWithSplit('rec-1', children);

			const tmplFromState = useStore
				.getState()
				.recurrenceTemplates.find((t) => t.id === templateId);
			expect(tmplFromState).toBeTruthy();
			expect(tmplFromState!.exclusions ?? []).toContain(occurrenceTs);

			// Children should not inherit series_id (DB normalises to null;
			// the action sets it to undefined before insert — either is "no
			// series" semantically).
			const newChildren = useStore
				.getState()
				.transactions.filter((t) => t.id === 'rs1' || t.id === 'rs2');
			for (const c of newChildren) {
				expect(c.series_id == null).toBe(true);
			}
		});

		test('splits an orphaned occurrence whose template is gone', async () => {
			await seedAccountCategory();

			// A recurring occurrence whose template no longer exists (series_id has
			// no FK — e.g. an export/import round-trip dropped the template). The
			// split must still succeed instead of failing with "template not found".
			const occurrenceTs = Date.now();
			const original: Transaction = {
				id: 'orphan-split',
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: occurrenceTs,
				series_id: 'ghost-template',
			};
			await db.createTransaction(original);
			useStore.setState({ transactions: [original], recurrenceTemplates: [] });

			const children: Transaction[] = [
				{
					id: 'os1',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-1',
					amount_minor: 1500,
					currency: 'USD',
					timestamp: occurrenceTs,
				},
				{
					id: 'os2',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-2',
					amount_minor: 1000,
					currency: 'USD',
					timestamp: occurrenceTs,
				},
			];

			await useStore.getState().replaceTransactionWithSplit('orphan-split', children);

			const ids = new Set(useStore.getState().transactions.map((t) => t.id));
			expect(ids.has('orphan-split')).toBe(false);
			expect(ids.has('os1')).toBe(true);
			expect(ids.has('os2')).toBe(true);
			expect((await db.getAllTransactions()).map((t) => t.id)).not.toContain('orphan-split');
		});

		test('warns and no-ops when called for a non-existent transaction', async () => {
			await seedAccountCategory();
			const before = useStore.getState().transactions.length;
			await useStore.getState().replaceTransactionWithSplit('does-not-exist', [
				{
					id: 'noop-1',
					from_entity_id: 'acct-1',
					to_entity_id: 'cat-1',
					amount_minor: 100,
					currency: 'USD',
					timestamp: Date.now(),
				},
			]);
			expect(useStore.getState().transactions.length).toBe(before);
		});

		test('warns and no-ops when rows is empty', async () => {
			await seedAccountCategory();
			const ts = Date.now();
			const original: Transaction = {
				id: 'orig-empty',
				from_entity_id: 'acct-1',
				to_entity_id: 'cat-1',
				amount_minor: 500,
				currency: 'USD',
				timestamp: ts,
			};
			await db.createTransaction(original);
			useStore.setState({ transactions: [original] });

			await useStore.getState().replaceTransactionWithSplit('orig-empty', []);

			// Original survives (no-op), state unchanged.
			const ids = new Set(useStore.getState().transactions.map((t) => t.id));
			expect(ids.has('orig-empty')).toBe(true);
		});
	});
});
