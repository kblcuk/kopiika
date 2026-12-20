import { getPeriodRange } from '@/src/types';
import type { Transaction } from '@/src/types';
import type { RecurrenceTemplate } from '@/src/types/recurrence';
import { amountMatchesSearch, formatAmount } from '@/src/utils/format';
import { isDue } from '@/src/utils/due';
import { shiftCivilDate } from '@/src/utils/date-shift';
import { toCivilDate } from '@/src/utils/recurrence';
import { deriveVirtualOccurrences } from '@/src/utils/recurrence-derivation';

export interface TransactionSection {
	title: string;
	data: Transaction[];
	isUpcoming?: boolean;
	isUnconfirmed?: boolean;
}

interface HistoryTotals {
	/** Confirmed past rows in the period; Upcoming and Needs Confirmation don't count. */
	count: number;
	/** Money into and out of the filtered entity; null when no entity is filtered. */
	flow: { inflow: number; outflow: number } | null;
}

interface SelectHistoryInput {
	transactions: Transaction[];
	templates: RecurrenceTemplate[];
	period: string;
	entityId: string | null;
	query: string;
	now: number;
}

// Takes rows already sorted newest first; keeps that order within each day.
function groupTransactionsByDay(sorted: Transaction[], now: number): TransactionSection[] {
	const groups = new Map<string, Transaction[]>();
	for (const tx of sorted) {
		const key = toCivilDate(tx.timestamp);
		const group = groups.get(key);
		if (group) group.push(tx);
		else groups.set(key, [tx]);
	}

	const today = toCivilDate(now);
	const yesterday = toCivilDate(shiftCivilDate(new Date(now), { days: -1 }).getTime());
	const label = (day: string, timestamp: number) => {
		if (day === today) return 'Today';
		if (day === yesterday) return 'Yesterday';
		return new Date(timestamp).toLocaleDateString(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
		});
	};
	return Array.from(groups, ([day, txs]) => ({
		title: label(day, txs[0]!.timestamp),
		data: txs,
	}));
}

function periodTotals(past: Transaction[], entityId: string | null): HistoryTotals {
	if (!entityId) return { count: past.length, flow: null };
	let inflow = 0;
	let outflow = 0;
	for (const tx of past) {
		if (tx.to_entity_id === entityId) inflow += tx.amount_minor;
		if (tx.from_entity_id === entityId) outflow += tx.amount_minor;
	}
	return { count: past.length, flow: { inflow, outflow } };
}

/**
 * The History list for one period: an Upcoming section (not yet due, furthest
 * first), a Needs Confirmation section (due but unconfirmed, oldest first),
 * then one section per day of confirmed rows. Takes one `now` for every
 * comparison, so a row on the due boundary cannot miss both lists.
 */
export function selectHistory({
	transactions,
	templates,
	period,
	entityId,
	query,
	now,
}: SelectHistoryInput): { sections: TransactionSection[]; totals: HistoryTotals } {
	const { start, end } = getPeriodRange(period);
	const needle = query.trim().toLowerCase();

	const exclusionsByTemplate = new Map(
		templates.map((t) => [t.id, new Set((t.exclusions ?? []).map(toCivilDate))])
	);
	const virtual = deriveVirtualOccurrences(
		templates,
		exclusionsByTemplate,
		transactions,
		start,
		end,
		now
	);

	const past: Transaction[] = [];
	const upcoming: Transaction[] = [];
	const unconfirmed: Transaction[] = [];

	for (const tx of [...transactions, ...virtual]) {
		if (entityId && tx.from_entity_id !== entityId && tx.to_entity_id !== entityId) continue;
		if (tx.timestamp < start || tx.timestamp > end) continue;
		// Amounts match against the formatted string the user sees, ignoring the
		// decimal separator, so "44.3" and "44,3" find the same row on any locale.
		if (
			needle &&
			!tx.note?.toLowerCase().includes(needle) &&
			!amountMatchesSearch(formatAmount(tx.amount_minor, tx.currency), needle)
		) {
			continue;
		}

		if (!isDue(tx.timestamp, now)) upcoming.push(tx);
		else if (tx.is_confirmed === false) unconfirmed.push(tx);
		else past.push(tx);
	}

	upcoming.sort((a, b) => b.timestamp - a.timestamp);
	unconfirmed.sort((a, b) => a.timestamp - b.timestamp);
	past.sort((a, b) => b.timestamp - a.timestamp);

	const sections: TransactionSection[] = [];
	if (upcoming.length > 0) sections.push({ title: 'Upcoming', data: upcoming, isUpcoming: true });
	if (unconfirmed.length > 0) {
		sections.push({ title: 'Needs Confirmation', data: unconfirmed, isUnconfirmed: true });
	}
	sections.push(...groupTransactionsByDay(past, now));

	return { sections, totals: periodTotals(past, entityId) };
}
