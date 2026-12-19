import { describe, expect, test, beforeEach, spyOn } from 'bun:test';
import type { Plan, Transaction, MarketValueSnapshot } from '@/src/types';
import { useStore } from '../index';
import * as db from '@/src/db';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import * as notifications from '@/src/services/notifications';
import {
	getScheduledReminderKey,
	setRemindersEnabled,
	setScheduledReminderKey,
} from '@/src/utils/app-prefs';
import { makeEntity, resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('Untested store actions', () => {
		test('replaceAllData swaps imported data and clears recurrence templates', async () => {
			const oldAccount = makeEntity('old-account', 'account');
			const oldCategory = makeEntity('old-category', 'category', { position: 1 });
			const oldPlan: Plan = {
				id: 'old-plan',
				entity_id: oldCategory.id,
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 10000,
			};
			const oldTransaction: Transaction = {
				id: 'old-tx',
				from_entity_id: oldAccount.id,
				to_entity_id: oldCategory.id,
				amount_minor: 4000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			};
			const oldTemplate: RecurrenceTemplate = {
				id: 'old-series',
				from_entity_id: oldAccount.id,
				to_entity_id: oldCategory.id,
				amount_minor: 4000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-10').getTime(),
				created_at: Date.now(),
			};

			for (const entity of [oldAccount, oldCategory]) {
				await db.createEntity(entity);
			}
			await db.upsertPlan(oldPlan);
			await db.createTransaction(oldTransaction);
			await db.createRecurrenceTemplate(oldTemplate);

			const importedAccount = makeEntity('import-account', 'account');
			const importedCategory = makeEntity('import-category', 'category', { position: 1 });
			const importedEntities = [importedAccount, importedCategory];
			const importedPlans: Plan[] = [
				{
					id: 'import-plan',
					entity_id: importedCategory.id,
					period: 'all-time',
					period_start: '2026-02',
					planned_amount_minor: 25000,
				},
			];
			const importedTransactions: Transaction[] = [
				{
					id: 'import-tx',
					from_entity_id: importedAccount.id,
					to_entity_id: importedCategory.id,
					amount_minor: 7500,
					currency: 'USD',
					timestamp: new Date('2026-02-03').getTime(),
				},
			];
			const importedSnapshots: MarketValueSnapshot[] = [
				{
					id: 'import-snapshot',
					entity_id: importedAccount.id,
					amount_minor: 150000,
					currency: 'USD',
					date: new Date('2026-02-05').getTime(),
				},
			];

			await useStore
				.getState()
				.replaceAllData(
					importedEntities,
					importedPlans,
					importedTransactions,
					[],
					importedSnapshots
				);

			const state = useStore.getState();
			expect(state.entities.map((entity) => entity.id)).toEqual([
				'import-account',
				'import-category',
			]);
			expect(state.plans).toMatchObject(importedPlans);
			expect(state.transactions).toHaveLength(1);
			expect(state.transactions[0]).toMatchObject(importedTransactions[0]!);
			expect(state.marketValueSnapshots).toMatchObject(importedSnapshots);
			expect(state.recurrenceTemplates).toEqual([]);

			expect((await db.getAllEntities()).map((entity) => entity.id)).toEqual([
				'import-account',
				'import-category',
			]);
			expect(await db.getAllRecurrenceTemplates()).toEqual([]);
		});

		// The "Reset All Data" settings action wipes via replaceAllData with empty
		// payloads, then re-hydrates. Guards the whole reset contract: every table
		// is emptied and only the system balance-adjustment entity comes back.
		test('replaceAllData with empty payloads wipes every table for a data reset', async () => {
			const account = makeEntity('reset-account', 'account');
			const category = makeEntity('reset-category', 'category', { position: 1 });
			for (const entity of [account, category]) {
				await db.createEntity(entity);
			}
			await db.upsertPlan({
				id: 'reset-plan',
				entity_id: category.id,
				period: 'all-time',
				period_start: '2026-01',
				planned_amount_minor: 10000,
			});
			await db.createTransaction({
				id: 'reset-tx',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 4000,
				currency: 'USD',
				timestamp: new Date('2026-01-10').getTime(),
			});
			await db.createRecurrenceTemplate({
				id: 'reset-series',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 4000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: new Date('2026-01-10').getTime(),
				created_at: Date.now(),
			});
			await db.addExclusion('reset-series', new Date('2026-02-10').getTime());
			await db.createMarketValueSnapshot({
				id: 'reset-snapshot',
				entity_id: account.id,
				amount_minor: 150000,
				currency: 'USD',
				date: new Date('2026-01-15').getTime(),
			});

			await useStore.getState().replaceAllData([], [], [], [], []);

			expect(await db.getAllEntities()).toEqual([]);
			expect(await db.getAllPlans()).toEqual([]);
			expect(await db.getAllTransactions()).toEqual([]);
			expect(await db.getAllRecurrenceTemplates()).toEqual([]);
			expect(await db.getAllMarketValueSnapshots()).toEqual([]);
			expect([...(await db.getAllExclusionsByTemplate()).keys()]).toEqual([]);

			const wiped = useStore.getState();
			expect(wiped.entities).toEqual([]);
			expect(wiped.plans).toEqual([]);
			expect(wiped.transactions).toEqual([]);
			expect(wiped.recurrenceTemplates).toEqual([]);
			expect(wiped.marketValueSnapshots).toEqual([]);

			// Re-hydration restores the system entity the wipe removed.
			await useStore.getState().initialize();
			expect(useStore.getState().entities.map((entity) => entity.id)).toEqual([
				BALANCE_ADJUSTMENT_ENTITY_ID,
			]);
		});

		// The wiped transactions carry scheduled notification ids, so the wipe has
		// to cancel them — "Reset All Data" relies on this happening in the store
		// rather than at the settings call site.
		test('replaceAllData cancels scheduled notifications and clears the badge', async () => {
			const cancelSpy = spyOn(notifications, 'cancelAllNotifications');
			const badgeSpy = spyOn(notifications, 'updateBadgeCount');

			try {
				await useStore.getState().replaceAllData([], [], [], [], []);

				expect(cancelSpy).toHaveBeenCalled();
				expect(badgeSpy).toHaveBeenCalledWith(0);
			} finally {
				cancelSpy.mockRestore();
				badgeSpy.mockRestore();
			}
		});

		// Derivation skips occurrences that are due and nothing else
		// materializes them here — `initialize` already stamped the civil-day
		// throttle, so a later `backfillRecurringIfStale()` short-circuits. Without
		// the backfill in `replaceAllData`, an imported occurrence dated today
		// exists in neither the virtual set nor the row set until a cold start.
		test('replaceAllData materializes due occurrences of imported templates', async () => {
			const account = makeEntity('imp-account', 'account');
			const category = makeEntity('imp-category', 'category', { position: 1 });
			// Daily series starting two days before the pinned instant: Aug 8, 9 and
			// 10 are all due, Aug 10 being "today" — the case that regressed.
			const start = new Date(2026, 7, 8, 15, 42, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'imp-series',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 4000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
				exclusions: [],
			};

			const dateSpy = spyOn(Date, 'now').mockReturnValue(
				new Date(2026, 7, 10, 9, 0, 0, 0).getTime()
			);
			try {
				await useStore
					.getState()
					.replaceAllData([account, category], [], [], [template], []);

				expect(
					useStore
						.getState()
						.transactions.map((t) => t.id)
						.sort()
				).toEqual([
					'imp-series:2026-08-08',
					'imp-series:2026-08-09',
					'imp-series:2026-08-10',
				]);
				expect(await db.getTransactionsBySeriesId('imp-series')).toHaveLength(3);
			} finally {
				dateSpy.mockRestore();
			}
		});

		// `replaceAllData` clears the reminder fingerprint BEFORE cancelling, so a
		// re-import of identical data cannot compare equal to the stored key and
		// short-circuit — the OS schedule has just been emptied, and short-circuiting
		// would leave the user with no reminders at all.
		test('re-importing identical data still schedules the reminders it cancelled', async () => {
			const account = makeEntity('reimport-account', 'account');
			const category = makeEntity('reimport-category', 'category', { position: 1 });
			// Noon three days out: a later civil day in every timezone, so the row is
			// upcoming and unconfirmed — exactly what earns a reminder.
			const d = new Date(Date.now() + 3 * 86_400_000);
			const upcoming = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0);
			const transaction: Transaction = {
				id: 'reimport-tx',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 7500,
				currency: 'USD',
				timestamp: upcoming.getTime(),
				is_confirmed: false,
			};
			const payload = () =>
				useStore.getState().replaceAllData([account, category], [], [transaction], [], []);

			const scheduleSpy = spyOn(notifications, 'scheduleTransactionNotification');
			await setRemindersEnabled(true);
			try {
				await payload();
				expect(scheduleSpy).toHaveBeenCalledTimes(1);
				expect(await getScheduledReminderKey()).not.toBeNull();
				scheduleSpy.mockClear();

				await payload();

				expect(scheduleSpy).toHaveBeenCalledTimes(1);
				expect(scheduleSpy.mock.calls[0]![0]).toMatchObject({
					transactionId: 'reimport-tx',
				});
			} finally {
				await setRemindersEnabled(false);
				await setScheduledReminderKey(null);
				scheduleSpy.mockRestore();
			}
		});

		test('reorderEntitiesByIds persists drag-and-drop row and position changes', async () => {
			const category1 = makeEntity('cat-1', 'category', { row: 0, position: 0 });
			const category2 = makeEntity('cat-2', 'category', { row: 1, position: 0 });
			const category3 = makeEntity('cat-3', 'category', { row: 0, position: 1 });

			for (const entity of [category1, category2, category3]) {
				await db.createEntity(entity);
			}

			useStore.setState({
				entities: [category1, category2, category3],
				plans: [],
				transactions: [],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			await useStore
				.getState()
				.reorderEntitiesByIds('category', ['cat-3', 'cat-1', 'cat-2'], 2);

			const state = useStore.getState();
			expect(state.entities.find((entity) => entity.id === 'cat-3')).toMatchObject({
				row: 0,
				position: 0,
			});
			expect(state.entities.find((entity) => entity.id === 'cat-1')).toMatchObject({
				row: 1,
				position: 0,
			});
			expect(state.entities.find((entity) => entity.id === 'cat-2')).toMatchObject({
				row: 0,
				position: 1,
			});

			const dbEntities = await db.getEntitiesByType('category');
			expect(dbEntities.find((entity) => entity.id === 'cat-3')).toMatchObject({
				row: 0,
				position: 0,
			});
			expect(dbEntities.find((entity) => entity.id === 'cat-1')).toMatchObject({
				row: 1,
				position: 0,
			});
			expect(dbEntities.find((entity) => entity.id === 'cat-2')).toMatchObject({
				row: 0,
				position: 1,
			});
		});

		test('updateEntityWithOptions deletes related market value snapshots from store and DB', async () => {
			const investment = makeEntity('investment-1', 'account', { is_investment: true });
			const other = makeEntity('investment-2', 'account', {
				is_investment: true,
				position: 1,
			});
			const updatedInvestment = { ...investment, name: 'Updated investment' };

			for (const entity of [investment, other]) {
				await db.createEntity(entity);
			}

			const snapshots: MarketValueSnapshot[] = [
				{
					id: 'snap-1',
					entity_id: investment.id,
					amount_minor: 100000,
					currency: 'USD',
					date: new Date('2026-01-01').getTime(),
				},
				{
					id: 'snap-2',
					entity_id: other.id,
					amount_minor: 200000,
					currency: 'USD',
					date: new Date('2026-01-02').getTime(),
				},
			];

			for (const snapshot of snapshots) {
				await db.createMarketValueSnapshot(snapshot);
			}

			useStore.setState({
				entities: [investment, other],
				plans: [],
				transactions: [],
				recurrenceTemplates: [],
				marketValueSnapshots: snapshots,
			});

			await useStore
				.getState()
				.updateEntityWithOptions(updatedInvestment, { deleteMarketValueSnapshots: true });

			expect(
				useStore.getState().entities.find((entity) => entity.id === investment.id)?.name
			).toBe('Updated investment');
			expect(useStore.getState().marketValueSnapshots).toMatchObject([snapshots[1]!]);
			expect(await db.getMarketValueSnapshots(investment.id)).toEqual([]);
			expect(await db.getMarketValueSnapshots(other.id)).toMatchObject([snapshots[1]!]);
		});

		test('setDefaultAccount keeps only one default account and can clear it', async () => {
			const account1 = makeEntity('account-1', 'account', { is_default: true });
			const account2 = makeEntity('account-2', 'account', { position: 1 });
			const category = makeEntity('category-1', 'category');

			for (const entity of [account1, account2, category]) {
				await db.createEntity(entity);
			}
			await db.updateEntity(account1);

			useStore.setState({
				entities: [account1, account2, category],
				plans: [],
				transactions: [],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			await useStore.getState().setDefaultAccount(account2.id);

			let dbAccounts = await db.getEntitiesByType('account');
			expect(dbAccounts.find((entity) => entity.id === account1.id)?.is_default).toBe(false);
			expect(dbAccounts.find((entity) => entity.id === account2.id)?.is_default).toBe(true);
			expect(
				useStore.getState().entities.find((entity) => entity.id === account1.id)?.is_default
			).toBe(false);
			expect(
				useStore.getState().entities.find((entity) => entity.id === account2.id)?.is_default
			).toBe(true);

			await useStore.getState().setDefaultAccount(null);

			dbAccounts = await db.getEntitiesByType('account');
			expect(
				dbAccounts.some(
					(entity) => entity.id !== BALANCE_ADJUSTMENT_ENTITY_ID && entity.is_default
				)
			).toBe(false);
		});

		// The clear-then-set runs in a single drizzle transaction with an
		// in-transaction existence check, so a crash between the two cannot leave the
		// user with no default; a missing id throws AFTER the clear, forcing rollback. The
		// bogus id here exercises that rollback path — if anyone refactors
		// setDefaultAccount back to two separate awaits, the clear would commit
		// and account1 would lose its default, failing this test.
		test('setDefaultAccount is atomic: mid-transaction failure preserves old default', async () => {
			const account1 = makeEntity('account-1', 'account', { is_default: true });
			const account2 = makeEntity('account-2', 'account', { position: 1 });

			for (const entity of [account1, account2]) {
				await db.createEntity(entity);
			}

			useStore.setState({
				entities: [account1, account2],
				plans: [],
				transactions: [],
				recurrenceTemplates: [],
				marketValueSnapshots: [],
			});

			await expect(useStore.getState().setDefaultAccount('does-not-exist')).rejects.toThrow(
				/does not exist/
			);

			const dbAccounts = await db.getEntitiesByType('account');
			expect(dbAccounts.find((entity) => entity.id === account1.id)?.is_default).toBe(true);
			expect(dbAccounts.find((entity) => entity.id === account2.id)?.is_default).toBe(false);

			const storeEntities = useStore.getState().entities;
			expect(storeEntities.find((entity) => entity.id === account1.id)?.is_default).toBe(
				true
			);
			expect(
				storeEntities.find((entity) => entity.id === account2.id)?.is_default
			).toBeFalsy();
		});
	});
});
