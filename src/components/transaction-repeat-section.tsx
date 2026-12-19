import { View, TextInput, Pressable, Platform } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Calendar, Repeat } from 'lucide-react-native';
import { Text } from './text';
import { ToggleChip } from './toggle-chip';
import { DateQuickPresets } from './date-quick-presets';
import { colors } from '@/src/theme/colors';
import { sharedNumericTextInputProps, styles, textInputClassNames } from '../styles/text-input';
import type { RepeatState } from '@/src/hooks/use-repeat-state';

interface RepeatSectionProps {
	repeat: RepeatState;
	/** The transaction date: the earliest end date the picker allows. */
	selectedDate: Date;
	disabled: boolean;
}

export function RepeatSection({ repeat, selectedDate, disabled }: RepeatSectionProps) {
	return (
		<View className="mb-6">
			<ToggleChip
				active={repeat.isRepeat}
				onPress={() => repeat.setIsRepeat((v) => !v)}
				disabled={disabled}
				icon={Repeat}
				label="Repeat"
				articleId="recurring"
				testID="repeat-toggle"
			/>

			{repeat.isRepeat && (
				<View className="mt-3 rounded-lg border border-paper-300 bg-paper-100 p-3">
					{/* Frequency */}
					<Text className="mb-2 font-sans text-xs uppercase tracking-wider text-ink-muted">
						Frequency
					</Text>
					<View className="mb-4 flex-row gap-2">
						{(['daily', 'weekly', 'monthly', 'yearly'] as const).map((freq) => (
							<Pressable
								key={freq}
								onPress={() => repeat.setFrequency(freq)}
								className={`flex-1 items-center rounded-lg py-2 ${
									repeat.frequency === freq ? 'bg-accent' : 'bg-paper-200'
								}`}
								testID={`repeat-freq-${freq}`}
							>
								<Text
									className={`font-sans text-sm capitalize ${
										repeat.frequency === freq
											? 'text-on-color'
											: 'text-ink-muted'
									}`}
								>
									{freq}
								</Text>
							</Pressable>
						))}
					</View>

					{/* End condition */}
					<Text className="mb-2 font-sans text-xs uppercase tracking-wider text-ink-muted">
						Ends
					</Text>
					<View className="mb-4 flex-row gap-2">
						{(['never', 'until', 'count'] as const).map((mode) => (
							<Pressable
								key={mode}
								onPress={() => repeat.selectEndMode(mode)}
								className={`flex-1 items-center rounded-lg py-2 ${
									repeat.endMode === mode ? 'bg-accent' : 'bg-paper-200'
								}`}
								testID={`repeat-end-${mode}`}
							>
								<Text
									className={`font-sans text-sm ${
										repeat.endMode === mode ? 'text-on-color' : 'text-ink-muted'
									}`}
								>
									{mode === 'never'
										? 'Never'
										: mode === 'until'
											? 'Until date'
											: 'After N'}
								</Text>
							</Pressable>
						))}
					</View>

					{repeat.endMode === 'until' && (
						<View className="mb-4">
							{/* `repeat.endDate ?? selectedDate` leaves every chip
										    unselected when no end date is set: all three presets
										    are strictly after the transaction date. */}
							<DateQuickPresets
								options={repeat.endPresets}
								value={repeat.endDate ?? selectedDate}
								onSelect={repeat.setEndDate}
								testIDPrefix="transaction-repeat-end-preset"
							/>
							{Platform.OS === 'ios' ? (
								<DateTimePicker
									value={repeat.endDate ?? new Date()}
									mode="date"
									display="compact"
									onChange={(_, date) => date && repeat.setEndDate(date)}
									minimumDate={selectedDate}
									accentColor={colors.accent.deeper}
								/>
							) : (
								<>
									<Pressable
										onPress={() => repeat.setShowEndDatePicker(true)}
										className="flex-row items-center rounded-lg border border-paper-300 bg-paper-200 px-3 py-2"
									>
										<Calendar size={16} color={colors.ink.muted} />
										<Text className="ml-2 font-sans text-sm text-ink">
											{repeat.endDate
												? repeat.endDate.toLocaleDateString(undefined, {
														month: 'short',
														day: 'numeric',
														year: 'numeric',
													})
												: 'Pick end date'}
										</Text>
									</Pressable>
									{repeat.showEndDatePicker && (
										<DateTimePicker
											value={repeat.endDate ?? new Date()}
											mode="date"
											display="default"
											onChange={(event, date) => {
												repeat.setShowEndDatePicker(false);
												if (event.type === 'set' && date) {
													repeat.setEndDate(date);
												}
											}}
											minimumDate={selectedDate}
										/>
									)}
								</>
							)}
						</View>
					)}

					{repeat.endMode === 'count' && (
						<View className="mb-4">
							<TextInput
								{...sharedNumericTextInputProps}
								value={repeat.endCount}
								onChangeText={repeat.setEndCount}
								placeholder="Number of times"
								keyboardType="number-pad"
								className={textInputClassNames.input}
								style={styles.input}
								placeholderTextColor={colors.ink.placeholder}
								testID="repeat-end-count-input"
							/>
						</View>
					)}
				</View>
			)}
		</View>
	);
}
