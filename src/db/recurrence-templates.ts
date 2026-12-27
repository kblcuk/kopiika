import { eq, and, or, gte, lt, max } from 'drizzle-orm';
import type { Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { getDrizzleDb } from './drizzle-client';
import { recurrenceTemplates, transactions } from './drizzle-schema';
import { getAllExclusionsByTemplate } from './recurrence-exclusions';
import { toRecurrenceTemplateRow } from './row-builders';

/**
 * Update-input shape. Forbidding `id`, `created_at`, and `updated_at` at
 * the type level prevents a spread-style caller from rewriting
 * write-time metadata. `updated_at` is owned by the helper; `created_at`
 * must never change after insert.
 *
 * `exclusions` is also forbidden here — exclusions live in their own table
 * and are added via `addExclusion` in `recurrence-exclusions.ts`,
 * not via a template-row update.
 */
export type RecurrenceTemplateUpdate = Omit<
	Partial<RecurrenceTemplate>,
	'id' | 'created_at' | 'updated_at' | 'exclusions'
>;

// `is_deleted` alone is low-cardinality. Consider composite indexes
// `(is_deleted, from_entity_id)` / `(is_deleted, to_entity_id)` to make
// `getActiveTemplatesForEntity` queries cheap as the table grows.
export async function getAllRecurrenceTemplates(): Promise<RecurrenceTemplate[]> {
	const db = await getDrizzleDb();
	return await db
		.select()
		.from(recurrenceTemplates)
		.where(eq(recurrenceTemplates.is_deleted, false));
}

/**
 * Active templates as the store holds them. `getAllRecurrenceTemplates` alone
 * lacks `exclusions`, so putting its rows into the store clears every exclusion.
 * Templates without any get an empty array.
 */
export async function getAllTemplatesWithExclusions(): Promise<RecurrenceTemplate[]> {
	const [templates, exclusionsByTemplate] = await Promise.all([
		getAllRecurrenceTemplates(),
		getAllExclusionsByTemplate(),
	]);
	return templates.map((t) => ({ ...t, exclusions: exclusionsByTemplate.get(t.id) ?? [] }));
}

export async function getRecurrenceTemplateById(id: string): Promise<RecurrenceTemplate | null> {
	const db = await getDrizzleDb();
	const result = await db
		.select()
		.from(recurrenceTemplates)
		.where(eq(recurrenceTemplates.id, id))
		.limit(1);
	return result[0] ?? null;
}

export async function createRecurrenceTemplate(
	template: RecurrenceTemplate
): Promise<RecurrenceTemplate> {
	const db = await getDrizzleDb();
	const [row] = await db
		.insert(recurrenceTemplates)
		.values(toRecurrenceTemplateRow(template))
		.returning();
	return row!;
}

export async function updateRecurrenceTemplate(
	id: string,
	updates: RecurrenceTemplateUpdate
): Promise<RecurrenceTemplate | null> {
	const db = await getDrizzleDb();
	const updateData: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(updates)) {
		if (value === undefined) continue;
		// Belt-and-suspenders against `any`-typed callers.
		if (key === 'created_at' || key === 'updated_at' || key === 'id' || key === 'exclusions')
			continue;
		updateData[key] = value;
	}
	if (Object.keys(updateData).length === 0) return null;
	updateData.updated_at = Date.now();
	const [row] = await db
		.update(recurrenceTemplates)
		.set(updateData)
		.where(eq(recurrenceTemplates.id, id))
		.returning();
	return row ?? null;
}

/**
 * Delete each series' occurrences from `fromTimestamp` onward and retire its
 * template, all in a single SQLite transaction. Committed separately, a failure
 * in between would leave the occurrences gone but the template active and
 * unbounded, so backfill would re-materialize them on next launch. Batching several
 * series keeps a mid-way failure from committing the earlier ones while the
 * store still shows them.
 *
 * - `'end_date'` (recurrence.delete_future): end the series at its last
 *   surviving occurrence, or soft-delete it when none survive. The survivor is
 *   read here rather than from the store, whose transactions can still be the
 *   partial phase-1 snapshot.
 * - `'soft_delete'` (recurrence.deactivate): soft-delete unconditionally.
 *
 * The `is_deleted = false` guard lives in the UPDATE itself, so a missing or
 * already-deleted template is left out of `templates` and keeps its `updated_at`.
 */
export async function deleteSeriesFuture(
	seriesIds: readonly string[],
	fromTimestamp: number,
	retire: 'end_date' | 'soft_delete'
): Promise<{ templates: RecurrenceTemplate[]; deleted: Transaction[] }> {
	const db = await getDrizzleDb();
	return db.transaction((tx) => {
		const templates: RecurrenceTemplate[] = [];
		const deleted: Transaction[] = [];
		for (const seriesId of seriesIds) {
			deleted.push(
				...tx
					.delete(transactions)
					.where(
						and(
							eq(transactions.series_id, seriesId),
							gte(transactions.timestamp, fromTimestamp)
						)
					)
					.returning()
					.all()
			);

			const lastSurvivor =
				retire === 'end_date'
					? tx
							.select({ timestamp: max(transactions.timestamp) })
							.from(transactions)
							.where(
								and(
									eq(transactions.series_id, seriesId),
									lt(transactions.timestamp, fromTimestamp)
								)
							)
							.all()[0]?.timestamp
					: null;
			const [row] = tx
				.update(recurrenceTemplates)
				.set({
					...(lastSurvivor == null ? { is_deleted: true } : { end_date: lastSurvivor }),
					updated_at: Date.now(),
				})
				.where(
					and(
						eq(recurrenceTemplates.id, seriesId),
						eq(recurrenceTemplates.is_deleted, false)
					)
				)
				.returning()
				.all();
			if (row) templates.push(row);
		}
		return { templates, deleted };
	});
}

export async function getActiveTemplatesForEntity(entityId: string): Promise<RecurrenceTemplate[]> {
	const db = await getDrizzleDb();
	return await db
		.select()
		.from(recurrenceTemplates)
		.where(
			and(
				eq(recurrenceTemplates.is_deleted, false),
				or(
					eq(recurrenceTemplates.from_entity_id, entityId),
					eq(recurrenceTemplates.to_entity_id, entityId)
				)
			)
		);
}
