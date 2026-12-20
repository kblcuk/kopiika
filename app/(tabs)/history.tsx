import { useState, useMemo, useCallback, useDeferredValue, useEffect, useRef } from 'react';
import { showSeriesScopeAlert, type SeriesScope } from '@/src/components/series-action-sheet';
import { View, TextInput, SectionList, ActivityIndicator, Pressable, Alert } from 'react-native';
import { Text } from '@/src/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useFocusEffect, useRouter } from 'expo-router';
import { Search, X, CheckCheck, Upload } from 'lucide-react-native';

import { useStore } from '@/src/store';
import { useAllTimeTransactions, useIsPeriodLoaded } from '@/src/hooks/use-hydrated-history';
import { getCurrentPeriod } from '@/src/types';
import type { Transaction, EntityWithBalance, MarketValueSnapshot } from '@/src/types';
import { PeriodPicker } from '@/src/components/period-picker';
import { EntityFilter } from '@/src/components/entity-filter';
import { ReservationSummary } from '@/src/components/reservation-summary';
import { SnapshotEditorModal } from '@/src/components/snapshot-editor-modal';
import { TransactionRow } from '@/src/components/transaction-row';
import { TransactionModal } from '@/src/components/transaction-modal';
import { formatAmount } from '@/src/utils/format';
import { isEntityDeleted } from '@/src/utils/entity-display';
import { selectHistory, type TransactionSection } from '@/src/utils/history-selectors';
import { pickInitialScrollSectionIndex } from '@/src/utils/history-scroll';
import { consumePendingHistoryFilter } from '@/src/utils/history-nav-signal';
import { colors } from '@/src/theme/colors';
import { TestIDs } from '@/e2e/support/test-ids';

function scrollToInitialSection(
	list: SectionList<Transaction, TransactionSection> | null,
	sections: TransactionSection[]
) {
	const target = pickInitialScrollSectionIndex(sections);
	if (target <= 0) return;
	list?.scrollToLocation({
		sectionIndex: target,
		itemIndex: 0,
		viewPosition: 0,
		animated: false,
	});
}

const EMPTY_HISTORY = { sections: [] as TransactionSection[], totals: null };

export default function HistoryScreen() {
	const router = useRouter();
	const [selectedPeriod, setSelectedPeriod] = useState(getCurrentPeriod());
	const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
	const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
	const [editingSnapshot, setEditingSnapshot] = useState<MarketValueSnapshot | null>(null);
	// null until the user answers the scope prompt in handleEdit. Deleting from
	// the modal now acts on this without prompting, so a default here
	// would silently pick a scope nobody chose.
	const [editScope, setEditScope] = useState<SeriesScope | null>(null);
	const [searchQuery, setSearchQuery] = useState('');
	const deferredPeriod = useDeferredValue(selectedPeriod);
	const deferredSearch = useDeferredValue(searchQuery);
	const listRef = useRef<SectionList<Transaction, TransactionSection>>(null);
	// Tracks the last set of user-driven inputs we applied an initial scroll
	// for. Re-scrolling is gated on this so transactions arriving from
	// background sync don't yank a scrolled-down user back to the top.
	const lastScrollInputKey = useRef<string | null>(null);

	const { transactions, entities, recurrenceTemplates, marketValueSnapshots, appCurrency } =
		useStore(
			useShallow((state) => ({
				transactions: state.transactions,
				entities: state.entities,
				recurrenceTemplates: state.recurrenceTemplates,
				marketValueSnapshots: state.marketValueSnapshots,
				appCurrency: state.appCurrency,
			}))
		);

	// On every focus (including initial mount), consume the pending nav
	// signal and reset to defaults if none. Producers (Dashboard / Summary)
	// set the signal right before router.push('/history'); tab-bar returns
	// have no pending signal and land on "All Entities + current month".
	// Expo Router keeps a tab screen's route params across focuses, so URL params
	// can't tell a fresh push from a tab-bar return.
	useFocusEffect(
		useCallback(() => {
			const pending = consumePendingHistoryFilter();
			setSelectedPeriod(pending?.period || getCurrentPeriod());
			setSelectedEntityId(pending?.entityId || null);
		}, [])
	);

	const isStale = deferredPeriod !== selectedPeriod || deferredSearch !== searchQuery;
	const isPeriodLoaded = useIsPeriodLoaded(deferredPeriod);
	const allTimeTransactions = useAllTimeTransactions();

	const { sections, totals } = useMemo(
		() =>
			isPeriodLoaded
				? selectHistory({
						transactions,
						templates: recurrenceTemplates,
						period: deferredPeriod,
						entityId: selectedEntityId,
						query: deferredSearch,
						now: Date.now(),
					})
				: EMPTY_HISTORY,
		[
			transactions,
			deferredPeriod,
			isPeriodLoaded,
			selectedEntityId,
			deferredSearch,
			recurrenceTemplates,
		]
	);

	// Kept in a ref so the deferred onScrollToIndexFailed retry below always
	// reads the current sections, not the (possibly stale) value captured in
	// its closure at the time the failure fired.
	const sectionsRef = useRef(sections);
	sectionsRef.current = sections;

	useEffect(() => {
		const inputKey = `${deferredPeriod}|${isPeriodLoaded}|${selectedEntityId ?? ''}|${deferredSearch}`;
		if (lastScrollInputKey.current === inputKey) return;
		lastScrollInputKey.current = inputKey;
		scrollToInitialSection(listRef.current, sections);
	}, [sections, deferredPeriod, isPeriodLoaded, selectedEntityId, deferredSearch]);

	// VirtualizedList can fail to resolve a target offset when items haven't
	// been measured yet; retrying after a tick lets layout catch up. Reads
	// from sectionsRef so a retry that fires after the user has navigated
	// (shrinking sections) doesn't ask for an out-of-range sectionIndex.
	const handleScrollToIndexFailed = useCallback(() => {
		setTimeout(() => scrollToInitialSection(listRef.current, sectionsRef.current), 100);
	}, []);

	const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);

	const selectedEntity = selectedEntityId ? (entityMap.get(selectedEntityId) ?? null) : null;
	const isInvestmentSelected =
		selectedEntity?.type === 'account' && selectedEntity?.is_investment;

	const entitySnapshots = useMemo(() => {
		if (!isInvestmentSelected || !selectedEntityId) return [];
		return marketValueSnapshots
			.filter((s) => s.entity_id === selectedEntityId)
			.sort((a, b) => b.date - a.date);
	}, [marketValueSnapshots, selectedEntityId, isInvestmentSelected]);

	const confirmAllDueTransactions = useStore((state) => state.confirmAllDueTransactions);

	const handleConfirmAll = useCallback(async () => {
		try {
			await confirmAllDueTransactions();
		} catch (error) {
			console.error('Failed to confirm due transactions:', error);
			Alert.alert(
				'Could not confirm transactions',
				'Something went wrong. Please try again.'
			);
		}
	}, [confirmAllDueTransactions]);

	const handleEdit = useCallback((transaction: Transaction) => {
		if (transaction.series_id) {
			showSeriesScopeAlert('edit', (scope) => {
				setEditScope(scope);
				setEditingTransaction(transaction);
			});
		} else {
			setEditingTransaction(transaction);
		}
	}, []);

	const handleCloseEdit = () => {
		setEditingTransaction(null);
		setEditScope(null);
	};

	// For the edit modal, we need EntityWithBalance objects
	const getEntityWithBalance = (entityId: string): EntityWithBalance | null => {
		const entity = entityMap.get(entityId);
		if (!entity) return null;
		return { ...entity, planned: 0, actual: 0, remaining: 0, upcoming: 0 };
	};

	const renderItem = useCallback(
		({
			item,
			index,
			section,
		}: {
			item: Transaction;
			index: number;
			section: TransactionSection;
		}) => {
			const fromEntity = entityMap.get(item.from_entity_id);
			const toEntity = entityMap.get(item.to_entity_id);
			const editable = !isEntityDeleted(fromEntity) && !isEntityDeleted(toEntity);

			return (
				<TransactionRow
					transaction={item}
					entityMap={entityMap}
					onEdit={handleEdit}
					index={index}
					isUpcoming={section.isUpcoming}
					isUnconfirmed={section.isUnconfirmed}
					editable={editable}
				/>
			);
		},
		[entityMap, handleEdit]
	);

	const renderSectionHeader = useCallback(
		({ section }: { section: TransactionSection }) =>
			section.isUnconfirmed ? (
				<View className="flex-row items-center justify-between border-paper-300 bg-warning/10 px-5 py-2">
					<Text className="font-sans text-xs uppercase tracking-wider text-warning">
						{section.title}
					</Text>
					<Pressable
						onPress={() => {
							void handleConfirmAll();
						}}
						className="flex-row items-center gap-1 rounded-full bg-warning/15 px-2.5 py-1"
					>
						<CheckCheck size={12} color={colors.warning.DEFAULT} />
						<Text className="font-sans-semibold text-xs text-warning">Confirm All</Text>
					</Pressable>
				</View>
			) : section.isUpcoming ? (
				<View className="border-paper-300 bg-info/10 px-5 py-2">
					<Text className="font-sans text-xs uppercase tracking-wider text-info">
						{section.title}
					</Text>
				</View>
			) : (
				<View className="border-paper-300 bg-paper-100 px-5 py-2">
					<Text className="font-sans text-xs uppercase tracking-wider text-ink-muted">
						{section.title}
					</Text>
				</View>
			),
		[handleConfirmAll]
	);

	const keyExtractor = useCallback((tx: Transaction) => tx.id, []);

	const snapshotList = isInvestmentSelected ? (
		<View className="px-5 pb-8 pt-4" testID="market-value-snapshots-section">
			<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
				Market Value Snapshots
			</Text>
			{entitySnapshots.length === 0 ? (
				<View className="rounded-lg bg-paper-100 px-4 py-4">
					<Text className="font-sans text-sm text-ink-muted">
						No market value snapshots yet. Add one from the account editor.
					</Text>
				</View>
			) : (
				<View className="rounded-lg bg-paper-100">
					{entitySnapshots.map((snapshot, index) => {
						const snapshotDate = new Date(snapshot.date);
						const dateStr = snapshotDate.toLocaleDateString(void 0, {
							year: 'numeric',
							month: 'short',
							day: 'numeric',
						});
						return (
							<Pressable
								key={snapshot.id}
								onPress={() => setEditingSnapshot(snapshot)}
								className={`flex-row items-center justify-between px-4 py-3 ${
									index > 0 ? 'border-t border-paper-300' : ''
								}`}
								testID={`market-value-snapshot-row-${snapshot.id}`}
							>
								<Text
									className="font-sans-semibold text-base text-ink"
									style={{ fontVariant: ['tabular-nums'] }}
								>
									{formatAmount(snapshot.amount_minor, snapshot.currency)}
								</Text>
								<Text className="font-sans text-sm text-ink-muted">{dateStr}</Text>
							</Pressable>
						);
					})}
				</View>
			)}
		</View>
	) : undefined;

	return (
		<SafeAreaView className="flex-1 bg-paper-50" edges={['top']} testID="history-screen">
			{/* Header */}
			<View className="border-b border-paper-300 px-5 py-4">
				<Text className="font-sans-bold text-2xl text-ink">History</Text>
			</View>

			{/* Period picker */}
			<PeriodPicker period={selectedPeriod} onChange={setSelectedPeriod} />

			{/* Entity filter */}
			<View className="pb-3">
				<EntityFilter selectedEntityId={selectedEntityId} onChange={setSelectedEntityId} />
			</View>

			{/* Search */}
			<View className="mx-5 mb-3 flex-row items-center rounded-lg border border-paper-300 bg-paper-100 px-3">
				<Search size={16} color={colors.ink.placeholder} />
				<TextInput
					value={searchQuery}
					onChangeText={setSearchQuery}
					placeholder="Search by note or amount"
					placeholderTextColor={colors.ink.placeholder}
					className="ml-2 flex-1 py-2.5 font-sans text-base text-ink"
					autoCorrect={false}
					returnKeyType="search"
				/>
				{searchQuery.length > 0 && (
					<Pressable onPress={() => setSearchQuery('')} hitSlop={12}>
						<X size={16} color={colors.ink.muted} />
					</Pressable>
				)}
			</View>

			{/* Period totals */}
			<View className="flex-row items-center justify-between border-b border-paper-300 bg-paper-100 px-5 py-2">
				{totals && (
					<Text className="font-sans text-xs text-ink-muted">
						{totals.count} {totals.count === 1 ? 'transaction' : 'transactions'}
					</Text>
				)}
				{totals?.flow && (
					<View className="flex-row gap-4">
						<Text className="font-sans text-xs text-ink-muted">
							In:{' '}
							<Text className="text-positive">
								{formatAmount(
									totals.flow.inflow,
									selectedEntity?.currency ?? appCurrency
								)}
							</Text>
						</Text>
						<Text className="font-sans text-xs text-ink-muted">
							Out:{' '}
							<Text className="text-negative">
								{formatAmount(
									totals.flow.outflow,
									selectedEntity?.currency ?? appCurrency
								)}
							</Text>
						</Text>
					</View>
				)}
			</View>

			{/* Transaction list */}
			<View className="flex-1">
				<SectionList
					ref={listRef}
					testID="history-transaction-list"
					sections={sections}
					renderItem={renderItem}
					renderSectionHeader={renderSectionHeader}
					keyExtractor={keyExtractor}
					stickySectionHeadersEnabled={false}
					initialNumToRender={10}
					maxToRenderPerBatch={6}
					windowSize={5}
					// Explicit false: RN defaults removeClippedSubviews to `true` on
					// Android when the prop is omitted (false on iOS). baaf026 *removed*
					// the prop intending to disable clipping (the suspected cause of
					// dead RNGH taps on recycled rows), which took effect on iOS but
					// silently left clipping on for Android. Setting it explicitly
					// restores the intended behavior on both platforms and keeps
					// scrolled-in rows mounted.
					removeClippedSubviews={false}
					onScrollToIndexFailed={handleScrollToIndexFailed}
					className="flex-1"
					style={isStale ? { opacity: 0.6 } : undefined}
					ListHeaderComponent={
						<>
							{selectedEntity?.type === 'account' && !isInvestmentSelected ? (
								<Pressable
									testID={TestIDs.historyImportButton}
									onPress={() =>
										router.push({
											pathname: '/import/[accountId]',
											params: { accountId: selectedEntity.id },
										})
									}
									className="mx-5 mb-2 mt-3 flex-row items-center justify-center gap-2 rounded-full border border-paper-300 py-2.5"
								>
									<Upload size={16} color={colors.ink.muted} />
									<Text className="font-sans-semibold text-sm text-ink">
										Import transactions
									</Text>
								</Pressable>
							) : null}
							<ReservationSummary
								selectedEntity={selectedEntity}
								entities={entities}
								transactions={allTimeTransactions}
							/>
						</>
					}
					ListFooterComponent={sections.length > 0 ? snapshotList : undefined}
					ListEmptyComponent={
						<View className="flex-1 px-5 py-16">
							{!isPeriodLoaded ? (
								<ActivityIndicator
									size="small"
									color={colors.ink.muted}
									testID="history-loading"
								/>
							) : !isInvestmentSelected ? (
								<Text className="text-center font-sans text-base text-ink-muted">
									{deferredSearch.trim()
										? 'No matching transactions'
										: 'No transactions this period'}
								</Text>
							) : (
								snapshotList
							)}
						</View>
					}
				/>
				{isStale && (
					<ActivityIndicator
						size="small"
						color={colors.ink.muted}
						className="absolute bottom-0 left-0 right-0 top-0 items-center justify-center"
					/>
				)}
			</View>

			{editingSnapshot && (
				<SnapshotEditorModal
					snapshot={editingSnapshot}
					entityName={selectedEntity?.name}
					onClose={() => setEditingSnapshot(null)}
				/>
			)}

			{/* Edit transaction modal */}
			{editingTransaction && (
				<TransactionModal
					visible={true}
					fromEntity={getEntityWithBalance(editingTransaction.from_entity_id)}
					toEntity={getEntityWithBalance(editingTransaction.to_entity_id)}
					onClose={handleCloseEdit}
					existingTransaction={editingTransaction}
					seriesScope={
						editingTransaction.series_id ? (editScope ?? undefined) : undefined
					}
				/>
			)}
		</SafeAreaView>
	);
}
