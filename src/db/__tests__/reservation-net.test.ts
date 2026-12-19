import { describe, expect, test, beforeEach } from 'bun:test';
import type { Entity } from '@/src/types';
import { createTransaction, getReservationNet } from '../transactions';
import { createEntity } from '../entities';
import { resetDrizzleDb } from '../drizzle-client';

const entity = (id: string, type: Entity['type']): Entity => ({
	id,
	type,
	name: id,
	currency: 'USD',
	row: 0,
	position: 0,
});

let seq = 0;
const move = (from: string, to: string, amountMinor: number) =>
	createTransaction({
		id: `tx-${++seq}`,
		from_entity_id: from,
		to_entity_id: to,
		amount_minor: amountMinor,
		currency: 'USD',
		timestamp: Date.now(),
	});

describe('getReservationNet', () => {
	beforeEach(async () => {
		resetDrizzleDb();
		for (const e of [
			entity('account-1', 'account'),
			entity('saving-1', 'saving'),
			entity('saving-2', 'saving'),
		]) {
			await createEntity(e);
		}
	});

	test('subtracts releases from reservations', async () => {
		await move('account-1', 'saving-1', 50000);
		await move('saving-1', 'account-1', 20000);

		expect(await getReservationNet('account-1', 'saving-1')).toBe(30000);
	});

	test('is zero, not negative, when more was released than reserved', async () => {
		await move('account-1', 'saving-1', 10000);
		await move('saving-1', 'account-1', 30000);

		expect(await getReservationNet('account-1', 'saving-1')).toBe(0);
	});

	test("ignores the account's reservations for another saving", async () => {
		await move('account-1', 'saving-1', 10000);
		await move('account-1', 'saving-2', 70000);
		await move('saving-2', 'account-1', 5000);

		expect(await getReservationNet('account-1', 'saving-1')).toBe(10000);
	});
});
