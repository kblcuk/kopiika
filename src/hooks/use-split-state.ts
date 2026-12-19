import { useCallback, useMemo, useState } from 'react';
import type { Entity } from '@/src/types';
import { parseAmountToMinor } from '@/src/utils/format';
import { generateId } from '@/src/utils/ids';
import { normalizeNumericInput, sanitizeAmountInput } from '@/src/utils/amount-input';

interface SplitRow {
	id: string;
	toEntityId: string | null;
	// amount is ignored for row 0 (anchor); anchor amount is always derived
	amount: string;
}

/**
 * Split mode's rows and total. Row 0 is the anchor: its amount is always the
 * total minus the other rows, so the legs sum to exactly what was typed.
 */
export function useSplitState(currency: string, maxDecimalPlaces: number) {
	const [isSplitMode, setIsSplitMode] = useState(false);
	const [splits, setSplits] = useState<SplitRow[]>([]);
	const [activeSplitIndex, setActiveSplitIndex] = useState<number | null>(null);
	// Snapshot of the amount when split mode was entered, in integer minor
	// units: drives the anchor calculation.
	const [splitTotalMinor, setSplitTotalMinor] = useState(0);
	// Raw input string while editing the total: preserves trailing/leading
	// separators that the numeric total cannot round-trip (e.g. "5.").
	const [splitTotalDraft, setSplitTotalDraft] = useState('');

	const setTotalDraft = useCallback(
		(v: string) => {
			setSplitTotalDraft(v);
			const n = parseAmountToMinor(sanitizeAmountInput(v, { maxDecimalPlaces }), currency);
			setSplitTotalMinor(Number.isFinite(n) ? n : 0);
		},
		[maxDecimalPlaces, currency]
	);

	const anchorAmountMinor = useMemo(() => {
		if (!isSplitMode) return 0;
		const otherSum = splits.slice(1).reduce((sum, s) => {
			const n = parseAmountToMinor(s.amount, currency);
			return sum + (Number.isFinite(n) ? n : 0);
		}, 0);
		return splitTotalMinor - otherSum;
	}, [isSplitMode, splits, splitTotalMinor, currency]);

	/** Opens split mode with `resolvedAmount` as the total and the anchor on `anchorToEntityId`. */
	const enter = (resolvedAmount: string, anchorToEntityId: string | null) => {
		const totalMinor = parseAmountToMinor(resolvedAmount, currency);
		setSplitTotalMinor(Number.isFinite(totalMinor) ? totalMinor : 0);
		setSplitTotalDraft(resolvedAmount);
		setIsSplitMode(true);
		setSplits([
			{ id: generateId(), toEntityId: anchorToEntityId, amount: '' },
			// Row 1: first user-editable split
			{ id: generateId(), toEntityId: null, amount: '' },
		]);
	};

	/** Leaves split mode; the caller restores the single amount. */
	const exit = () => {
		setIsSplitMode(false);
		setSplits([]);
		setSplitTotalMinor(0);
		setSplitTotalDraft('');
	};

	const reset = useCallback(() => {
		setIsSplitMode(false);
		setSplits([]);
		setSplitTotalMinor(0);
		setSplitTotalDraft('');
		setActiveSplitIndex(null);
	}, []);

	const selectEntity = (entity: Entity) => {
		if (activeSplitIndex === null) return;
		setSplits((prev) =>
			prev.map((s, i) => (i === activeSplitIndex ? { ...s, toEntityId: entity.id } : s))
		);
		setActiveSplitIndex(null);
	};

	// Only non-anchor rows (index > 0) are user-editable
	const changeAmount = (index: number, value: string) => {
		if (index === 0) return;
		setSplits((prev) =>
			prev.map((s, i) =>
				i === index
					? {
							...s,
							amount: normalizeNumericInput(
								sanitizeAmountInput(value, { maxDecimalPlaces })
							),
						}
					: s
			)
		);
	};

	const add = () =>
		setSplits((prev) => [...prev, { id: generateId(), toEntityId: null, amount: '' }]);

	// Minimum: anchor + 1 non-anchor row = 2 total; non-anchor rows only
	const remove = (index: number) => {
		if (index === 0 || splits.length <= 2) return;
		setSplits((prev) => prev.filter((_, i) => i !== index));
	};

	return {
		isSplitMode,
		splits,
		activeSplitIndex,
		setActiveSplitIndex,
		splitTotalMinor,
		splitTotalDraft,
		setTotalDraft,
		anchorAmountMinor,
		enter,
		exit,
		reset,
		selectEntity,
		changeAmount,
		add,
		remove,
	};
}

export type SplitState = ReturnType<typeof useSplitState>;
