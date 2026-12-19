import type { Entity, EntityType, Plan, Transaction, MarketValueSnapshot } from '@/src/types';
import type { RecurrenceTemplate, RecurrenceRule } from '@/src/types/recurrence';
import type { BubbleGestureMode } from '@/src/utils/bubble-gestures';

export interface AppState {
	// Data
	entities: Entity[];
	plans: Plan[];
	transactions: Transaction[];
	recurrenceTemplates: RecurrenceTemplate[];
	marketValueSnapshots: MarketValueSnapshot[];
	/** Synthetic (from,to,currency) sums of pre-period confirmed history; only
	 * useEntitiesWithBalance may consume these. Empty once fully hydrated. */
	balanceSeed: Transaction[];

	// UI State
	currentPeriod: string;
	isLoading: boolean;
	/** False between gate-open (phase 1) and full-table hydration (phase 2). */
	isFullyHydrated: boolean;
	draggedEntity: Entity | null;
	incomeVisible: boolean;
	// The single app-wide currency. Derived from row data at hydration;
	// `setAppCurrency` relabels every row through the chokepoint.
	appCurrency: string;
	/** Which board gesture opens quick-add vs. history. Device-local pref. */
	bubbleGestureMode: BubbleGestureMode;

	// Actions
	initialize: () => Promise<void>;
	/** Resolves when phase 2 + startup backfill have finished (immediately if
	 * initialize has not run — callers treat that as "nothing pending"). */
	whenFullyHydrated: () => Promise<void>;
	replaceAllData: (
		entities: Entity[],
		plans: Plan[],
		transactions: Transaction[],
		recurrenceTemplates: RecurrenceTemplate[],
		marketValueSnapshots?: MarketValueSnapshot[]
	) => Promise<void>;
	setCurrentPeriod: (period: string) => void;
	setDraggedEntity: (entity: Entity | null) => void;
	toggleIncomeVisible: () => void;

	// Entity actions
	addEntity: (entity: Entity) => Promise<void>;
	updateEntity: (entity: Entity) => Promise<void>;
	updateEntityWithOptions: (
		entity: Entity,
		options?: { deleteMarketValueSnapshots?: boolean }
	) => Promise<void>;
	deleteEntity: (id: string) => Promise<void>;
	reorderEntitiesByIds: (
		type: EntityType,
		orderedIds: string[],
		maxRows: number
	) => Promise<void>;

	// Plan actions
	setPlan: (plan: Plan) => Promise<void>;
	deletePlan: (id: string) => Promise<void>;

	// Transaction actions
	addTransaction: (transaction: Transaction) => Promise<void>;
	createTransactionBatch: (transactions: Transaction[]) => Promise<void>;
	updateTransaction: (id: string, updates: Omit<Partial<Transaction>, 'id'>) => Promise<void>;
	deleteTransaction: (id: string) => Promise<void>;
	replaceTransactionWithSplit: (originalId: string, rows: Transaction[]) => Promise<void>;

	// Recurrence actions
	addRecurringTransaction: (
		transaction: Omit<Transaction, 'id' | 'series_id'>,
		recurrence: {
			rule: RecurrenceRule;
			endDate?: number | null;
			endCount?: number | null;
		}
	) => Promise<void>;
	backfillRecurringIfStale: () => Promise<void>;
	updateTransactionWithScope: (
		id: string,
		updates: Omit<Partial<Transaction>, 'id'>,
		scope: 'single' | 'future'
	) => Promise<void>;
	deleteTransactionWithScope: (id: string, scope: 'single' | 'future') => Promise<void>;
	deactivateTemplatesForEntity: (entityId: string) => Promise<void>;
	materializeOccurrence: (occurrence: Transaction) => Promise<Transaction>;
	excludeOccurrence: (occurrence: Transaction) => Promise<void>;

	// Confirmation actions
	confirmTransaction: (id: string) => Promise<void>;
	confirmAllDueTransactions: () => Promise<void>;

	// Default account — toggle the default flag; only one account at a time
	setDefaultAccount: (accountId: string | null) => Promise<void>;

	setAppCurrency: (code: string) => Promise<void>;

	setBubbleGestureMode: (mode: BubbleGestureMode) => Promise<void>;

	// Savings reservation action — creates account↔saving transactions to reach
	// `desiredTotalMinor` (integer minor units).
	reserveToSaving: (
		accountEntityId: string,
		savingEntityId: string,
		desiredTotalMinor: number
	) => Promise<void>;

	// Market value snapshot actions
	addMarketValueSnapshot: (snapshot: MarketValueSnapshot) => Promise<void>;
	updateMarketValueSnapshot: (
		id: string,
		updates: { amount_minor?: number; date?: number }
	) => Promise<void>;
	deleteMarketValueSnapshot: (id: string) => Promise<void>;
	deleteAllMarketValueSnapshots: (entityId: string) => Promise<void>;
}

export type StoreGet = () => AppState;
export type StoreSet = (
	partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)
) => void;
