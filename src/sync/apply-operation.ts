import * as db from '@/src/db';
import type { Entity, Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import {
	ensureValid,
	validateTransaction,
	validateUpdate,
} from '@/src/utils/transaction-validation';
import { defaultIsConfirmed } from '@/src/utils/transaction-builder';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import { isEntityActive } from '@/src/utils/entity-display';
import { generateId } from '@/src/utils/ids';
import { civilDateToTimestamp, occurrenceSlotCivilDate } from '@/src/utils/recurrence';
import type { Op, OpResult, OpSource, SeriesExclusion } from './ops';

/**
 * Read-only snapshot the chokepoint validates against. For `local` ops this is
 * the current store state; for future `inbound` ops it will be the local DB
 * state at apply time.
 *
 * Transactions are deliberately absent: until phase-2 hydration lands, the
 * store holds only part of the table, so ops read the rows they
 * need from the DB instead.
 */
export interface ApplyContext {
	entities: Entity[];
	recurrenceTemplates: RecurrenceTemplate[];
}

/**
 * The exclusion to record when a materialized occurrence is deleted or split.
 * Keyed to the occurrence's SLOT (read from its deterministic id), not its
 * timestamp: the user can move an occurrence to another date, and excluding that
 * date would let `backfillRecurrences` resurrect the original slot. Random-id
 * rows carry no slot, so they fall back to their timestamp. Exclusions match by
 * civil date, so the time of day is irrelevant.
 */
function seriesExclusionFor(row: Transaction): SeriesExclusion | undefined {
	if (!row.series_id) return undefined;
	const slot = occurrenceSlotCivilDate(row.id, row.series_id);
	return {
		templateId: row.series_id,
		timestamp: slot ? civilDateToTimestamp(slot) : row.timestamp,
	};
}

/**
 * The single mutation chokepoint. Every transaction-family mutation funnels
 * through here. Today it validates + persists + returns the persisted rows;
 * later PRs add idempotency (op_id), signature verification (inbound),
 * journaling, HLC stamping, and conflict resolution — all inside this function.
 */
export async function applyOperation(
	op: Op,
	source: OpSource,
	ctx: ApplyContext
): Promise<OpResult> {
	// `source` is reserved for future signature-verify + journaling.
	// No behavioural branch in the no-op phase.
	void source;

	switch (op.kind) {
		case 'transaction.create': {
			ensureValid(validateTransaction(op.transaction, ctx.entities));
			const withConfirm = {
				...op.transaction,
				is_confirmed:
					op.transaction.is_confirmed ?? defaultIsConfirmed(op.transaction.timestamp),
			};
			const created = await db.createTransaction(withConfirm);
			return { kind: 'transaction.create', created };
		}
		case 'transaction.batch_create': {
			const prepared = op.transactions.map((tx) => {
				ensureValid(validateTransaction(tx, ctx.entities));
				return {
					...tx,
					is_confirmed: tx.is_confirmed ?? defaultIsConfirmed(tx.timestamp),
				};
			});
			const created = await db.createTransactionBatch(prepared);
			return { kind: 'transaction.batch_create', created };
		}
		case 'transaction.update': {
			const existing = await db.getTransactionById(op.id);
			if (!existing) {
				console.warn(`applyOperation: cannot update unknown transaction: ${op.id}`);
				return { kind: 'transaction.update', updated: null };
			}
			ensureValid(validateUpdate(existing, op.updates, ctx.entities));
			const updated = await db.updateTransaction(op.id, op.updates);
			return { kind: 'transaction.update', updated };
		}
		case 'transaction.delete': {
			const deleted = await db.getTransactionById(op.id);
			if (!deleted) {
				console.warn(`applyOperation: cannot delete unknown transaction: ${op.id}`);
				return { kind: 'transaction.delete', deleted: null };
			}
			const seriesExclusion = seriesExclusionFor(deleted);
			await db.deleteTransaction(op.id, { seriesExclusion });
			return { kind: 'transaction.delete', deleted, seriesExclusion };
		}
		case 'transaction.confirm': {
			const confirmed = await db.confirmTransactionsBatch(op.ids);
			return { kind: 'transaction.confirm', confirmed };
		}
		case 'entity.create': {
			const created = await db.createEntity(op.entity);
			return { kind: 'entity.create', created };
		}
		case 'entity.update': {
			const updated = await db.updateEntity(op.entity, op.options);
			return { kind: 'entity.update', updated };
		}
		case 'entity.delete': {
			if (op.id === BALANCE_ADJUSTMENT_ENTITY_ID) {
				console.warn('Cannot delete system entity');
				return { kind: 'entity.delete', entities: null };
			}
			const entity = ctx.entities.find((e) => e.id === op.id);
			if (!isEntityActive(entity)) {
				return { kind: 'entity.delete', entities: null };
			}
			// deleteEntityAndReindex closes position gaps; re-read the full list to
			// keep ordering consistent with how `initialize` hydrates the store.
			await db.deleteEntityAndReindex(op.id);
			const entities = await db.getAllEntities();
			return { kind: 'entity.delete', entities };
		}
		case 'plan.set': {
			const entityActive = ctx.entities.some(
				(e) => e.id === op.plan.entity_id && isEntityActive(e)
			);
			if (!entityActive) {
				console.warn(`Cannot set plan for non-existent entity: ${op.plan.entity_id}`);
				return { kind: 'plan.set', plan: null };
			}
			const plan = await db.upsertPlan(op.plan);
			return { kind: 'plan.set', plan };
		}
		case 'plan.delete': {
			await db.deletePlan(op.id);
			return { kind: 'plan.delete' };
		}
		case 'reservation.set': {
			const account = ctx.entities.find((e) => e.id === op.accountEntityId);
			const saving = ctx.entities.find((e) => e.id === op.savingEntityId);
			if (!account || !saving) {
				throw new Error(
					`Cannot reserve with non-existent entities: account=${op.accountEntityId}, saving=${op.savingEntityId}`
				);
			}

			// Intent semantics: the op carries the target total; the delta against
			// the local view is computed at apply time (LWW on target).
			const currentNetMinor = await db.getReservationNet(
				op.accountEntityId,
				op.savingEntityId
			);
			const deltaMinor = op.desiredTotalMinor - currentNetMinor;
			if (deltaMinor === 0) return { kind: 'reservation.set', created: null };

			const transaction: Transaction = {
				id: generateId(),
				from_entity_id: deltaMinor > 0 ? op.accountEntityId : op.savingEntityId,
				to_entity_id: deltaMinor > 0 ? op.savingEntityId : op.accountEntityId,
				amount_minor: Math.abs(deltaMinor),
				currency: account.currency,
				timestamp: Date.now(),
			};
			ensureValid(validateTransaction(transaction, ctx.entities));
			const created = await db.createTransaction(transaction);
			return { kind: 'reservation.set', created };
		}
		case 'transaction.split': {
			const original = await db.getTransactionById(op.originalId);
			if (!original) {
				console.warn(`applyOperation: cannot split unknown transaction: ${op.originalId}`);
				return { kind: 'transaction.split', original: null, created: [] };
			}
			const prepared: Transaction[] = op.rows.map((tx) => {
				ensureValid(validateTransaction(tx, ctx.entities));
				return {
					...tx,
					// Split children are never part of the parent series — strip unconditionally.
					series_id: undefined,
					is_confirmed: tx.is_confirmed ?? defaultIsConfirmed(tx.timestamp),
				};
			});
			const seriesExclusion = seriesExclusionFor(original);
			const created = await db.replaceTransactionAtomic(op.originalId, prepared, {
				seriesExclusion,
			});
			return { kind: 'transaction.split', original, created, seriesExclusion };
		}
		case 'recurrence.exclude': {
			await db.addExclusion(op.seriesId, op.timestamp);
			return { kind: 'recurrence.exclude' };
		}
		case 'recurrence.create': {
			// Validate the entity pair the same way backfillRecurrences does —
			// every generated occurrence shares the template's from/to/currency.
			ensureValid(
				validateTransaction(
					{
						from_entity_id: op.template.from_entity_id,
						to_entity_id: op.template.to_entity_id,
						amount_minor: op.template.amount_minor,
						currency: op.template.currency,
					},
					ctx.entities
				)
			);
			const created = await db.createRecurrenceTemplate(op.template);
			return { kind: 'recurrence.create', created };
		}
		case 'recurrence.update_future': {
			const anchor = await db.getTransactionById(op.anchorId);
			if (!anchor) {
				console.warn(
					`applyOperation: cannot scope-update unknown transaction: ${op.anchorId}`
				);
				return { kind: 'recurrence.update_future', template: null, transactions: [] };
			}
			ensureValid(validateUpdate(anchor, op.updates, ctx.entities));

			const seriesId = anchor.series_id;
			if (!seriesId) {
				const updated = await db.updateTransaction(anchor.id, op.updates);
				return {
					kind: 'recurrence.update_future',
					template: null,
					transactions: updated ? [updated] : [],
				};
			}

			// `series_id` has no FK, so an occurrence can outlive its template (e.g. an
			// import dropped it). Update the template only when it still exists, but
			// always apply the edit to this occurrence and the future ones — with no
			// series left there is nothing else to update, so skipping the rows would
			// silently drop the user's edit rather than rejecting it. Mirrors the
			// delete/split orphan tolerance.
			let template: RecurrenceTemplate | null = null;
			if (ctx.recurrenceTemplates.some((t) => t.id === seriesId)) {
				const templateUpdates: Partial<RecurrenceTemplate> = {};
				if (op.updates.amount_minor !== undefined)
					templateUpdates.amount_minor = op.updates.amount_minor;
				if (op.updates.from_entity_id !== undefined)
					templateUpdates.from_entity_id = op.updates.from_entity_id;
				if (op.updates.to_entity_id !== undefined)
					templateUpdates.to_entity_id = op.updates.to_entity_id;
				if (op.updates.note !== undefined) templateUpdates.note = op.updates.note;
				template = await db.updateRecurrenceTemplate(seriesId, templateUpdates);
			} else {
				console.warn(
					`updateTransactionWithScope: recurrence template ${seriesId} not found; updating future occurrences without touching a template`
				);
			}

			const transactions = await db.updateTransactionsBySeriesFuture(
				seriesId,
				anchor.timestamp,
				op.updates
			);
			return { kind: 'recurrence.update_future', template, transactions };
		}
		case 'recurrence.delete_future': {
			const anchor = await db.getTransactionById(op.anchorId);
			if (!anchor) {
				console.warn(
					`applyOperation: cannot scope-delete unknown transaction: ${op.anchorId}`
				);
				return { kind: 'recurrence.delete_future', template: null, deleted: [] };
			}
			if (!anchor.series_id) {
				await db.deleteTransaction(anchor.id);
				return { kind: 'recurrence.delete_future', template: null, deleted: [anchor] };
			}
			const {
				templates: [template = null],
				deleted,
			} = await db.deleteSeriesFuture([anchor.series_id], anchor.timestamp, 'end_date');
			return { kind: 'recurrence.delete_future', template, deleted };
		}
		case 'recurrence.deactivate': {
			const { templates } = await db.deleteSeriesFuture(
				op.seriesIds,
				op.fromTimestamp,
				'soft_delete'
			);
			return { kind: 'recurrence.deactivate', templates };
		}
		case 'market_value.create': {
			const created = await db.createMarketValueSnapshot(op.snapshot);
			return { kind: 'market_value.create', created };
		}
		case 'market_value.update': {
			const updated = await db.updateMarketValueSnapshot(op.id, op.updates);
			return { kind: 'market_value.update', updated };
		}
		case 'market_value.delete': {
			await db.deleteMarketValueSnapshot(op.id);
			return { kind: 'market_value.delete' };
		}
		case 'market_value.delete_all': {
			await db.deleteAllMarketValueSnapshots(op.entityId);
			return { kind: 'market_value.delete_all' };
		}
		case 'currency.set_all': {
			await db.setAllCurrencies(op.currency);
			return { kind: 'currency.set_all', ...(await db.readAllForStore()) };
		}
		case 'import.replace_all': {
			await db.replaceAllData({
				...op,
				transactions: op.transactions.map((tx) => ({
					...tx,
					is_confirmed: tx.is_confirmed ?? defaultIsConfirmed(tx.timestamp),
					// A handle to a reminder in one device's OS schedule: it means
					// nothing on another device, and an import empties this one's.
					notification_id: null,
				})),
			});
			return { kind: 'import.replace_all', ...(await db.readAllForStore()) };
		}
		default: {
			const _exhaustive: never = op;
			throw new Error(`applyOperation: unsupported op kind "${JSON.stringify(_exhaustive)}"`);
		}
	}
}
