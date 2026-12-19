import { useCallback, useMemo, useState } from 'react';
import type { RecurrenceFrequency } from '@/src/types/recurrence';
import type { DatePreset } from '@/src/components/date-quick-presets';
import { shiftCivilDate } from '@/src/utils/date-shift';
import type { SubmitDraft } from '@/src/utils/transaction-submit-plan';

type RepeatEndMode = 'never' | 'until' | 'count';

/** The Repeat section's fields, measured from the transaction date. */
export function useRepeatState(selectedDate: Date) {
	const [isRepeat, setIsRepeat] = useState(false);
	const [frequency, setFrequency] = useState<RecurrenceFrequency>('monthly');
	const [endMode, setEndMode] = useState<RepeatEndMode>('never');
	const [endDate, setEndDate] = useState<Date | null>(null);
	const [showEndDatePicker, setShowEndDatePicker] = useState(false);
	const [endCount, setEndCount] = useState('');

	// A finite end mode with no value would save as "Never" (endDate and
	// endCount both null). Seed a visible default so the value rendered in the
	// picker or input is also the value the save path uses.
	const selectEndMode = (mode: RepeatEndMode) => {
		setEndMode(mode);
		if (mode === 'until' && !endDate) {
			// Seed through `shiftCivilDate` so the default lands on exactly the value
			// the "+1 year" chip computes — `setFullYear` would turn Feb 29 into
			// Mar 1 and leave the seeded default with no chip selected.
			setEndDate(shiftCivilDate(selectedDate, { years: 1 }));
		} else if (mode === 'count' && !endCount) {
			setEndCount('12');
		}
	};

	// Duration presets, not calendar days: the until-date's real question is how
	// long the series should run, measured from the transaction date.
	const endPresets = useMemo(
		(): DatePreset[] => [
			{ key: '1m', label: '+1 month', date: shiftCivilDate(selectedDate, { months: 1 }) },
			{ key: '6m', label: '+6 months', date: shiftCivilDate(selectedDate, { months: 6 }) },
			{ key: '1y', label: '+1 year', date: shiftCivilDate(selectedDate, { years: 1 }) },
		],
		[selectedDate]
	);

	const reset = useCallback(() => {
		setIsRepeat(false);
		setFrequency('monthly');
		setEndMode('never');
		setEndDate(null);
		setShowEndDatePicker(false);
		setEndCount('');
	}, []);

	const draft: SubmitDraft['repeat'] = isRepeat
		? { frequency, endMode, endDate, endCount }
		: null;

	return {
		isRepeat,
		setIsRepeat,
		frequency,
		setFrequency,
		endMode,
		selectEndMode,
		endDate,
		setEndDate,
		showEndDatePicker,
		setShowEndDatePicker,
		endCount,
		setEndCount,
		endPresets,
		reset,
		draft,
	};
}

export type RepeatState = ReturnType<typeof useRepeatState>;
