import { useEffect, useState } from 'react';

/**
 * The net reservation from the account to the saving, as `read` returns it.
 * Null while it loads and while either id is missing.
 *
 * The reservation form submits this value plus the typed amount as the target
 * total. The store copy of transactions lacks pre-period rows until phase-2
 * hydration finishes, so a store-derived value would make the op release
 * money: `read` must see the whole table.
 */
export function useReservationNet(
	accountId: string | undefined,
	savingId: string | undefined,
	read: (accountId: string, savingId: string) => Promise<number>
): number | null {
	const key = accountId && savingId ? `${accountId}:${savingId}` : null;
	const [loaded, setLoaded] = useState<{ key: string; net: number } | null>(null);
	useEffect(() => {
		// Reopening the same pair must not show the value from before the last submit.
		setLoaded(null);
		if (!key || !accountId || !savingId) return;
		let cancelled = false;
		read(accountId, savingId).then(
			(net) => {
				if (!cancelled) setLoaded({ key, net });
			},
			(error: unknown) => console.error('Could not read the current reservation:', error)
		);
		return () => {
			cancelled = true;
		};
	}, [key, accountId, savingId, read]);
	return loaded !== null && loaded.key === key ? loaded.net : null;
}
