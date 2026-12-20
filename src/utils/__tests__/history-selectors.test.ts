import { describe, expect, test } from 'bun:test';
import type { Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { selectHistory } from '../history-selectors';

// Local-component constructors: due-ness and day grouping run on the device's
// civil calendar, so UTC fixtures would make these assertions timezone-dependent.
const at = (y: number, m: number, d: number, h = 12, min = 0) =>
	new Date(y, m - 1, d, h, min, 0, 0).getTime();

const NOW = at(2026, 1, 15, 12, 0);

function tx(id: string, timestamp: number, overrides: Partial<Transaction> = {}): Transaction {
	return {
		id,
		from_entity_id: 'account-1',
		to_entity_id: 'category-1',
		amount_minor: 1000,
		currency: 'USD',
		timestamp,
		...overrides,
	};
}

function select(
	transactions: Transaction[],
	overrides: Partial<Parameters<typeof selectHistory>[0]> = {}
) {
	return selectHistory({
		transactions,
		templates: [],
		period: '2026-01',
		entityId: null,
		query: '',
		now: NOW,
		...overrides,
	});
}

const ids = (sections: { data: Transaction[] }[]) => sections.map((s) => s.data.map((t) => t.id));

describe('selectHistory period and entity filters', () => {
	test('drops rows outside the period, including future rows of the next month', () => {
		const { sections } = select([
			tx('dec', at(2025, 12, 31, 23, 59)),
			tx('jan-past', at(2026, 1, 10)),
			tx('jan-upcoming', at(2026, 1, 20)),
			tx('feb-upcoming', at(2026, 2, 1, 0, 0)),
		]);
		expect(ids(sections).flat().sort()).toEqual(['jan-past', 'jan-upcoming']);
	});

	test('a fully past period has no Upcoming section even when future rows exist', () => {
		const { sections } = select([tx('future', at(2026, 1, 20))], { period: '2025-12' });
		expect(sections).toEqual([]);
	});

	test('the entity filter keeps rows on either side of the entity', () => {
		const { sections } = select(
			[
				tx('out', at(2026, 1, 10)),
				tx('in', at(2026, 1, 9), {
					from_entity_id: 'category-1',
					to_entity_id: 'account-1',
				}),
				tx('other', at(2026, 1, 8), { from_entity_id: 'account-2' }),
			],
			{ entityId: 'account-1' }
		);
		expect(ids(sections).flat()).toEqual(['out', 'in']);
	});
});

describe('selectHistory sections', () => {
	test('splits into Upcoming, Needs Confirmation and per-day sections, in that order', () => {
		const { sections } = select([
			tx('past', at(2026, 1, 10)),
			tx('unconfirmed', at(2026, 1, 12), { is_confirmed: false }),
			tx('upcoming', at(2026, 1, 20)),
		]);
		expect(sections.map((s) => [s.title, s.isUpcoming, s.isUnconfirmed])).toEqual([
			['Upcoming', true, undefined],
			['Needs Confirmation', undefined, true],
			[expect.any(String), undefined, undefined],
		]);
		expect(ids(sections)).toEqual([['upcoming'], ['unconfirmed'], ['past']]);
	});

	test('a row created at exactly now is past, not upcoming', () => {
		const { sections } = select([tx('just-created', NOW)]);
		expect(sections).toEqual([
			{ title: 'Today', data: [expect.objectContaining({ id: 'just-created' })] },
		]);
	});

	test('an unconfirmed row dated later today needs confirmation, not Upcoming', () => {
		const { sections } = select([
			tx('tonight', at(2026, 1, 15, 23, 59), { is_confirmed: false }),
		]);
		expect(sections.map((s) => s.title)).toEqual(['Needs Confirmation']);
	});

	test('sorts upcoming furthest first, unconfirmed oldest first, and past newest first', () => {
		const { sections } = select([
			tx('up-near', at(2026, 1, 20)),
			tx('today-early', at(2026, 1, 15, 10)),
			tx('unc-new', at(2026, 1, 14), { is_confirmed: false }),
			tx('past', at(2026, 1, 10)),
			tx('up-far', at(2026, 1, 30)),
			tx('today-late', at(2026, 1, 15, 11)),
			tx('unc-old', at(2026, 1, 3), { is_confirmed: false }),
		]);
		expect(ids(sections)).toEqual([
			['up-far', 'up-near'],
			['unc-old', 'unc-new'],
			['today-late', 'today-early'],
			['past'],
		]);
	});

	test('labels day sections relative to the given now, not the device clock', () => {
		const { sections } = select([
			tx('today', at(2026, 1, 15, 8)),
			tx('yesterday', at(2026, 1, 14, 23, 30)),
			tx('older', at(2026, 1, 13)),
		]);
		expect(sections.map((s) => s.title).slice(0, 2)).toEqual(['Today', 'Yesterday']);
		expect(sections[2]!.title).not.toMatch(/Today|Yesterday/);
	});
});

describe('selectHistory search', () => {
	const rows = [
		tx('ikea', at(2026, 1, 10), { note: 'IKEA shelf', amount_minor: 4431 }),
		tx('plain', at(2026, 1, 9), { amount_minor: 2000 }),
	];

	test('matches the note case-insensitively', () => {
		expect(ids(select(rows, { query: '  ikea ' }).sections).flat()).toEqual(['ikea']);
	});

	test('matches a partial amount with either decimal separator', () => {
		expect(ids(select(rows, { query: '44.3' }).sections).flat()).toEqual(['ikea']);
		expect(ids(select(rows, { query: '44,3' }).sections).flat()).toEqual(['ikea']);
	});

	test('applies together with the entity filter', () => {
		const { sections } = select(
			[
				tx('match', at(2026, 1, 10), { note: 'groceries at Lidl' }),
				tx('wrong-entity', at(2026, 1, 9), { note: 'Lidl', from_entity_id: 'account-2' }),
				tx('wrong-note', at(2026, 1, 8), { note: 'groceries' }),
			],
			{ entityId: 'account-1', query: 'lidl' }
		);
		expect(ids(sections).flat()).toEqual(['match']);
	});
});

describe('selectHistory totals', () => {
	test('counts only confirmed past rows', () => {
		const { totals } = select([
			tx('past', at(2026, 1, 10)),
			tx('unconfirmed', at(2026, 1, 12), { is_confirmed: false }),
			tx('upcoming', at(2026, 1, 20)),
		]);
		expect(totals).toEqual({ count: 1, flow: null });
	});

	test('sums inflow and outflow of the filtered entity from past rows only', () => {
		const { totals } = select(
			[
				tx('out', at(2026, 1, 10), { amount_minor: 500 }),
				tx('in', at(2026, 1, 9), {
					from_entity_id: 'salary',
					to_entity_id: 'account-1',
					amount_minor: 2000,
				}),
				tx('upcoming-out', at(2026, 1, 20), { amount_minor: 9999 }),
			],
			{ entityId: 'account-1' }
		);
		expect(totals).toEqual({ count: 2, flow: { inflow: 2000, outflow: 500 } });
	});
});

describe('selectHistory recurrence', () => {
	const template: RecurrenceTemplate = {
		id: 'tpl-weekly',
		from_entity_id: 'account-1',
		to_entity_id: 'category-1',
		amount_minor: 4242,
		currency: 'USD',
		rule: JSON.stringify({ type: 'weekly' }),
		start_date: at(2026, 1, 20),
		exclusions: [at(2026, 1, 27, 0, 0)],
		created_at: at(2026, 1, 1),
	};

	test('adds derived occurrences in the period and skips excluded days', () => {
		const { sections } = select([], { templates: [template] });
		expect(sections.map((s) => s.title)).toEqual(['Upcoming']);
		expect(sections[0]!.data.map((t) => new Date(t.timestamp).getDate())).toEqual([20]);
	});
});
