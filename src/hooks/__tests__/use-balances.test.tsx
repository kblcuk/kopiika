import { renderHook, act } from '@testing-library/react-native';
import type { Entity, Transaction } from '@/src/types';
import { getCurrentPeriod } from '@/src/types';
import { useStore } from '@/src/store';
import { useBalances } from '@/src/hooks/use-balances';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { buildBalanceSeed } from '@/src/store/hydration-seed';

jest.mock('@/src/utils/entity-balances', () => {
	const actual = jest.requireActual('@/src/utils/entity-balances');
	return { ...actual, getEntitiesWithBalance: jest.fn(actual.getEntitiesWithBalance) };
});

const account: Entity = {
	id: 'acc-1',
	type: 'account',
	name: 'Checking',
	currency: 'EUR',
	row: 0,
	position: 0,
};
const category: Entity = {
	id: 'cat-1',
	type: 'category',
	name: 'Food',
	currency: 'EUR',
	row: 0,
	position: 0,
};

const recentRow: Transaction = {
	id: 'recent-1',
	from_entity_id: 'acc-1',
	to_entity_id: 'cat-1',
	amount_minor: 50,
	currency: 'EUR',
	timestamp: Date.now() - 1000,
	note: null,
	is_confirmed: true,
};

// The full-history rows phase 2 would swap in: two old rows summing to the
// same 500 the seed group carries.
const oldRows: Transaction[] = [300, 200].map((amount, i) => ({
	id: `old-${i}`,
	from_entity_id: 'acc-1',
	to_entity_id: 'cat-1',
	amount_minor: amount,
	currency: 'EUR',
	timestamp: Date.now() - 90 * 86_400_000,
	note: null,
	is_confirmed: true,
}));

const seed = buildBalanceSeed(
	[{ from_entity_id: 'acc-1', to_entity_id: 'cat-1', currency: 'EUR', total_minor: 500 }],
	Date.now() - 30 * 86_400_000
);

describe('useBalances with a balance seed', () => {
	beforeEach(() => {
		useStore.setState({
			entities: [account, category],
			plans: [],
			transactions: [recentRow],
			balanceSeed: seed,
			recurrenceTemplates: [],
			marketValueSnapshots: [],
			isFullyHydrated: false,
		});
	});

	it('includes seed rows in derived balances', () => {
		const { result } = renderHook(() => useBalances().account);
		const checking = result.current.find((e) => e.id === 'acc-1');
		expect(checking?.actual).toBe(-550); // -500 seeded - 50 recent outflow
	});

	it('keeps the previous array identity across a value-equal phase-2 swap', () => {
		const { result, rerender } = renderHook(() => useBalances().account);
		const before = result.current;
		act(() => {
			useStore.setState({
				transactions: [recentRow, ...oldRows],
				balanceSeed: [],
				isFullyHydrated: true,
			});
		});
		rerender(undefined);
		expect(result.current).toBe(before);
	});

	it('returns a new result when the swap changes values', () => {
		const { result, rerender } = renderHook(() => useBalances().account);
		const before = result.current;
		act(() => {
			useStore.setState({
				transactions: [
					recentRow,
					...oldRows,
					{ ...recentRow, id: 'extra', amount_minor: 5 },
				],
				balanceSeed: [],
				isFullyHydrated: true,
			});
		});
		rerender(undefined);
		expect(result.current).not.toBe(before);
		expect(result.current.find((e) => e.id === 'acc-1')?.actual).toBe(-555);
	});
});

describe('useBalances sharing one derivation', () => {
	beforeEach(() => {
		useStore.setState({
			entities: [account, category],
			plans: [],
			transactions: [recentRow],
			balanceSeed: [],
			recurrenceTemplates: [],
			marketValueSnapshots: [],
			currentPeriod: getCurrentPeriod(),
		});
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('derives once for all mounted consumers, on mount and on a store change', () => {
		const derive = jest.mocked(getEntitiesWithBalance);
		derive.mockClear();
		renderHook(() => useBalances());
		renderHook(() => useBalances());
		expect(derive).toHaveBeenCalledTimes(1);

		act(() => {
			useStore.setState({ transactions: [{ ...recentRow, amount_minor: 75 }] });
		});
		expect(derive).toHaveBeenCalledTimes(2);
	});

	it('keeps the seed out of the categories of the month it is dated in', () => {
		const seedDate = new Date(2026, 3, 30, 23, 59, 59, 999).getTime();
		useStore.setState({
			currentPeriod: '2026-04',
			transactions: [],
			balanceSeed: [{ ...recentRow, id: 'seed-1', timestamp: seedDate, amount_minor: 900 }],
		});
		const { result } = renderHook(() => useBalances());
		expect(result.current.category[0]).toMatchObject({ id: 'cat-1', actual: 0 });
		expect(result.current.account[0]).toMatchObject({ id: 'acc-1', actual: -900 });
	});

	it('keeps the identity of the types a change did not touch', () => {
		const { result } = renderHook(() => useBalances());
		const before = result.current;
		act(() => {
			useStore.setState({ entities: [account, { ...category, name: 'Groceries' }] });
		});
		expect(result.current.category).not.toBe(before.category);
		expect(result.current.account).toBe(before.account);
	});

	it('moves an occurrence out of upcoming once its day arrives, with the store unchanged', () => {
		jest.useFakeTimers({ now: new Date(2026, 4, 14, 23, 0) });
		useStore.setState({
			currentPeriod: '2026-05',
			transactions: [
				{
					...recentRow,
					timestamp: new Date(2026, 4, 15, 9).getTime(),
					is_confirmed: false,
				},
			],
		});
		const { result, rerender } = renderHook(() => useBalances().category);
		expect(result.current[0]).toMatchObject({ id: 'cat-1', upcoming: 50, unconfirmed: 0 });

		jest.setSystemTime(new Date(2026, 4, 15, 0, 5));
		rerender(undefined);
		expect(result.current[0]).toMatchObject({ id: 'cat-1', upcoming: 0, unconfirmed: 50 });
	});
});
