import { View, Pressable, Platform } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Calendar } from 'lucide-react-native';
import { Text } from './text';
import { DateQuickPresets, type DatePreset } from './date-quick-presets';
import { colors } from '@/src/theme/colors';
import { formatFullDate } from '@/src/utils/format';
import { shiftCivilDate } from '@/src/utils/date-shift';

interface TransactionDateFieldProps {
	value: Date;
	onChange: (date: Date) => void;
	/** Practice mode shows the date but does not let it change. */
	disabled: boolean;
	/** Android's dialog picker is open. The form owns it so reopening closes it. */
	showPicker: boolean;
	onShowPickerChange: (show: boolean) => void;
}

/** The form's Date row: the platform picker plus Today / Yesterday chips. */
export function TransactionDateField({
	value,
	onChange,
	disabled,
	showPicker,
	onShowPickerChange,
}: TransactionDateFieldProps) {
	const handleChange = (_event: DateTimePickerEvent, date?: Date) => {
		if (Platform.OS === 'android') onShowPickerChange(false);
		if (date) onChange(date);
	};

	// Preset dates carry `value`'s time-of-day onto the target civil day
	// rather than starting from a bare `new Date()`. The create path normalizes
	// time-of-day anyway (`normalizeCreateTimestamp`), but the edit path saves
	// `value.getTime()` raw — without this, tapping "Yesterday" on an
	// existing transaction would silently move its clock time too.
	//
	// Deliberately NOT memoized: it reads the clock. Memoizing on `value`
	// would let a modal left open across midnight keep highlighting "Today" on
	// what is now yesterday. Building two objects per render is cheaper than
	// that staleness.
	const presets = ((): DatePreset[] => {
		const now = new Date();
		const today = new Date(
			now.getFullYear(),
			now.getMonth(),
			now.getDate(),
			value.getHours(),
			value.getMinutes(),
			value.getSeconds(),
			value.getMilliseconds()
		);
		return [
			{ key: 'today', label: 'Today', date: today },
			{ key: 'yesterday', label: 'Yesterday', date: shiftCivilDate(today, { days: -1 }) },
		];
	})();

	return (
		<View className="mb-6">
			<View className="mb-2 flex-row items-center">
				<Text className="font-sans text-sm uppercase tracking-wider text-ink-muted">
					Date
				</Text>
				{value > new Date(new Date().setHours(23, 59, 59, 999)) && (
					<Text className="ml-2 font-sans text-xs text-info">Scheduled</Text>
				)}
			</View>
			{/* One date per row. On iOS the native compact picker IS the value —
					    rendering our own formatted text beside it printed the same date
					    twice. Android has no inline widget, so there the text is the
					    value and tapping it opens the dialog. Neither says "Today": the
					    chips below name the relative day, and the highlighted chip says
					    it more precisely than the text could. */}
			{Platform.OS === 'ios' ? (
				<View
					className="flex-row items-center rounded-lg border border-paper-300 bg-paper-100 px-4 py-2"
					testID="transaction-date-field"
				>
					<Calendar size={20} color={colors.ink.muted} />
					<View className="ml-2">
						{disabled ? (
							<Text
								className="font-sans text-base text-ink"
								testID="transaction-date-display"
							>
								{formatFullDate(value)}
							</Text>
						) : (
							<DateTimePicker
								value={value}
								mode="date"
								display="compact"
								onChange={handleChange}
								accentColor={colors.accent.deeper}
							/>
						)}
					</View>
				</View>
			) : (
				<>
					<Pressable
						onPress={() => onShowPickerChange(true)}
						disabled={disabled}
						className="flex-row items-center rounded-lg border border-paper-300 bg-paper-100 px-4 py-3"
						testID="transaction-date-field"
					>
						<Calendar size={20} color={colors.ink.muted} />
						<Text
							className="ml-3 font-sans text-base text-ink"
							testID="transaction-date-display"
						>
							{formatFullDate(value)}
						</Text>
					</Pressable>
					{showPicker && (
						<DateTimePicker
							value={value}
							disabled={disabled}
							mode="date"
							display="default"
							onChange={handleChange}
						/>
					)}
				</>
			)}
			<DateQuickPresets
				options={presets}
				value={value}
				onSelect={onChange}
				disabled={disabled}
				testIDPrefix="transaction-date-preset"
			/>
		</View>
	);
}
