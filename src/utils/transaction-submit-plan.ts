import type { Entity, Transaction } from '@/src/types';
import type { RecurrenceFrequency, RecurrenceRule } from '@/src/types/recurrence';
import { parseAmountToMinor } from './format';
import {
	buildSavingsReleases,
	buildSplitRows,
	buildTransaction,
	normalizeCreateTimestamp,
	type BuildSavingsReleasesArgs,
	type BuildSplitRowsArgs,
} from './transaction-builder';

type EntityRef = Pick<Entity, 'id' | 'currency'>;
type SeriesScope = 'single' | 'future';

/** What the transaction form holds when Save is pressed. */
export interface SubmitDraft {
	/** The row being edited; absent when creating. */
	existing?: Transaction;
	/** The scope picked when a series occurrence was opened for editing. */
	seriesScope?: SeriesScope;
	date: Date;
	/** Practice mode pins the timestamp, whatever date is picked. */
	practiceTimestamp?: number;
	note: string;
	/** The amount field after resolving any calculator expression. */
	amount: string;
	currency: string;
	fromId: string | null;
	toId: string | null;
	/** The selected entities; null while a picked id has no entity in the store. */
	from: EntityRef | null;
	to: EntityRef | null;
	/** The entity the form was opened from: where orphaned savings releases go. */
	openedFrom: EntityRef | null;
	/** Set in split mode. `from` is null when no source is shown yet. */
	split: {
		from: EntityRef | null;
		totalMinor: number;
		rows: BuildSplitRowsArgs['splits'];
	} | null;
	/** Set when the Repeat toggle is on (create mode only). */
	repeat: {
		frequency: RecurrenceFrequency;
		endMode: 'never' | 'until' | 'count';
		endDate: Date | null;
		endCount: string;
	} | null;
	/** Savings reservations the user chose to fund this transaction from. */
	funded: BuildSavingsReleasesArgs['funded'];
}

type TransactionUpdates = Pick<
	Partial<Transaction>,
	'amount_minor' | 'note' | 'timestamp' | 'from_entity_id' | 'to_entity_id'
>;

/**
 * The store calls one Save resolves to.
 *
 * `invalid`       — nothing to save: an empty split or a non-positive amount.
 * `split-replace` — an edited row becomes the split legs.
 * `create`        — new rows and their savings releases, committed as one batch.
 * `update`        — edit of a single row, with `scope` when it belongs to a series.
 * `recurring`     — a new series; its releases commit as a separate batch after it.
 * `releases-only` — the entity pair is no longer resolvable, so only the savings
 *                   releases (possibly none) are committed.
 */
export type SubmitPlan =
	| { kind: 'invalid'; reason: 'empty-split' | 'invalid-amount' }
	| { kind: 'split-replace'; originalId: string; rows: Transaction[] }
	| { kind: 'create'; transactions: Transaction[] }
	| { kind: 'update'; id: string; updates: TransactionUpdates; scope?: SeriesScope }
	| {
			kind: 'recurring';
			transaction: Omit<Transaction, 'id' | 'series_id'>;
			recurrence: { rule: RecurrenceRule; endDate: number | null; endCount: number | null };
			releases: Transaction[];
	  }
	| { kind: 'releases-only'; releases: Transaction[] };

export function buildSubmitPlan(draft: SubmitDraft, now: Date = new Date()): SubmitPlan {
	const { existing } = draft;
	// An edit keeps the picked date's time-of-day; a new row takes the current
	// time-of-day on the picked day.
	const timestamp =
		draft.practiceTimestamp ??
		(existing ? draft.date.getTime() : normalizeCreateTimestamp(draft.date, now));
	const note = draft.note.trim() || undefined;
	const releasesFor = (account: EntityRef) =>
		buildSavingsReleases({
			accountId: account.id,
			currency: account.currency,
			timestamp,
			funded: draft.funded,
			now: now.getTime(),
		});

	const splitFrom = draft.split?.from;
	if (draft.split && splitFrom) {
		const rows = buildSplitRows({
			fromEntityId: splitFrom.id,
			currency: splitFrom.currency,
			timestamp,
			note,
			splitTotalMinor: draft.split.totalMinor,
			splits: draft.split.rows,
			// Re-splitting a split leg keeps the parent's group: the sub-legs still
			// sum into the same original bank charge.
			splitId: existing?.split_id ?? undefined,
			now: now.getTime(),
		});
		if (rows.length === 0) return { kind: 'invalid', reason: 'empty-split' };
		// The savings funding form is hidden while editing, so an edit-mode
		// split never carries releases.
		if (existing) return { kind: 'split-replace', originalId: existing.id, rows };
		return { kind: 'create', transactions: [...rows, ...releasesFor(splitFrom)] };
	}

	const amountMinor = parseAmountToMinor(draft.amount, draft.currency);
	if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
		return { kind: 'invalid', reason: 'invalid-amount' };
	}

	if (existing) {
		const updates: TransactionUpdates = { amount_minor: amountMinor, note };
		// A scope='future' update broadcasts `timestamp` to every later occurrence
		// (UPDATE … WHERE timestamp >= ?), so an unchanged date must not be sent:
		// it would collapse the whole series onto this row's date.
		if (timestamp !== existing.timestamp) updates.timestamp = timestamp;
		if (draft.fromId && draft.fromId !== existing.from_entity_id)
			updates.from_entity_id = draft.fromId;
		if (draft.toId && draft.toId !== existing.to_entity_id) updates.to_entity_id = draft.toId;
		return draft.seriesScope
			? { kind: 'update', id: existing.id, updates, scope: draft.seriesScope }
			: { kind: 'update', id: existing.id, updates };
	}

	const { from, to } = draft;
	if (!from || !to) {
		const account = from ?? draft.openedFrom;
		return { kind: 'releases-only', releases: account ? releasesFor(account) : [] };
	}

	const row = {
		from_entity_id: from.id,
		to_entity_id: to.id,
		amount_minor: amountMinor,
		currency: from.currency,
		timestamp,
		note,
	};
	if (draft.repeat) {
		const { frequency, endMode, endDate, endCount } = draft.repeat;
		return {
			kind: 'recurring',
			transaction: row,
			recurrence: {
				rule: { type: frequency },
				endDate: endMode === 'until' && endDate ? endDate.getTime() : null,
				endCount: endMode === 'count' && endCount ? parseInt(endCount, 10) : null,
			},
			releases: releasesFor(from),
		};
	}
	return {
		kind: 'create',
		transactions: [buildTransaction(row, now.getTime()), ...releasesFor(from)],
	};
}
