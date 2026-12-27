import { describe, expect, test, beforeEach, spyOn } from 'bun:test';
import type { Entity, Transaction } from '@/src/types';
import { useStore, _resetBackfillThrottleForTests } from '../index';
import * as db from '@/src/db';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import * as notifications from '@/src/services/notifications';
import { toCivilDate } from '@/src/utils/recurrence';
import { setRemindersEnabled } from '@/src/utils/app-prefs';
import { makeEntity, resetStoreForTest } from './store-test-setup';

describe('Store Data Integrity', () => {
	beforeEach(resetStoreForTest);

	describe('backfillRecurringIfStale', () => {
		const account: Entity = {
			id: 'bf-acct',
			type: 'account',
			name: 'Bank',
			currency: 'USD',
			row: 0,
			position: 0,
		};
		const category: Entity = {
			id: 'bf-cat',
			type: 'category',
			name: 'Bills',
			currency: 'USD',
			row: 0,
			position: 1,
		};

		const seedTemplate = async (): Promise<RecurrenceTemplate> => {
			await db.createEntity(account);
			await db.createEntity(category);
			const template: RecurrenceTemplate = {
				id: 'bf-tmpl',
				from_entity_id: account.id,
				to_entity_id: category.id,
				amount_minor: 5000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: Date.now() - 10 * 24 * 60 * 60 * 1000, // 10 days ago
				end_date: null,
				end_count: null,
				created_at: Date.now(),
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				entities: [account, category],
				recurrenceTemplates: [template],
				transactions: [],
			});
			return template;
		};

		beforeEach(() => {
			_resetBackfillThrottleForTests();
			// These tests call backfillRecurringIfStale directly (bypassing
			// initialize's phase 1/2 dance), so the isFullyHydrated gate must
			// be pre-satisfied here rather than left to leak in from elsewhere.
			useStore.setState({ isFullyHydrated: true });
		});

		test('materializes missing occurrences when throttle is cold', async () => {
			await seedTemplate();
			// `lastBackfillAt` was reset to 0, so the freshness check passes.
			await useStore.getState().backfillRecurringIfStale();
			const txs = useStore.getState().transactions;
			const count = txs.length;
			// Template starts 10 days ago; with past-due-only backfill (horizonDays: 0)
			// we expect ~10-11 daily rows (one per day up to today), not future rows.
			expect(count).toBeGreaterThan(5);
			// No future rows — all timestamps must be ≤ now.
			expect(txs.every((t) => t.timestamp <= Date.now())).toBe(true);
		});

		test('is throttled within 24h of the previous run', async () => {
			await seedTemplate();
			await useStore.getState().backfillRecurringIfStale();
			const afterFirst = useStore.getState().transactions.length;
			expect(afterFirst).toBeGreaterThan(0);

			// Drop one row so a real second backfill would visibly repopulate it.
			useStore.setState((state) => ({
				transactions: state.transactions.slice(0, -1),
			}));

			// Same wall-clock instant → throttle skips.
			await useStore.getState().backfillRecurringIfStale();
			expect(useStore.getState().transactions.length).toBe(afterFirst - 1);
		});

		test('resumes generating once the throttle expires', async () => {
			await seedTemplate();
			await useStore.getState().backfillRecurringIfStale();
			const afterFirst = useStore.getState().transactions.length;
			expect(afterFirst).toBeGreaterThan(0);

			// Simulate 24h+ elapsed by resetting the throttle. Keep in-memory state
			// intact (as it would be after a re-initialize from DB), so the civil-date
			// dedup correctly identifies existing rows and adds nothing new.
			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();

			// No new rows — deterministic ids mean no duplicates are inserted.
			expect(useStore.getState().transactions.length).toBe(afterFirst);
		});

		test('a failed run logs instead of rejecting, and the next run the same day retries', async () => {
			const template = await seedTemplate();
			const failure = new Error('disk I/O error');
			const batchSpy = spyOn(db, 'createTransactionBatch').mockRejectedValueOnce(failure);
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				await useStore.getState().backfillRecurringIfStale();
				expect(warnSpy).toHaveBeenCalledWith(
					'Failed to backfill recurring transactions',
					failure
				);
				expect(await db.getTransactionsBySeriesId(template.id)).toHaveLength(0);

				await useStore.getState().backfillRecurringIfStale();
				const todayId = `${template.id}:${toCivilDate(Date.now())}`;
				const rows = await db.getTransactionsBySeriesId(template.id);
				expect(rows.map((t) => t.id)).toContain(todayId);
			} finally {
				warnSpy.mockRestore();
				batchSpy.mockRestore();
			}
		});

		test('backfill runs again after the civil day rolls over, not after a fixed 24h window', async () => {
			const acc: Entity = {
				id: 'straddle-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'straddle-cat',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);

			// Daily series starting Aug 1. By Aug 2 23:00 only Aug 1 and Aug 2 are due;
			// Aug 3's occurrence becomes due only once the civil day rolls over.
			const start = new Date(2026, 7, 1, 9, 0, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'straddle-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 1000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				entities: [acc, cat],
				recurrenceTemplates: [template],
				transactions: [],
			});

			const aug3Id = `${template.id}:2026-08-03`;
			const dateSpy = spyOn(Date, 'now');
			try {
				// First run, 23:00 on Aug 2: materializes Aug 1 and Aug 2. Aug 3 is not
				// due yet.
				dateSpy.mockReturnValue(new Date(2026, 7, 2, 23, 0, 0, 0).getTime());
				await useStore.getState().backfillRecurringIfStale();
				expect(useStore.getState().transactions.some((t) => t.id === aug3Id)).toBe(false);
				const afterFirst = useStore.getState().transactions.length;
				expect(afterFirst).toBeGreaterThan(0);

				// Same civil day, 30 minutes later: throttled. (A 24h duration throttle
				// would also block here, so this step alone doesn't discriminate the
				// fix — the next one does.)
				dateSpy.mockReturnValue(new Date(2026, 7, 2, 23, 30, 0, 0).getTime());
				await useStore.getState().backfillRecurringIfStale();
				expect(useStore.getState().transactions.length).toBe(afterFirst);

				// 5 minutes into Aug 3 — only 65 minutes after the last run, nowhere near
				// a 24h window, but the civil day has rolled over. The civil-day throttle
				// must run again and materialize Aug 3's occurrence; the old 24h-duration
				// throttle would still be blocking at this point.
				dateSpy.mockReturnValue(new Date(2026, 7, 3, 0, 5, 0, 0).getTime());
				await useStore.getState().backfillRecurringIfStale();
				expect(useStore.getState().transactions.some((t) => t.id === aug3Id)).toBe(true);
			} finally {
				dateSpy.mockRestore();
			}
		});

		test("materializes today's occurrence even before its own time-of-day has arrived", async () => {
			const acc: Entity = {
				id: 'mid-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'mid-cat',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);

			// Daily series whose occurrences land at 15:42 local.
			const start = new Date(2026, 7, 1, 15, 42, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'mid-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 1000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				entities: [acc, cat],
				recurrenceTemplates: [template],
				transactions: [],
			});

			const dateSpy = spyOn(Date, 'now');
			try {
				// 00:30 on the 3rd — hours before today's 15:42 occurrence would fire,
				// but it is already due (due-ness is a civil-day comparison).
				const now = new Date(2026, 7, 3, 0, 30, 0, 0).getTime();
				dateSpy.mockReturnValue(now);

				await useStore.getState().backfillRecurringIfStale();

				const todayId = `${template.id}:2026-08-03`;
				const row = useStore.getState().transactions.find((t) => t.id === todayId);
				expect(row).toBeDefined();
				// The materialized row's own timestamp is still later today — it was
				// materialized ahead of its time-of-day, not "in the past".
				expect(row!.timestamp).toBeGreaterThan(now);
			} finally {
				dateSpy.mockRestore();
			}
		});

		// The midnight timer exists to materialize occurrences the moment
		// they become due. Those rows are unconfirmed AND due, so they raise the
		// unconfirmed count — the OS badge has to move with them, not wait for the
		// next confirm, cold start or hourly background task.
		test('refreshes the OS badge as well as the reminders', async () => {
			const acc: Entity = {
				id: 'badge-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'badge-cat',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);

			// Daily series starting two days ago: Aug 8, 9 and 10 are due at the
			// pinned instant, so exactly three rows are materialized.
			const start = new Date(2026, 7, 8, 9, 0, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'badge-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 1000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
				exclusions: [],
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				entities: [acc, cat],
				recurrenceTemplates: [template],
				transactions: [],
			});

			const badgeSpy = spyOn(notifications, 'updateBadgeCount');
			const dateSpy = spyOn(Date, 'now').mockReturnValue(
				new Date(2026, 7, 10, 12, 0, 0, 0).getTime()
			);
			await setRemindersEnabled(true);
			try {
				await useStore.getState().backfillRecurringIfStale();

				expect(useStore.getState().transactions).toHaveLength(3);
				expect(badgeSpy).toHaveBeenCalledWith(3);
			} finally {
				await setRemindersEnabled(false);
				dateSpy.mockRestore();
				badgeSpy.mockRestore();
			}
		});

		// Both call sites dispatch with `void` (the foreground listener and the
		// midnight timer), and the civil-date guard is only stamped after the await,
		// so two overlapping runs would both pass it, both generate the same
		// deterministic occurrence ids and collide on the primary key — an
		// unhandled rejection nobody is awaiting.
		test('serializes overlapping runs instead of double-materializing', async () => {
			const acc: Entity = {
				id: 'conc-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'conc-cat',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);

			const start = new Date(2026, 7, 8, 9, 0, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'conc-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 1000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
				exclusions: [],
			};
			await db.createRecurrenceTemplate(template);
			useStore.setState({
				entities: [acc, cat],
				recurrenceTemplates: [template],
				transactions: [],
			});

			const dateSpy = spyOn(Date, 'now').mockReturnValue(
				new Date(2026, 7, 10, 12, 0, 0, 0).getTime()
			);
			// A losing run swallows its own collision, so the warning is the only
			// trace it leaves.
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				await Promise.all([
					useStore.getState().backfillRecurringIfStale(),
					useStore.getState().backfillRecurringIfStale(),
				]);
				expect(warnSpy).not.toHaveBeenCalled();

				// Aug 8, 9 and 10 — once each, in state and in the database.
				expect(
					useStore
						.getState()
						.transactions.map((t) => t.id)
						.sort()
				).toEqual(['conc-tmpl:2026-08-08', 'conc-tmpl:2026-08-09', 'conc-tmpl:2026-08-10']);
				expect(await db.getTransactionsBySeriesId('conc-tmpl')).toHaveLength(3);
			} finally {
				warnSpy.mockRestore();
				dateSpy.mockRestore();
			}
		});

		// The foreground listener and the midnight timer can fire at any moment,
		// so this queues a staleness backfill on the exact state change that
		// gives both writers the same template to materialize. Each test then
		// fails unless the other writer waits its turn on the shared chain.
		const queueStaleBackfillWhenTemplatesChange = () => {
			let queued: Promise<void> | undefined;
			const unsubscribe = useStore.subscribe((state, prev) => {
				if (queued || state.recurrenceTemplates === prev.recurrenceTemplates) return;
				queued = useStore.getState().backfillRecurringIfStale();
			});
			return { queued: () => queued, unsubscribe };
		};

		test('a new series materializes once when a staleness backfill overlaps it', async () => {
			const acc = makeEntity('race-new-acc', 'account');
			const cat = makeEntity('race-new-cat', 'category', { position: 1 });
			await db.createEntity(acc);
			await db.createEntity(cat);
			useStore.setState({ entities: [acc, cat], recurrenceTemplates: [], transactions: [] });

			const dateSpy = spyOn(Date, 'now').mockReturnValue(
				new Date(2026, 7, 10, 12, 0, 0, 0).getTime()
			);
			const stale = queueStaleBackfillWhenTemplatesChange();
			try {
				await useStore.getState().addRecurringTransaction(
					{
						from_entity_id: acc.id,
						to_entity_id: cat.id,
						amount_minor: 1000,
						currency: 'USD',
						timestamp: new Date(2026, 7, 8, 9, 0, 0, 0).getTime(),
					},
					{ rule: { type: 'daily' }, endDate: null, endCount: null }
				);
				expect(stale.queued()).toBeDefined();
				await stale.queued();

				const seriesId = useStore.getState().recurrenceTemplates[0]!.id;
				expect(
					useStore
						.getState()
						.transactions.map((t) => t.id)
						.sort()
				).toEqual([
					`${seriesId}:2026-08-08`,
					`${seriesId}:2026-08-09`,
					`${seriesId}:2026-08-10`,
				]);
				expect(await db.getTransactionsBySeriesId(seriesId)).toHaveLength(3);
			} finally {
				stale.unsubscribe();
				dateSpy.mockRestore();
			}
		});

		test('a CSV import materializes once when a staleness backfill overlaps it', async () => {
			const acc = makeEntity('race-imp-acc', 'account');
			const cat = makeEntity('race-imp-cat', 'category', { position: 1 });
			const start = new Date(2026, 7, 8, 9, 0, 0, 0).getTime();
			const template: RecurrenceTemplate = {
				id: 'race-imp-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 1000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'daily' }),
				start_date: start,
				end_date: null,
				end_count: null,
				created_at: start,
				exclusions: [],
			};

			const dateSpy = spyOn(Date, 'now').mockReturnValue(
				new Date(2026, 7, 10, 12, 0, 0, 0).getTime()
			);
			// The import swallows its own backfill failure, so the warning is
			// the only trace a collision leaves when the staleness run wins.
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			const stale = queueStaleBackfillWhenTemplatesChange();
			try {
				await useStore.getState().replaceAllData([acc, cat], [], [], [template], []);
				expect(stale.queued()).toBeDefined();
				await stale.queued();

				expect(warnSpy).not.toHaveBeenCalledWith(
					'Failed to backfill imported recurrences',
					expect.anything()
				);
				expect(
					useStore
						.getState()
						.transactions.map((t) => t.id)
						.sort()
				).toEqual([
					'race-imp-tmpl:2026-08-08',
					'race-imp-tmpl:2026-08-09',
					'race-imp-tmpl:2026-08-10',
				]);
				expect(await db.getTransactionsBySeriesId(template.id)).toHaveLength(3);
			} finally {
				stale.unsubscribe();
				warnSpy.mockRestore();
				dateSpy.mockRestore();
			}
		});

		test('backfillRecurrences materializes only past-due occurrences with deterministic ids', async () => {
			const acc: Entity = {
				id: 'pd-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'pd-cat',
				type: 'category',
				name: 'C',
				currency: 'USD',
				row: 0,
				position: 1,
			};
			await db.createEntity(acc);
			await db.createEntity(cat);

			const now = Date.now();
			const threeDaysAgo = now - 3 * 86_400_000;
			const template: RecurrenceTemplate = {
				id: 'tmpl-pd',
				from_entity_id: 'pd-acc',
				to_entity_id: 'pd-cat',
				amount_minor: 500,
				currency: 'USD',
				note: undefined,
				rule: JSON.stringify({ type: 'daily' }),
				start_date: threeDaysAgo,
				end_date: null,
				end_count: null,
				created_at: threeDaysAgo,
				exclusions: [],
			};
			await db.createRecurrenceTemplate(template);

			useStore.setState({
				recurrenceTemplates: [template],
				entities: [acc, cat],
				transactions: [],
			});
			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();

			const rows = (await db.getAllTransactions()).filter((t) => t.series_id === 'tmpl-pd');
			// All materialized rows are in the past or now — no future phantom rows.
			expect(rows.every((t) => t.timestamp <= Date.now())).toBe(true);
			expect(rows.length).toBeGreaterThan(0);
			// Deterministic ids of the form `${series}:${YYYY-MM-DD}`.
			expect(rows.every((t) => t.id.startsWith('tmpl-pd:'))).toBe(true);
			// Materialized rows are unconfirmed.
			expect(rows.every((t) => t.is_confirmed === false)).toBe(true);
		});

		test('editing a past-due occurrence date does not collide with its deterministic id on the next backfill', async () => {
			const acc: Entity = {
				id: 'edit-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'edit-cat',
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
			const todayCivil = toCivilDate(now);
			const yesterdayCivil = toCivilDate(now - DAY);

			// A monthly series whose only past-due occurrence is *today*.
			const template: RecurrenceTemplate = {
				id: 'edit-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 5000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: now,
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

			// First backfill materializes today's occurrence with the deterministic
			// id `${series}:${todayCivil}`.
			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();
			const todayRow = useStore
				.getState()
				.transactions.find((t) => t.series_id === template.id);
			expect(todayRow).toBeDefined();
			expect(todayRow!.id).toBe(`${template.id}:${todayCivil}`);

			// The transaction actually happened yesterday, so the user edits the date
			// back a day. A single-scope edit keeps the row's id and series_id and
			// records no exclusion for today — the row now lives on yesterday's civil
			// date while still carrying the id minted for today.
			await useStore.getState().updateTransaction(todayRow!.id, { timestamp: now - DAY });

			// Next app foreground / cold start. Before the fix this threw
			// `UNIQUE constraint failed: transactions.id`: backfill saw today's civil
			// date missing (the row moved to yesterday) and regenerated a row with the
			// SAME deterministic id the edited row still carries.
			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();

			// The edited row survives on yesterday and no duplicate id was minted.
			const seriesRows = await db.getTransactionsBySeriesId(template.id);
			const ids = seriesRows.map((t) => t.id);
			expect(new Set(ids).size).toBe(ids.length);
			expect(seriesRows).toHaveLength(1);
			expect(seriesRows[0]!.id).toBe(`${template.id}:${todayCivil}`);
			expect(toCivilDate(seriesRows[0]!.timestamp)).toBe(yesterdayCivil);
		});

		test('deleting a date-edited occurrence excludes its slot, not the dragged date', async () => {
			const acc: Entity = {
				id: 'del-acc',
				type: 'account',
				name: 'A',
				currency: 'USD',
				row: 0,
				position: 0,
			};
			const cat: Entity = {
				id: 'del-cat',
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
			const todayCivil = toCivilDate(now);

			// Monthly series whose only past-due occurrence is today.
			const template: RecurrenceTemplate = {
				id: 'del-tmpl',
				from_entity_id: acc.id,
				to_entity_id: cat.id,
				amount_minor: 5000,
				currency: 'USD',
				rule: JSON.stringify({ type: 'monthly' }),
				start_date: now,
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

			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();
			const row = useStore.getState().transactions.find((t) => t.series_id === template.id)!;
			expect(row.id).toBe(`${template.id}:${todayCivil}`);

			// The transaction happened yesterday → edit the date back a day, then the
			// user deletes it (single scope). The exclusion must be recorded against
			// today's SLOT (its id), not yesterday's dragged timestamp.
			await useStore.getState().updateTransaction(row.id, { timestamp: now - DAY });
			await useStore.getState().deleteTransactionWithScope(row.id, 'single');

			const excluded = useStore
				.getState()
				.recurrenceTemplates.find((t) => t.id === template.id)!
				.exclusions!.map(toCivilDate);
			expect(excluded).toContain(todayCivil);

			// The deleted occurrence must NOT resurrect on its original date after a
			// later backfill (before the fix it came back on `todayCivil`).
			_resetBackfillThrottleForTests();
			await useStore.getState().backfillRecurringIfStale();
			expect(await db.getTransactionsBySeriesId(template.id)).toHaveLength(0);
		});

		test('does not re-materialize an already-confirmed row whose slot label disagrees with a fresh recompute of its own timestamp', async () => {
			// Confirmed field bug: one raw instant, two different occurrence ids —
			// `<series>:2026-07-01` and `<series>:2026-07-02` — both carrying the
			// same timestamp, 1782940925537. That ms value is 2026-07-01 21:22:05
			// UTC, which is 2026-07-02 00:22:05 in Helsinki (UTC+3): the instant
			// straddles the UTC/local civil-day boundary. A materialized row's slot
			// label is baked into its id at creation time and never recomputed, so a
			// row minted under a different civil-day derivation than the one running
			// now can permanently disagree with a fresh `toCivilDate` of the very
			// same instant — and backfill would keep re-inserting a "new" row for
			// that instant under today's label. Pin TZ to Helsinki so the test
			// reproduces the exact reported labels regardless of the host running
			// this suite, and restore it after — bun runs every test file in one
			// process, so a leaked TZ would leak into unrelated files.
			const REAL_TS = 1782940925537;
			const originalTz = process.env.TZ;
			process.env.TZ = 'Europe/Helsinki';
			try {
				expect(toCivilDate(REAL_TS)).toBe('2026-07-02'); // sanity: confirms the TZ pin reproduces the field values

				const acc: Entity = {
					id: 'tz-acc',
					type: 'account',
					name: 'Bank',
					currency: 'EUR',
					row: 0,
					position: 0,
				};
				const cat: Entity = {
					id: 'tz-cat',
					type: 'category',
					name: 'Savings',
					currency: 'EUR',
					row: 0,
					position: 1,
				};
				await db.createEntity(acc);
				await db.createEntity(cat);

				const template: RecurrenceTemplate = {
					id: 'tz-tmpl',
					from_entity_id: acc.id,
					to_entity_id: cat.id,
					amount_minor: 10000,
					currency: 'EUR',
					note: 'Monthly saving',
					rule: JSON.stringify({ type: 'monthly' }),
					start_date: REAL_TS,
					end_date: null,
					end_count: 1, // only the one confirmed field occurrence
					created_at: REAL_TS,
					exclusions: [],
				};
				await db.createRecurrenceTemplate(template);

				// The real, already-confirmed row: same series, same exact instant,
				// but its id was minted with the OTHER side of the boundary as its
				// slot label (as the field export shows).
				const materialized: Transaction = {
					id: `${template.id}:2026-07-01`,
					from_entity_id: acc.id,
					to_entity_id: cat.id,
					amount_minor: 10000,
					currency: 'EUR',
					timestamp: REAL_TS,
					note: 'Monthly saving',
					series_id: template.id,
					is_confirmed: true,
				};

				useStore.setState({
					entities: [acc, cat],
					recurrenceTemplates: [template],
					transactions: [materialized],
				});

				_resetBackfillThrottleForTests();
				await useStore.getState().backfillRecurringIfStale();

				// Without the fix, this would wrongly add a second row at REAL_TS
				// labeled `tz-tmpl:2026-07-02`.
				const rows = useStore
					.getState()
					.transactions.filter((t) => t.series_id === template.id);
				expect(rows).toHaveLength(1);
				expect(rows[0]!.id).toBe(materialized.id);
			} finally {
				if (originalTz === undefined) delete process.env.TZ;
				else process.env.TZ = originalTz;
			}
		});
	});
});
