import { useState, useMemo, useDeferredValue } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { Text } from '@/src/components/text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useRouter } from 'expo-router';

import { useStore } from '@/src/store';
import { useAllTimeTransactions, useIsPeriodLoaded } from '@/src/hooks/use-hydrated-history';
import { getEntitiesWithBalance } from '@/src/utils/entity-balances';
import { getCurrentPeriod } from '@/src/types';
import type { EntityWithBalance } from '@/src/types';
import { PeriodPicker } from '@/src/components/period-picker';
import { ProgressBar } from '@/src/components/progress-bar';
import { AllocationPieChart, type AllocationPieSlice } from '@/src/components/allocation-pie-chart';
import { formatAmount, getProgressPercent, isOverspent } from '@/src/utils/format';
import { getIcon } from '@/src/constants/icon-registry';
import { getEntityColors } from '@/src/utils/entity-colors';
import { assignSliceColors } from '@/src/utils/chart-slice-colors';
import { setPendingHistoryFilter } from '@/src/utils/history-nav-signal';
import { colors } from '@/src/theme/colors';

/** Returns the N months before `currentPeriod`, oldest first (e.g. ['2025-11','2025-12','2026-01']). */
function getPriorPeriods(currentPeriod: string, count: number): string[] {
	const [year, month] = currentPeriod.split('-').map(Number) as [number, number];
	return Array.from({ length: count }, (_, i) => {
		const offset = count - i; // count-1 months ago … 1 month ago
		const d = new Date(year, month - 1 - offset, 1);
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
	});
}

/**
 * 4-bar sparkline showing monthly actuals oldest→newest (left→right).
 * Only rendered for entities where monthly trends are meaningful (income / category).
 */
function MiniSparkline({
	values,
	planned,
	testID,
}: {
	values: number[];
	planned: number;
	testID: string;
}) {
	if (values.every((v) => v === 0)) return null;

	const max = Math.max(...values, planned > 0 ? planned : 1);

	return (
		<View
			testID={testID}
			style={{ flexDirection: 'row', alignItems: 'flex-end', height: 20, gap: 2 }}
		>
			{values.map((val, i) => {
				const isCurrent = i === values.length - 1;
				const isOver = planned > 0 && val > planned;
				const heightPx = Math.max(2, Math.round((val / max) * 18));
				const color = isOver
					? colors.negative.DEFAULT
					: planned > 0
						? colors.positive.DEFAULT
						: colors.ink.placeholder;
				const opacity = isCurrent ? 1 : 0.25 + (i / (values.length - 1)) * 0.45;
				return (
					<View
						key={i}
						style={{
							width: 5,
							height: heightPx,
							borderRadius: 2,
							backgroundColor: color,
							opacity,
						}}
					/>
				);
			})}
		</View>
	);
}

interface SummaryRowProps {
	entity: EntityWithBalance;
	/** 4-element array of monthly actuals oldest→newest. Sparkline shown for income/category. */
	trendValues?: number[];
	onPress: () => void;
}

function SummaryRow({ entity, trendValues, onPress }: SummaryRowProps) {
	const IconComponent = getIcon(entity.icon || 'circle');

	const overspent = isOverspent(entity.actual, entity.planned);
	const progress = getProgressPercent(entity.actual, entity.planned);
	const typeColors = getEntityColors(entity.type, entity.color);
	const showSparkline =
		trendValues !== undefined && (entity.type === 'income' || entity.type === 'category');

	return (
		<Pressable onPress={onPress} className="border-b border-paper-200 px-5 py-4">
			<View className="flex-row items-center">
				{/* Icon */}
				<View
					className="mr-3 h-12 w-12 items-center justify-center rounded-full"
					style={{ backgroundColor: typeColors.bgColor }}
				>
					<IconComponent size={20} color={typeColors.iconColor} />
				</View>

				{/* Content */}
				<View className="flex-1">
					{/* Name and amounts row */}
					<View className="mb-2 flex-row items-baseline justify-between">
						<Text className="font-sans-semibold text-base text-ink">{entity.name}</Text>
						<View className="flex-row items-baseline gap-2">
							<Text
								className={`font-sans-semibold text-base ${
									overspent ? 'text-negative' : 'text-ink'
								}`}
							>
								{formatAmount(entity.actual, entity.currency)}
							</Text>
							<Text className="font-sans text-sm text-ink-muted">
								/ {formatAmount(entity.planned, entity.currency)}
							</Text>
						</View>
					</View>

					{/* Progress bar + optional sparkline */}
					<View className="flex-row items-center gap-3">
						<View className="flex-1">
							<ProgressBar
								progress={progress}
								inverse={entity.type === 'saving'}
								planned={entity.planned}
							/>
						</View>
						{showSparkline && (
							<MiniSparkline
								values={trendValues!}
								planned={entity.planned}
								testID={`summary-trend-${entity.id}`}
							/>
						)}
					</View>
				</View>
			</View>
		</Pressable>
	);
}

interface SectionProps {
	title: string;
	entities: EntityWithBalance[];
	/** Monthly trend maps, oldest first, used for sparklines */
	trendActuals?: Map<string, number>[];
	chartSlices?: AllocationPieSlice[];
	onEntityPress: (entity: EntityWithBalance) => void;
	currency: string;
}

function Section({
	title,
	entities,
	trendActuals,
	chartSlices,
	onEntityPress,
	currency,
}: SectionProps) {
	if (entities.length === 0) return null;

	const totalActual = entities.reduce((s, e) => s + e.actual, 0);
	const totalPlanned = entities.reduce((s, e) => s + e.planned, 0);

	return (
		<View>
			{/* Section header with totals */}
			<View className="flex-row items-center justify-between bg-paper-100 px-5 py-2">
				<Text className="font-sans text-xs uppercase tracking-wider text-ink-muted">
					{title}
				</Text>
				{totalPlanned > 0 && (
					<Text className="font-sans text-xs text-ink-muted">
						<Text
							className={
								totalActual > totalPlanned ? 'text-negative' : 'text-ink-light'
							}
						>
							{formatAmount(totalActual, currency)}
						</Text>
						{' / '}
						{formatAmount(totalPlanned, currency)}
					</Text>
				)}
			</View>

			{chartSlices && chartSlices.length > 0 && (
				<AllocationPieChart
					slices={chartSlices}
					currency={currency}
					totalLabel={title}
					onSlicePress={(slice) => {
						const entity = entities.find((e) => e.id === slice.id);
						if (entity) onEntityPress(entity);
					}}
					testID={`summary-${title.toLowerCase()}-pie-chart`}
				/>
			)}

			{/* Section items */}
			{entities.map((entity) => {
				const trendValues = trendActuals?.map((m) => m.get(entity.id) ?? 0);
				return (
					<SummaryRow
						key={entity.id}
						entity={entity}
						trendValues={trendValues}
						onPress={() => onEntityPress(entity)}
					/>
				);
			})}
		</View>
	);
}

export default function SummaryScreen() {
	const router = useRouter();
	const [selectedPeriod, setSelectedPeriod] = useState(getCurrentPeriod());

	// Defer the period the derivations read so a month switch never
	// blocks the JS thread. The balance derivation and the ~50-row + pie render
	// run at low priority against `deferredPeriod`, keeping the picker
	// responsive; `isStale` dims the content while the deferred pass catches up.
	// Mirrors history.tsx.
	const deferredPeriod = useDeferredValue(selectedPeriod);
	const isStale = deferredPeriod !== selectedPeriod;
	const priorPeriods = useMemo(() => getPriorPeriods(deferredPeriod, 3), [deferredPeriod]);
	const isPeriodLoaded = useIsPeriodLoaded(deferredPeriod);
	// The trend months are contiguous, so the oldest one decides.
	const areTrendsLoaded = useIsPeriodLoaded(priorPeriods[0]!);

	const { entities, plans, transactions, appCurrency } = useStore(
		useShallow((state) => ({
			entities: state.entities,
			plans: state.plans,
			transactions: state.transactions,
			appCurrency: state.appCurrency,
		}))
	);

	const handleEntityPress = (entity: EntityWithBalance) => {
		setPendingHistoryFilter({ entityId: entity.id, period: selectedPeriod });
		router.push('/history');
	};

	// Canonical derivation — single authoritative path shared with the dashboard
	const categories = useMemo(
		() =>
			[
				...getEntitiesWithBalance(
					entities,
					plans,
					transactions,
					deferredPeriod,
					'category'
				),
			].sort((a, b) => b.actual - a.actual || a.row - b.row || a.position - b.position),
		[entities, plans, transactions, deferredPeriod]
	);

	// Savings balances are all-time, so they read the seed for the history
	// phase 1 has not loaded yet.
	const allTimeTransactions = useAllTimeTransactions();
	const savings = useMemo(
		() =>
			[
				...getEntitiesWithBalance(
					entities,
					plans,
					allTimeTransactions,
					deferredPeriod,
					'saving'
				),
			].sort((a, b) => b.actual - a.actual || a.row - b.row || a.position - b.position),
		[entities, plans, allTimeTransactions, deferredPeriod]
	);

	const categoryChartSlices = useMemo(() => {
		const visible = categories.filter((entity) => entity.actual > 0);
		const sliceColors = assignSliceColors(visible);
		return visible.map((entity, index) => ({
			id: entity.id,
			label: entity.name,
			value: entity.actual,
			color: sliceColors[index]!,
		}));
	}, [categories]);

	// Sparkline trend: 3 prior months + selected period (categories only).
	// Each `getEntitiesWithBalance` call is a single pass over
	// transactions, so these 4 calls are cheap; no combined-map optimization needed.
	const trendActuals = useMemo(() => {
		if (!areTrendsLoaded) return undefined;
		const allPeriods = [...priorPeriods, deferredPeriod];
		return allPeriods.map((period) => {
			const cats = getEntitiesWithBalance(entities, plans, transactions, period, 'category');
			const map = new Map<string, number>();
			for (const e of cats) map.set(e.id, e.actual);
			return map;
		});
	}, [entities, plans, transactions, priorPeriods, deferredPeriod, areTrendsLoaded]);

	return (
		<SafeAreaView className="flex-1 bg-paper-50" edges={['top']}>
			{/* Header */}
			<View className="border-b border-paper-300 px-5 py-4">
				<Text className="font-sans-bold text-2xl text-ink">Summary</Text>
			</View>

			{/* Period picker */}
			<PeriodPicker period={selectedPeriod} onChange={setSelectedPeriod} />

			{/* Content */}
			<View className="flex-1">
				<ScrollView className="flex-1" style={isStale ? { opacity: 0.6 } : undefined}>
					{!isPeriodLoaded ? (
						<View className="items-center px-5 py-16" testID="summary-loading">
							<ActivityIndicator size="small" color={colors.ink.muted} />
						</View>
					) : categories.length === 0 && savings.length === 0 ? (
						<View className="flex-1 items-center justify-center px-5 py-16">
							<Text className="font-sans text-base text-ink-muted">
								No data this period
							</Text>
						</View>
					) : (
						<>
							<Section
								title="Categories"
								entities={categories}
								trendActuals={trendActuals}
								chartSlices={categoryChartSlices}
								onEntityPress={handleEntityPress}
								currency={appCurrency}
							/>
							<Section
								title="Savings"
								entities={savings}
								onEntityPress={handleEntityPress}
								currency={appCurrency}
							/>
						</>
					)}
				</ScrollView>
				{isStale && (
					<ActivityIndicator
						size="small"
						color={colors.ink.muted}
						className="absolute bottom-0 left-0 right-0 top-0 items-center justify-center"
					/>
				)}
			</View>
		</SafeAreaView>
	);
}
