import type { Entity, MarketValueSnapshot, Plan, Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { getDrizzleDb } from './drizzle-client';
import {
	entities,
	marketValueSnapshots,
	plans,
	recurrenceExclusions,
	recurrenceTemplates,
	transactions,
} from './drizzle-schema';
import { getAllEntities } from './entities';
import { getAllMarketValueSnapshots } from './market-values';
import { getAllPlans } from './plans';
import { getAllTemplatesWithExclusions } from './recurrence-templates';
import { toEntityRow, toRecurrenceTemplateRow } from './row-builders';
import { getAllTransactions, insertTransactions } from './transactions';

/** Every synced table, in the shape the store holds. */
export interface AllData {
	entities: Entity[];
	plans: Plan[];
	transactions: Transaction[];
	recurrenceTemplates: RecurrenceTemplate[];
	marketValueSnapshots: MarketValueSnapshot[];
}

export async function readAllForStore(): Promise<AllData> {
	const [allEntities, allPlans, allTransactions, allTemplates, allSnapshots] = await Promise.all([
		getAllEntities(),
		getAllPlans(),
		getAllTransactions(),
		getAllTemplatesWithExclusions(),
		getAllMarketValueSnapshots(),
	]);
	return {
		entities: allEntities,
		plans: allPlans,
		transactions: allTransactions,
		recurrenceTemplates: allTemplates,
		marketValueSnapshots: allSnapshots,
	};
}

/**
 * Wipe every table and insert `data`, in one SQLite transaction so a failure
 * partway can't leave an empty DB. Write times in `data` are kept; missing ones
 * are stamped now.
 */
export async function replaceAllData(data: AllData): Promise<void> {
	const db = await getDrizzleDb();
	const now = Date.now();
	db.transaction((tx) => {
		// Foreign keys fix the order: children are deleted before their parents,
		// and inserted after them.
		tx.delete(marketValueSnapshots).run();
		tx.delete(transactions).run();
		tx.delete(recurrenceExclusions).run();
		tx.delete(recurrenceTemplates).run();
		tx.delete(plans).run();
		tx.delete(entities).run();

		for (const entity of data.entities) {
			tx.insert(entities).values(toEntityRow(entity, now)).run();
		}
		for (const plan of data.plans) {
			tx.insert(plans)
				.values({
					...plan,
					created_at: plan.created_at ?? now,
					updated_at: plan.updated_at ?? now,
				})
				.run();
		}
		for (const template of data.recurrenceTemplates) {
			tx.insert(recurrenceTemplates).values(toRecurrenceTemplateRow(template)).run();
			for (const timestamp of template.exclusions ?? []) {
				tx.insert(recurrenceExclusions)
					.values({ template_id: template.id, timestamp })
					.onConflictDoNothing()
					.run();
			}
		}
		insertTransactions(tx, data.transactions, now);
		for (const snapshot of data.marketValueSnapshots) {
			tx.insert(marketValueSnapshots)
				.values({
					...snapshot,
					created_at: snapshot.created_at ?? now,
					updated_at: snapshot.updated_at ?? now,
				})
				.run();
		}
	});
}

/**
 * Relabel every row that carries a currency. Deliberately does NOT touch
 * amount_minor: €10.50 stored as 1050 becomes ¥1,050, not ¥10. Rescaling would
 * need rounding when the target has fewer decimals, which can break split-leg
 * and reservation sums that must add up exactly.
 *
 * No WHERE clause: "make everything this currency" is idempotent and heals any
 * row that has drifted.
 */
export async function setAllCurrencies(currency: string): Promise<void> {
	const db = await getDrizzleDb();
	const updated_at = Date.now();
	db.transaction((tx) => {
		tx.update(entities).set({ currency, updated_at }).run();
		tx.update(transactions).set({ currency, updated_at }).run();
		tx.update(recurrenceTemplates).set({ currency, updated_at }).run();
		tx.update(marketValueSnapshots).set({ currency, updated_at }).run();
	});
}
