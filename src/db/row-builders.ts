import type { Entity, Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import type { entities, recurrenceTemplates, transactions } from './drizzle-schema';

// Columns are listed one by one because the in-memory types carry fields that
// must not reach a row (`isVirtual`, `exclusions`). `Required` makes a column
// missing from a list a type error; otherwise SQLite would fill it with NULL.

export function toTransactionRow(
	transaction: Transaction,
	now: number
): Required<typeof transactions.$inferInsert> {
	return {
		id: transaction.id,
		from_entity_id: transaction.from_entity_id,
		to_entity_id: transaction.to_entity_id,
		amount_minor: transaction.amount_minor,
		currency: transaction.currency,
		timestamp: transaction.timestamp,
		note: transaction.note ?? null,
		series_id: transaction.series_id ?? null,
		split_id: transaction.split_id ?? null,
		is_confirmed: transaction.is_confirmed ?? true,
		notification_id: transaction.notification_id ?? null,
		created_at: transaction.created_at ?? now,
		updated_at: transaction.updated_at ?? now,
	};
}

export function toEntityRow(entity: Entity, now: number): Required<typeof entities.$inferInsert> {
	return {
		id: entity.id,
		type: entity.type,
		name: entity.name,
		currency: entity.currency,
		icon: entity.icon ?? null,
		color: entity.color ?? null,
		row: entity.row,
		position: entity.position,
		include_in_total: entity.include_in_total ?? true,
		is_deleted: entity.is_deleted ?? false,
		is_default: entity.is_default ?? false,
		is_investment: entity.is_investment ?? false,
		created_at: entity.created_at ?? now,
		updated_at: entity.updated_at ?? now,
	};
}

export function toRecurrenceTemplateRow(
	template: RecurrenceTemplate
): Required<typeof recurrenceTemplates.$inferInsert> {
	return {
		id: template.id,
		from_entity_id: template.from_entity_id,
		to_entity_id: template.to_entity_id,
		amount_minor: template.amount_minor,
		currency: template.currency,
		note: template.note ?? null,
		rule: template.rule,
		start_date: template.start_date,
		end_date: template.end_date ?? null,
		end_count: template.end_count ?? null,
		is_deleted: template.is_deleted ?? false,
		created_at: template.created_at,
		updated_at: template.updated_at ?? template.created_at,
	};
}
