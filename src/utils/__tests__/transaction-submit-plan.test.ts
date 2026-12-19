import { describe, expect, test } from 'bun:test';
import type { Transaction } from '@/src/types';
import { buildSubmitPlan, type SubmitDraft, type SubmitPlan } from '../transaction-submit-plan';

const account = { id: 'acc', currency: 'EUR' };
const category = { id: 'cat', currency: 'EUR' };
const otherCategory = { id: 'cat-2', currency: 'EUR' };
// Local-time constructors so the tests do not depend on TZ.
const now = new Date(2026, 0, 15, 9, 30, 0, 0);
const pickedDay = new Date(2026, 0, 12, 0, 0, 0, 0);
const existingTimestamp = new Date(2026, 0, 10, 14, 0, 0, 0).getTime();

const existing: Transaction = {
	id: 'tx-1',
	from_entity_id: 'acc',
	to_entity_id: 'cat',
	amount_minor: 1000,
	currency: 'EUR',
	timestamp: existingTimestamp,
};

const funded = [{ savingEntityId: 'sav', fundAmountMinor: 300 }];

function draft(overrides: Partial<SubmitDraft> = {}): SubmitDraft {
	return {
		date: pickedDay,
		note: '',
		amount: '25',
		currency: 'EUR',
		fromId: 'acc',
		toId: 'cat',
		from: account,
		to: category,
		openedFrom: account,
		split: null,
		repeat: null,
		funded: [],
		...overrides,
	};
}

function editDraft(overrides: Partial<SubmitDraft> = {}): SubmitDraft {
	return draft({ existing, date: new Date(existingTimestamp), ...overrides });
}

function expectKind<K extends SubmitPlan['kind']>(
	plan: SubmitPlan,
	kind: K
): Extract<SubmitPlan, { kind: K }> {
	expect(plan.kind).toBe(kind);
	return plan as Extract<SubmitPlan, { kind: K }>;
}

describe('buildSubmitPlan', () => {
	describe('editing a row', () => {
		test('an unchanged date is not sent, so a future-scope edit cannot collapse the series onto one date', () => {
			const plan = expectKind(
				buildSubmitPlan(editDraft({ seriesScope: 'future' }), now),
				'update'
			);
			expect(plan.updates).not.toHaveProperty('timestamp');
			expect(plan.scope).toBe('future');
		});

		test('a changed date is sent with its own time-of-day, not the current one', () => {
			const edited = new Date(2026, 0, 11, 14, 0, 0, 0);
			const plan = expectKind(buildSubmitPlan(editDraft({ date: edited }), now), 'update');
			expect(plan.updates.timestamp).toBe(edited.getTime());
		});

		test('only an entity id that changed is sent', () => {
			const plan = expectKind(
				buildSubmitPlan(editDraft({ toId: 'cat-2', to: otherCategory }), now),
				'update'
			);
			expect(plan.updates.to_entity_id).toBe('cat-2');
			expect(plan.updates).not.toHaveProperty('from_entity_id');
		});

		test('an edit outside a series carries no scope, so it takes the plain update path', () => {
			const plan = expectKind(buildSubmitPlan(editDraft(), now), 'update');
			expect(plan).not.toHaveProperty('scope');
		});
	});

	describe('creating a row', () => {
		test('stamps the current time-of-day onto the picked day', () => {
			const plan = expectKind(buildSubmitPlan(draft(), now), 'create');
			const row = new Date(plan.transactions[0]!.timestamp);
			expect([row.getDate(), row.getHours(), row.getMinutes()]).toEqual([12, 9, 30]);
		});

		test('practice mode keeps its pinned timestamp whatever date is picked', () => {
			const plan = expectKind(
				buildSubmitPlan(draft({ practiceTimestamp: 1_700_000_000_000 }), now),
				'create'
			);
			expect(plan.transactions[0]!.timestamp).toBe(1_700_000_000_000);
		});

		test('the row and its savings releases go out as one batch', () => {
			const plan = expectKind(buildSubmitPlan(draft({ funded }), now), 'create');
			expect(
				plan.transactions.map((t) => [t.from_entity_id, t.to_entity_id, t.amount_minor])
			).toEqual([
				['acc', 'cat', 2500],
				['sav', 'acc', 300],
			]);
		});

		test('a non-positive amount saves nothing', () => {
			expect(buildSubmitPlan(draft({ amount: '0' }), now)).toEqual({
				kind: 'invalid',
				reason: 'invalid-amount',
			});
		});

		test('an entity pair that no longer resolves still commits the releases to the opened-from account', () => {
			const plan = expectKind(
				buildSubmitPlan(draft({ to: null, funded }), now),
				'releases-only'
			);
			expect(plan.releases.map((t) => [t.from_entity_id, t.to_entity_id])).toEqual([
				['sav', 'acc'],
			]);
		});
	});

	describe('splitting', () => {
		const split = {
			from: account,
			totalMinor: 5000,
			rows: [
				{ toEntityId: 'cat', amount: '' },
				{ toEntityId: 'cat-2', amount: '20' },
			],
		};

		test('re-splitting a split leg keeps the parent group, so the legs still reconcile to one charge', () => {
			const plan = expectKind(
				buildSubmitPlan(
					editDraft({ existing: { ...existing, split_id: 'grp' }, split }),
					now
				),
				'split-replace'
			);
			expect(plan.originalId).toBe('tx-1');
			expect(plan.rows.map((r) => r.split_id)).toEqual(['grp', 'grp']);
		});

		test('an edit-mode split commits no savings releases', () => {
			const plan = expectKind(
				buildSubmitPlan(editDraft({ split, funded }), now),
				'split-replace'
			);
			expect(plan.rows.map((r) => r.from_entity_id)).toEqual(['acc', 'acc']);
		});

		test('a new split batches its legs with the savings releases', () => {
			const plan = expectKind(buildSubmitPlan(draft({ split, funded }), now), 'create');
			expect(
				plan.transactions.map((t) => [t.from_entity_id, t.to_entity_id, t.amount_minor])
			).toEqual([
				['acc', 'cat', 3000],
				['acc', 'cat-2', 2000],
				['sav', 'acc', 300],
			]);
		});

		test('a split with no saveable leg saves nothing', () => {
			const empty = { ...split, totalMinor: 0, rows: [{ toEntityId: null, amount: '' }] };
			expect(buildSubmitPlan(draft({ split: empty }), now)).toEqual({
				kind: 'invalid',
				reason: 'empty-split',
			});
		});
	});

	describe('repeating', () => {
		const repeat = {
			frequency: 'weekly' as const,
			endMode: 'never' as const,
			endDate: new Date(2027, 0, 12),
			endCount: '12',
		};

		test('an end date or count left over from another end mode does not end the series', () => {
			const plan = expectKind(buildSubmitPlan(draft({ repeat, funded }), now), 'recurring');
			expect(plan.recurrence).toEqual({
				rule: { type: 'weekly' },
				endDate: null,
				endCount: null,
			});
			expect(plan.releases.map((t) => t.from_entity_id)).toEqual(['sav']);
		});

		test('the end mode picks which end value is saved', () => {
			const until = expectKind(
				buildSubmitPlan(draft({ repeat: { ...repeat, endMode: 'until' } }), now),
				'recurring'
			);
			expect(until.recurrence.endDate).toBe(repeat.endDate.getTime());
			expect(until.recurrence.endCount).toBeNull();

			const count = expectKind(
				buildSubmitPlan(draft({ repeat: { ...repeat, endMode: 'count' } }), now),
				'recurring'
			);
			expect(count.recurrence.endCount).toBe(12);
			expect(count.recurrence.endDate).toBeNull();
		});
	});
});
