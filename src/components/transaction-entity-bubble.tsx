import { View, Pressable } from 'react-native';
import { Pencil, Plus } from 'lucide-react-native';
import { Text } from './text';
import type { Entity, EntityWithBalance } from '@/src/types';
import { formatAmount } from '@/src/utils/format';
import { getIcon } from '@/src/constants/icon-registry';
import { getEntityColors } from '@/src/utils/entity-colors';
import { colors } from '@/src/theme/colors';
import { getEntityDisplayName } from '@/src/utils/entity-display';

const isEntityWithBalance: (e: Entity | EntityWithBalance | null) => e is EntityWithBalance = (e) =>
	e !== null && 'actual' in e;

interface TransactionEntityBubbleProps {
	/** Null renders a dashed placeholder (quick-add before a pick). */
	entity: Entity | EntityWithBalance | null;
	onPress?: () => void;
	emptyLabel?: string;
	testID?: string;
	/** Shows the entity without the edit affordance, as practice mode does. */
	readOnly?: boolean;
}

/** One side of the form's From → To header: icon, name and balance. */
export function TransactionEntityBubble({
	entity,
	onPress,
	emptyLabel,
	testID,
	readOnly,
}: TransactionEntityBubbleProps) {
	if (!entity) {
		// Placeholder shown in quickAdd mode before entity is selected
		return (
			<Pressable onPress={onPress} testID={testID} className="flex-1 items-center">
				<View
					className="mb-2 h-12 w-12 items-center justify-center rounded-full bg-paper-200"
					style={{
						borderWidth: 1.5,
						borderColor: colors.border.dashed,
						borderStyle: 'dashed',
					}}
				>
					<Plus size={20} color={colors.ink.placeholder} />
				</View>
				<Text className="text-center font-sans text-sm text-ink-muted">
					{emptyLabel ?? 'Pick'}
				</Text>
			</Pressable>
		);
	}
	const IconComponent = getIcon(entity.icon || 'circle');
	const typeColors = getEntityColors(entity.type, entity.color);
	const isTappable = !readOnly && !!onPress;
	let money = null;
	if (isEntityWithBalance(entity)) {
		if (entity.type === 'account' || entity.type === 'saving') money = entity.actual;
		if (entity.type === 'income' || entity.type === 'category') money = entity.remaining;
	}

	return (
		<Pressable
			onPress={onPress}
			disabled={!isTappable}
			testID={testID}
			className="flex-1 items-center"
		>
			<View className="relative">
				<View
					className="mb-2 h-12 w-12 items-center justify-center rounded-full"
					style={{ backgroundColor: typeColors.bgColor }}
				>
					<IconComponent size={20} color={typeColors.iconColor} />
				</View>
				{isTappable && (
					<View className="absolute -bottom-0.5 -right-0.5 h-5 w-5 items-center justify-center rounded-full bg-paper-300">
						<Pencil size={10} color={colors.ink.muted} />
					</View>
				)}
			</View>
			<Text
				className={`text-center font-sans text-sm ${isTappable ? 'text-ink' : 'text-ink-muted'}`}
				numberOfLines={1}
			>
				{getEntityDisplayName(entity)}
			</Text>
			{money !== null && (
				<Text
					className="text-center font-sans text-[10px] text-ink-muted"
					numberOfLines={1}
				>
					{formatAmount(money, entity.currency)}
				</Text>
			)}
		</Pressable>
	);
}
