import { View, TextInput, Pressable } from 'react-native';
import { Pencil, Plus, Split, X } from 'lucide-react-native';
import { Text } from './text';
import { ToggleChip } from './toggle-chip';
import type { EntityWithBalance } from '@/src/types';
import { colors } from '@/src/theme/colors';
import { formatAmount, formatAmountForInput, getCurrencySymbol } from '@/src/utils/format';
import { getIcon } from '@/src/constants/icon-registry';
import { getEntityColors } from '@/src/utils/entity-colors';
import { sharedNumericTextInputProps, styles, textInputClassNames } from '../styles/text-input';
import type { SplitState } from '@/src/hooks/use-split-state';

interface SplitSectionProps {
	splitState: SplitState;
	entities: EntityWithBalance[];
	currency: string;
	disabled: boolean;
	/** Enters split mode, or merges the legs back into one amount. */
	onToggle: () => void;
}

export function SplitSection({
	splitState,
	entities,
	currency,
	disabled,
	onToggle,
}: SplitSectionProps) {
	const {
		isSplitMode,
		splits,
		anchorAmountMinor,
		setActiveSplitIndex,
		changeAmount,
		add,
		remove,
	} = splitState;
	return (
		<View className="mb-6">
			<ToggleChip
				active={isSplitMode}
				onPress={onToggle}
				disabled={disabled}
				icon={Split}
				label="Split"
				articleId="splits"
				testID="split-toggle-button"
			/>

			{isSplitMode && (
				<View className="mt-3 overflow-hidden rounded-lg border border-paper-300 bg-paper-100">
					{splits.map((split, index) => {
						const splitEntity = split.toEntityId
							? entities.find((e) => e.id === split.toEntityId)
							: null;
						const typeColors = splitEntity
							? getEntityColors(splitEntity.type, splitEntity.color)
							: null;
						const IconComponent = splitEntity
							? getIcon(splitEntity.icon || 'circle')
							: null;
						const isAnchor = index === 0;

						return (
							<View
								key={split.id}
								className="flex-row items-center px-3 py-2.5"
								style={
									index > 0
										? {
												borderTopWidth: 1,
												borderTopColor: colors.border.light,
											}
										: undefined
								}
								testID={`split-row-${index}`}
							>
								{/* Entity chip */}
								<Pressable
									onPress={() => setActiveSplitIndex(index)}
									className="mr-3 flex-row items-center rounded-full bg-paper-200 px-2 py-1"
									style={{ maxWidth: 140 }}
									testID={`split-entity-${index}`}
								>
									{splitEntity && typeColors && IconComponent ? (
										<>
											<View
												className="mr-1.5 h-5 w-5 items-center justify-center rounded-full"
												style={{
													backgroundColor: typeColors.bgColor,
												}}
											>
												<IconComponent
													size={11}
													color={typeColors.iconColor}
												/>
											</View>
											<Text
												className="font-sans text-sm text-ink"
												numberOfLines={1}
												style={{ flexShrink: 1 }}
											>
												{splitEntity.name}
											</Text>
										</>
									) : (
										<Text className="font-sans text-sm text-ink-muted">
											Pick category
										</Text>
									)}
									<Pencil
										size={9}
										color={colors.ink.placeholder}
										style={{
											marginLeft: 4,
											flexShrink: 0,
										}}
									/>
								</Pressable>

								{/* Amount area */}
								{isAnchor ? (
									// Anchor: auto-computed, read-only
									<View
										className="flex-1 flex-row items-center justify-end"
										testID="split-anchor-amount"
									>
										<Text
											className="font-sans-semibold text-lg"
											style={{
												color:
													anchorAmountMinor >= 0
														? colors.ink.light
														: colors.negative.DEFAULT,
											}}
										>
											{formatAmount(anchorAmountMinor, currency)}
										</Text>
										<Text className="ml-1 font-sans text-xs text-ink-muted">
											auto
										</Text>
									</View>
								) : (
									// Non-anchor: editable + "use remaining" chip
									<View className="flex-1 flex-row items-center justify-end">
										{!split.amount && anchorAmountMinor > 0 && (
											<Pressable
												onPress={() =>
													changeAmount(
														index,
														formatAmountForInput(
															anchorAmountMinor,
															currency
														)
													)
												}
												className="mr-2 rounded-full bg-paper-200 px-2 py-0.5"
												testID={`split-remaining-chip-${index}`}
											>
												<Text className="font-sans text-xs text-positive">
													→ {formatAmount(anchorAmountMinor, currency)}
												</Text>
											</Pressable>
										)}
										<TextInput
											{...sharedNumericTextInputProps}
											value={split.amount}
											onChangeText={(v) => changeAmount(index, v)}
											placeholder="0"
											keyboardType="numeric"
											className={textInputClassNames.inlineAmountInput}
											style={[
												styles.input,
												{
													textAlign: 'right',
													minWidth: 48,
												},
											]}
											placeholderTextColor={colors.ink.placeholder}
											testID={`split-amount-${index}`}
										/>
									</View>
								)}

								<Text className="ml-1 font-sans text-sm text-ink-muted">
									{getCurrencySymbol(currency)}
								</Text>

								{/* Remove (non-anchor only, disabled at minimum) */}
								{!isAnchor && (
									<Pressable
										onPress={() => remove(index)}
										disabled={splits.length <= 2}
										hitSlop={12}
										className="ml-2"
										testID={`split-remove-${index}`}
									>
										<X
											size={16}
											color={
												splits.length <= 2
													? colors.border.DEFAULT
													: colors.ink.placeholder
											}
										/>
									</Pressable>
								)}
							</View>
						);
					})}

					{/* Add split */}
					<Pressable
						onPress={add}
						className="flex-row items-center px-3 py-2.5"
						style={{
							borderTopWidth: 1,
							borderTopColor: colors.border.light,
						}}
						testID="split-add-button"
					>
						<Plus size={14} color={colors.ink.muted} />
						<Text className="ml-2 font-sans text-sm text-ink-muted">Add split</Text>
					</Pressable>
				</View>
			)}
		</View>
	);
}
