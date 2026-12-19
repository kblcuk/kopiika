import type { Entity } from '@/src/types';
import { createEntity } from '../entities';
import { resetDrizzleDb } from '../drizzle-client';

const entities: Entity[] = [
	{
		id: 'income-1',
		type: 'income',
		name: 'Salary',
		currency: 'USD',
		row: 0,
		position: 0,
	},
	{
		id: 'account-1',
		type: 'account',
		name: 'Checking',
		currency: 'USD',
		row: 0,
		position: 0,
	},
	{
		id: 'category-1',
		type: 'category',
		name: 'Groceries',
		currency: 'USD',
		row: 0,
		position: 0,
	},
	{
		id: 'saving-1',
		type: 'saving',
		name: 'Vacation',
		currency: 'USD',
		row: 0,
		position: 0,
	},
];

/** Fresh database holding one entity of each type, all USD. */
export async function resetWithTestEntities(): Promise<void> {
	resetDrizzleDb();
	for (const entity of entities) {
		await createEntity(entity);
	}
}
