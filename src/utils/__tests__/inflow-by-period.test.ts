import { describe, expect, test } from 'bun:test';
import type { Transaction } from '@/src/types';
import { getPeriodRange } from '@/src/types';
import { getInflowByPeriod } from '../entity-balances';

const NOW = new Date(2026, 4, 15, 12).getTime();

const spend = (id: string, timestamp: number, amount_minor: number, is_confirmed = true) =>
	({
		id,
		from_entity_id: 'acc-1',
		to_entity_id: 'cat-1',
		amount_minor,
		currency: 'EUR',
		timestamp,
		is_confirmed,
	}) satisfies Transaction;

describe('getInflowByPeriod', () => {
	test('puts the first and last instant of a month in that month', () => {
		const april = getPeriodRange('2026-04');
		const [march, inApril, may] = getInflowByPeriod(
			[spend('first', april.start, 100), spend('last', april.end, 20)],
			['2026-03', '2026-04', '2026-05'],
			NOW
		);
		expect(march!.get('cat-1')).toBeUndefined();
		expect(inApril!.get('cat-1')).toBe(120);
		expect(may!.get('cat-1')).toBeUndefined();
	});

	test('leaves out unconfirmed rows, rows not yet due, and rows outside every period', () => {
		const [may] = getInflowByPeriod(
			[
				spend('counted', new Date(2026, 4, 10).getTime(), 100),
				spend('unconfirmed', new Date(2026, 4, 10).getTime(), 1, false),
				spend('future', new Date(2026, 4, 20).getTime(), 10),
				spend('older', new Date(2026, 1, 1).getTime(), 1000),
			],
			['2026-05'],
			NOW
		);
		expect(may!.get('cat-1')).toBe(100);
	});
});
