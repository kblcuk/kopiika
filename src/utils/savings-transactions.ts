import type { Entity, Transaction } from '@/src/types';

/**
 * Net reservation for a specific (account, saving) pair, derived from transactions.
 * Positive = money reserved; zero if more has been released than reserved.
 */
export function getReservationForPair(
	transactions: Transaction[],
	accountId: string,
	savingId: string
): number {
	let net = 0;
	for (const tx of transactions) {
		if (tx.from_entity_id === accountId && tx.to_entity_id === savingId) {
			net += tx.amount_minor;
		} else if (tx.from_entity_id === savingId && tx.to_entity_id === accountId) {
			net -= tx.amount_minor;
		}
	}
	return Math.max(0, net);
}

/**
 * Per-account breakdown of net reservations for a given saving.
 * Only returns entries with positive net amounts.
 */
export function getReservationsForSaving(
	transactions: Transaction[],
	entities: Entity[],
	savingId: string
): { accountEntityId: string; amount: number }[] {
	const accountIds = new Set(entities.filter((e) => e.type === 'account').map((e) => e.id));
	const perAccount = new Map<string, number>();

	for (const tx of transactions) {
		if (tx.to_entity_id === savingId && accountIds.has(tx.from_entity_id)) {
			perAccount.set(
				tx.from_entity_id,
				(perAccount.get(tx.from_entity_id) ?? 0) + tx.amount_minor
			);
		} else if (tx.from_entity_id === savingId && accountIds.has(tx.to_entity_id)) {
			perAccount.set(
				tx.to_entity_id,
				(perAccount.get(tx.to_entity_id) ?? 0) - tx.amount_minor
			);
		}
	}

	return Array.from(perAccount.entries())
		.filter(([, amount]) => amount > 0)
		.map(([accountEntityId, amount]) => ({ accountEntityId, amount }));
}

type SavingReservation = { savingEntityId: string; amount: number };

/**
 * Per-saving breakdown of net reservations for a given account.
 * Only returns entries with positive net amounts.
 */
export function getReservationsForAccount(
	transactions: Transaction[],
	entities: Entity[],
	accountId: string
): SavingReservation[] {
	return getReservationsByAccount(transactions, entities).get(accountId) ?? [];
}

/**
 * `getReservationsForAccount` for every account, in one pass. A saving that
 * released more than it received is left out, so it never reduces what the
 * account holds in another saving.
 */
export function getReservationsByAccount(
	transactions: Transaction[],
	entities: Entity[]
): Map<string, SavingReservation[]> {
	const savingIds = new Set(entities.filter((e) => e.type === 'saving').map((e) => e.id));
	const netByAccount = new Map<string, Map<string, number>>();

	for (const tx of transactions) {
		const isReserve = savingIds.has(tx.to_entity_id);
		if (isReserve === savingIds.has(tx.from_entity_id)) continue;
		const accountId = isReserve ? tx.from_entity_id : tx.to_entity_id;
		const savingId = isReserve ? tx.to_entity_id : tx.from_entity_id;
		let nets = netByAccount.get(accountId);
		if (!nets) {
			nets = new Map();
			netByAccount.set(accountId, nets);
		}
		const amount = isReserve ? tx.amount_minor : -tx.amount_minor;
		nets.set(savingId, (nets.get(savingId) ?? 0) + amount);
	}

	const reservations = new Map<string, SavingReservation[]>();
	for (const [accountId, nets] of netByAccount) {
		reservations.set(
			accountId,
			Array.from(nets)
				.filter(([, amount]) => amount > 0)
				.map(([savingEntityId, amount]) => ({ savingEntityId, amount }))
		);
	}
	return reservations;
}
