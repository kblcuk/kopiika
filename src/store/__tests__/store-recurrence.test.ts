import { describe, expect, test, beforeEach, setSystemTime } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { getCurrentPeriod } from '@/src/types';
import { useStore } from '../index';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import * as db from '@/src/db';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { deriveVirtualOccurrences } from '@/src/utils/recurrence-derivation';
import { toCivilDate } from '@/src/utils/recurrence';
import {
	getHasRequestedPermission,
	setHasRequestedPermission,
	setRemindersEnabled,
} from '@/src/utils/app-prefs';
import { resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('addRecurringTransaction', () => {
		test('does not mark notification permission as requested when reminders are disabled', async () => {
			const entities = [
				{
					id: 'entity-1',
					type: 'account' as const,
					name: 'Checking',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'entity-2',
					type: 'category' as const,
					name: 'Groceries',
					currency: 'USD',
					row: 0,
					position: 0,
				},
			];

			for (const entity of entities) {
				await db.createEntity(entity);
			}

			useStore.setState({ entities });
			await setRemindersEnabled(false);
			await setHasRequestedPermission(false);

			await useStore.getState().addRecurringTransaction(
				{
					from_entity_id: 'entity-1',
					to_entity_id: 'entity-2',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: Date.now(),
				},
				{
					rule: { type: 'monthly' },
					endDate: null,
					endCount: null,
				}
			);

			expect(getHasRequestedPermission()).resolves.toBe(false);
		});

		test("materializes today's occurrence as an unconfirmed row, none in the future", async () => {
			const entities = [
				{
					id: 'entity-1',
					type: 'account' as const,
					name: 'Checking',
					currency: 'USD',
					row: 0,
					position: 0,
				},
				{
					id: 'entity-2',
					type: 'category' as const,
					name: 'Groceries',
					currency: 'USD',
					row: 0,
					position: 0,
				},
			];

			for (const entity of entities) {
				await db.createEntity(entity);
			}

			useStore.setState({ entities });

			const now = Date.now();

			await useStore.getState().addRecurringTransaction(
				{
					from_entity_id: 'entity-1',
					to_entity_id: 'entity-2',
					amount_minor: 10000,
					currency: 'USD',
					timestamp: now,
				},
				{
					rule: { type: 'monthly' },
					endDate: null,
					endCount: null,
				}
			);

			const state = useStore.getState();
			const seriesTxns = state.transactions.filter((t) => t.series_id);

			// The due occurrence (today) is materialized as an unconfirmed row —
			// user confirms it via the normal badge/confirmAll flow.
			expect(seriesTxns.length).toBe(1);
			const todayTxn = seriesTxns[0]!;
			expect(todayTxn.is_confirmed).toBe(false);

			// No future phantom rows — future occurrences are derived on demand.
			const futureTxns = seriesTxns.filter((t) => t.timestamp > now);
			expect(futureTxns.length).toBe(0);
		});

		test('addRecurringTransaction does not materialize future occurrences', async () => {
			const acc: Entity = {
				id: 'acc2',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'cat2',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);
			useStore.setState({ entities: [acc, cat], transactions: [], recurrenceTemplates: [] });

			const future = Date.now() + 7 * 86_400_000; // starts in 7 days
			await useStore.getState().addRecurringTransaction(
				{
					from_entity_id: 'acc2',
					to_entity_id: 'cat2',
					amount_minor: 800,
					currency: 'USD',
					timestamp: future,
				},
				{ rule: { type: 'monthly' }, endDate: null, endCount: null }
			);

			// Template created…
			expect(
				useStore.getState().recurrenceTemplates.some((t) => t.from_entity_id === 'acc2')
			).toBe(true);
			// …but NO future transaction rows materialized for it.
			const seriesId = useStore
				.getState()
				.recurrenceTemplates.find((t) => t.from_entity_id === 'acc2')!.id;
			const rows = (await db.getAllTransactions()).filter((t) => t.series_id === seriesId);
			expect(rows).toEqual([]);
		});
	});

	test('rescheduling a single upcoming occurrence to an earlier date leaves no duplicate', async () => {
		const acc: Entity = {
			id: 'resched-acc',
			type: 'account',
			name: 'A',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const cat: Entity = {
			id: 'resched-cat',
			type: 'category',
			name: 'C',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		await db.createEntity(acc);
		await db.createEntity(cat);

		const now = Date.now();
		const DAY = 86_400_000;
		const tomorrowCivil = toCivilDate(now + DAY);

		// Monthly series whose next (and only in-range) occurrence is tomorrow —
		// future, so it is derived virtually and never materialized by backfill.
		const template: RecurrenceTemplate = {
			id: 'resched-tmpl',
			from_entity_id: acc.id,
			to_entity_id: cat.id,
			amount_minor: 4500,
			currency: 'USD',
			note: 'internet',
			rule: JSON.stringify({ type: 'monthly' }),
			start_date: now + DAY,
			end_date: null,
			end_count: null,
			created_at: now,
			exclusions: [],
		};
		await db.createRecurrenceTemplate(template);
		useStore.setState({
			entities: [acc, cat],
			recurrenceTemplates: [template],
			transactions: [],
		});

		// Mirrors what the balance hook and History screen do with store state.
		const derive = () => {
			const state = useStore.getState();
			return deriveVirtualOccurrences(
				state.recurrenceTemplates,
				new Map(
					state.recurrenceTemplates.map((t) => [
						t.id,
						new Set((t.exclusions ?? []).map(toCivilDate)),
					])
				),
				state.transactions,
				now - DAY,
				now + 7 * DAY,
				now
			);
		};

		const upcoming = derive();
		expect(upcoming.map((t) => t.id)).toEqual([`${template.id}:${tomorrowCivil}`]);

		// The user edits *this one* occurrence and moves it to today — exactly what
		// the transaction modal does: materialize, then a single-scope update.
		await useStore.getState().materializeOccurrence(upcoming[0]!);
		await useStore
			.getState()
			.updateTransactionWithScope(upcoming[0]!.id, { timestamp: now }, 'single');

		// One row, on today. Before the fix the derived occurrence for tomorrow came
		// back alongside it because dedup keyed on the row's new date, not its slot.
		const rows = await db.getTransactionsBySeriesId(template.id);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.timestamp).toBe(now);
		expect(derive()).toEqual([]);
	});

	test('materializeOccurrence inserts a real row with the deterministic id, idempotently', async () => {
		const acc: Entity = {
			id: 'accM',
			type: 'account',
			name: 'A',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const cat: Entity = {
			id: 'catM',
			type: 'category',
			name: 'C',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		await db.createEntity(acc);
		await db.createEntity(cat);
		useStore.setState({ entities: [acc, cat], transactions: [] });

		const future = Date.now() + 3 * 86_400_000;
		const virtual: Transaction = {
			id: 'tmplM:zzz',
			from_entity_id: 'accM',
			to_entity_id: 'catM',
			amount_minor: 999,
			currency: 'USD',
			timestamp: future,
			series_id: 'tmplM',
			is_confirmed: false,
			isVirtual: true,
		};

		const first = await useStore.getState().materializeOccurrence(virtual);
		expect(first.id).toBe('tmplM:zzz');
		expect(first.isVirtual).toBeUndefined();
		expect(useStore.getState().transactions.some((t) => t.id === 'tmplM:zzz')).toBe(true);

		// Idempotent: calling again returns the existing row, no duplicate.
		const second = await useStore.getState().materializeOccurrence(virtual);
		expect(second.id).toBe('tmplM:zzz');
		expect((await db.getAllTransactions()).filter((t) => t.id === 'tmplM:zzz')).toHaveLength(1);
	});

	test('excludeOccurrence records an exclusion without materializing a row', async () => {
		const acc: Entity = {
			id: 'accX',
			type: 'account',
			name: 'A',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const cat: Entity = {
			id: 'catX',
			type: 'category',
			name: 'C',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		await db.createEntity(acc);
		await db.createEntity(cat);
		const template: RecurrenceTemplate = {
			id: 'tmplX',
			from_entity_id: 'accX',
			to_entity_id: 'catX',
			amount_minor: 700,
			currency: 'USD',
			note: undefined,
			rule: JSON.stringify({ type: 'daily' }),
			start_date: Date.now(),
			end_date: null,
			end_count: null,
			created_at: Date.now(),
			exclusions: [],
		};
		await db.createRecurrenceTemplate(template);
		useStore.setState({
			recurrenceTemplates: [template],
			entities: [acc, cat],
			transactions: [],
		});

		const occurrenceTs = Date.now() + 2 * 86_400_000;
		const virtual: Transaction = {
			id: `tmplX:${occurrenceTs}`,
			from_entity_id: 'accX',
			to_entity_id: 'catX',
			amount_minor: 700,
			currency: 'USD',
			timestamp: occurrenceTs,
			series_id: 'tmplX',
			is_confirmed: false,
			isVirtual: true,
		};

		await useStore.getState().excludeOccurrence(virtual);

		// No transaction row was created (neither in state nor DB)…
		expect(useStore.getState().transactions).toHaveLength(0);
		expect((await db.getAllTransactions()).filter((t) => t.series_id === 'tmplX')).toHaveLength(
			0
		);
		// …and the exclusion is recorded in both DB and in-memory state.
		expect(await db.getExclusionsForTemplate('tmplX')).toContain(occurrenceTs);
		const stateTemplate = useStore.getState().recurrenceTemplates.find((t) => t.id === 'tmplX');
		expect(stateTemplate?.exclusions).toContain(occurrenceTs);
	});

	test('getEntitiesWithBalance counts derived virtual occurrences in upcoming', () => {
		const acc: Entity = {
			id: 'accU',
			type: 'account',
			name: 'A',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const cat: Entity = {
			id: 'catU',
			type: 'category',
			name: 'C',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		// Due-ness is a civil-DAY comparison, so "upcoming" means a later
		// DAY, not merely a later instant. The clock is frozen mid-month because on
		// the last day of a month no timestamp is both not-yet-due and still inside
		// the current period, so there is nothing the real clock could be handed.
		setSystemTime(new Date(2026, 4, 12, 9, 0, 0, 0));
		try {
			const period = getCurrentPeriod();
			const upcomingTs = new Date(2026, 4, 20, 9, 0, 0, 0).getTime();
			const virtual: Transaction = {
				id: 'tmplU:x',
				from_entity_id: 'accU',
				to_entity_id: 'catU',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: upcomingTs,
				series_id: 'tmplU',
				is_confirmed: false,
				isVirtual: true,
			};
			const result = getEntitiesWithBalance([acc, cat], [], [virtual], period, 'category');
			const groceries = result.find((e) => e.id === 'catU')!;
			expect(groceries.upcoming).toBeCloseTo(2500, 0);
			expect(groceries.unconfirmed).toBe(0);
		} finally {
			setSystemTime();
		}
	});

	// The other half of the civil-day rule, and the case that broke the
	// test above on 2026-08-31: an occurrence later TODAY is already due, so it
	// belongs to `unconfirmed` (confirmable now) rather than `upcoming`.
	test('getEntitiesWithBalance counts a later-today occurrence as unconfirmed, not upcoming', () => {
		const acc: Entity = {
			id: 'accT',
			type: 'account',
			name: 'A',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const cat: Entity = {
			id: 'catT',
			type: 'category',
			name: 'C',
			currency: 'USD',
			row: 0,
			position: 1,
		};
		// Last day of a month, so "later today" is also the last instant of the
		// period — the exact shape that used to be filed as `upcoming`.
		setSystemTime(new Date(2026, 4, 31, 20, 0, 0, 0));
		try {
			const virtual: Transaction = {
				id: 'tmplT:x',
				from_entity_id: 'accT',
				to_entity_id: 'catT',
				amount_minor: 2500,
				currency: 'USD',
				timestamp: new Date(2026, 4, 31, 22, 0, 0, 0).getTime(),
				series_id: 'tmplT',
				is_confirmed: false,
				isVirtual: true,
			};
			const result = getEntitiesWithBalance(
				[acc, cat],
				[],
				[virtual],
				getCurrentPeriod(),
				'category'
			);
			const groceries = result.find((e) => e.id === 'catT')!;
			expect(groceries.unconfirmed).toBe(2500);
			expect(groceries.upcoming).toBe(0);
		} finally {
			setSystemTime();
		}
	});
});
