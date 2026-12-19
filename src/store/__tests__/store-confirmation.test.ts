import { describe, expect, test, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import * as db from '@/src/db';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Transaction confirmation', () => {
		const NOW = new Date('2026-04-15T12:00:00Z').getTime();

		const incomeEntity: Entity = {
			id: 'income-1',
			type: 'income',
			name: 'Salary',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const accountEntity: Entity = {
			id: 'account-1',
			type: 'account',
			name: 'Checking',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const categoryEntity: Entity = {
			id: 'category-1',
			type: 'category',
			name: 'Groceries',
			currency: 'USD',
			row: 0,
			position: 0,
		};

		beforeEach(async () => {
			spyOn(Date, 'now').mockReturnValue(NOW);

			const entities = [incomeEntity, accountEntity, categoryEntity];
			useStore.setState({ entities });
			for (const entity of entities) {
				await db.createEntity(entity);
			}
		});

		afterEach(() => {
			mock.restore();
		});

		test('addTransaction: past-dated transaction is confirmed', async () => {
			await useStore.getState().addTransaction({
				id: 'tx-past',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() - 86400000,
			});

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(true);
		});

		test('addTransaction: future-dated transaction is unconfirmed', async () => {
			await useStore.getState().addTransaction({
				id: 'tx-future',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() + 86400000,
			});

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(false);
		});

		test('addTransaction: explicit is_confirmed is preserved', async () => {
			await useStore.getState().addTransaction({
				id: 'tx-explicit',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() + 86400000,
				is_confirmed: true,
			});

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(true);
		});

		test('confirmTransaction: flips is_confirmed in store and DB', async () => {
			await useStore.getState().addTransaction({
				id: 'tx-unconfirmed',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() + 86400000,
			});

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(false);

			await useStore.getState().confirmTransaction('tx-unconfirmed');

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(true);

			const dbTxns = await db.getAllTransactions();
			expect(dbTxns.find((t) => t.id === 'tx-unconfirmed')?.is_confirmed).toBe(true);
		});

		test('confirmAllDueTransactions: confirms only past-due unconfirmed', async () => {
			const now = Date.now();

			// Past unconfirmed (should be confirmed)
			await db.createTransaction({
				id: 'tx-past-unconfirmed',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 5000,
				currency: 'USD',
				timestamp: now - 86400000,
				is_confirmed: false,
			});

			// Future unconfirmed (should NOT be confirmed)
			await db.createTransaction({
				id: 'tx-future-unconfirmed',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 7500,
				currency: 'USD',
				timestamp: now + 86400000,
				is_confirmed: false,
			});

			// Past confirmed (should stay confirmed)
			await db.createTransaction({
				id: 'tx-past-confirmed',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: now - 86400000,
				is_confirmed: true,
			});

			useStore.setState({
				transactions: await db.getAllTransactions(),
			});

			await useStore.getState().confirmAllDueTransactions();

			const txns = useStore.getState().transactions;
			expect(txns.find((t) => t.id === 'tx-past-unconfirmed')?.is_confirmed).toBe(true);
			expect(txns.find((t) => t.id === 'tx-future-unconfirmed')?.is_confirmed).toBe(false);
			expect(txns.find((t) => t.id === 'tx-past-confirmed')?.is_confirmed).toBe(true);
		});

		test('getEntitiesWithBalance: unconfirmed past-due excluded from actual', () => {
			const now = Date.now();
			const txns: Transaction[] = [
				{
					id: 'tx-confirmed',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 20000,
					currency: 'USD',
					timestamp: now - 86400000,
					is_confirmed: true,
				},
				{
					id: 'tx-unconfirmed',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 30000,
					currency: 'USD',
					timestamp: now - 86400000,
					is_confirmed: false,
				},
			];

			const categories = getEntitiesWithBalance(
				[accountEntity, categoryEntity],
				[],
				txns,
				'2026-04',
				'category'
			);

			// Only the confirmed 200 should be in actual
			expect(categories[0]!.actual).toBe(20000);
			// The unconfirmed 300 should be in unconfirmed
			expect(categories[0]!.unconfirmed).toBe(30000);
		});

		test('updateTransaction: editing future tx date to past keeps is_confirmed false', async () => {
			// Create a future-dated transaction (auto-unconfirmed)
			await useStore.getState().addTransaction({
				id: 'tx-future-edit',
				from_entity_id: 'income-1',
				to_entity_id: 'account-1',
				amount_minor: 10000,
				currency: 'USD',
				timestamp: Date.now() + 86400000,
			});

			expect(useStore.getState().transactions[0]!.is_confirmed).toBe(false);

			// Edit the date to the past — is_confirmed should stay false (needs manual confirm)
			await useStore.getState().updateTransaction('tx-future-edit', {
				timestamp: Date.now() - 86400000,
			});

			const tx = useStore.getState().transactions.find((t) => t.id === 'tx-future-edit');
			expect(tx?.is_confirmed).toBe(false);
			expect(tx?.timestamp).toBeLessThan(Date.now());
		});

		// Due-ness is a civil-day predicate, so an unconfirmed occurrence dated LATER
		// TODAY is `unconfirmed`, not `upcoming`. NOW is pinned by this describe's
		// beforeEach, so the "later today" fixture can't drift.
		test('getEntitiesWithBalance: unconfirmed later today counts as unconfirmed, not upcoming', () => {
			const nowLocal = new Date(NOW);
			// The last minute of the current LOCAL civil day: still ahead of NOW in
			// every timezone, but the same civil date, which is what `isDue` compares.
			const laterToday = new Date(
				nowLocal.getFullYear(),
				nowLocal.getMonth(),
				nowLocal.getDate(),
				23,
				59,
				0,
				0
			).getTime();
			expect(laterToday).toBeGreaterThan(NOW);

			const txns: Transaction[] = [
				{
					id: 'tx-later-today',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 12500,
					currency: 'USD',
					timestamp: laterToday,
					is_confirmed: false,
				},
			];

			const categories = getEntitiesWithBalance(
				[accountEntity, categoryEntity],
				[],
				txns,
				'2026-04',
				'category'
			);

			expect(categories[0]!.unconfirmed).toBe(12500);
			expect(categories[0]!.upcoming).toBe(0);
			expect(categories[0]!.actual).toBe(0);
		});

		test('getEntitiesWithBalance: future unconfirmed stays in upcoming, not unconfirmed', () => {
			const now = Date.now();
			const futureTimestamp = now + 86400000 * 7;
			const futureDate = new Date(futureTimestamp);
			const period = `${futureDate.getFullYear()}-${String(futureDate.getMonth() + 1).padStart(2, '0')}`;
			const txns: Transaction[] = [
				{
					id: 'tx-future',
					from_entity_id: 'account-1',
					to_entity_id: 'category-1',
					amount_minor: 15000,
					currency: 'USD',
					timestamp: futureTimestamp,
					is_confirmed: false,
				},
			];

			const categories = getEntitiesWithBalance(
				[accountEntity, categoryEntity],
				[],
				txns,
				period,
				'category'
			);

			expect(categories[0]!.actual).toBe(0);
			expect(categories[0]!.upcoming).toBe(15000);
			expect(categories[0]!.unconfirmed).toBe(0);
		});
	});
});
