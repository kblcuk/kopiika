import { useState, useEffect, useRef, useMemo, useCallback, type ReactNode } from 'react';
import { View, TextInput, Pressable, Platform, Alert, type TextInputInstance } from 'react-native';
import { Text } from './text';
import {
	KeyboardAwareScrollView,
	KeyboardController,
	KeyboardExtender,
} from 'react-native-keyboard-controller';
import { TransactionEntryFields } from './transaction-entry-fields';
import { RepeatSection } from './transaction-repeat-section';
import { TransactionEntityBubble } from './transaction-entity-bubble';
import { TransactionDateField } from './transaction-date-field';
import { SplitSection } from './transaction-split-section';
import { useSplitState } from '@/src/hooks/use-split-state';
import { useTransactionDelete } from '@/src/hooks/use-transaction-delete';
import { useRepeatState } from '@/src/hooks/use-repeat-state';
import { PageSheetModal } from './page-sheet-modal';
import { ArrowRight, CircleCheck } from 'lucide-react-native';

import type { Entity, EntityWithBalance, Transaction } from '@/src/types';
import { formatAmount, formatAmountForInput, parseAmountToMinor } from '@/src/utils/format';
import type { useStore } from '@/src/store';
import { sharedTextInputProps, styles, textInputClassNames } from '../styles/text-input';
import {
	getValidFromEntities,
	getValidToEntities,
	TransactionValidationError,
} from '@/src/utils/transaction-validation';
import { buildSubmitPlan } from '@/src/utils/transaction-submit-plan';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import { EntitySelectionSheet } from './entity-selection-sheet';
import { SavingsFundingForm, type SavingsFundingHandle } from './savings-funding-form';
import { OperatorToolbar } from './operator-toolbar';
import { colors } from '@/src/theme/colors';
import { isEntityActive } from '@/src/utils/entity-display';
import { useExpressionInput } from '@/src/hooks/use-expression-input';

import { getCurrencyDecimalPlaces } from '@/src/utils/currency-precision';
import {
	getQuickAddKind,
	seedQuickAddSelection,
	type QuickAddKind,
} from '@/src/utils/quick-add-kinds';
import { type SeriesScope } from './series-action-sheet';

type PersonalState = ReturnType<typeof useStore.getState>;
type TransactionFormBindings = Pick<
	PersonalState,
	| 'createTransactionBatch'
	| 'updateTransaction'
	| 'updateTransactionWithScope'
	| 'deleteTransaction'
	| 'deleteTransactionWithScope'
	| 'materializeOccurrence'
	| 'excludeOccurrence'
	| 'replaceTransactionWithSplit'
	| 'addRecurringTransaction'
	| 'appCurrency'
> & {
	entities: EntityWithBalance[];
	allTimeTransactions: Transaction[];
	getEntities: () => Entity[];
	getTransaction: (id: string) => Transaction | undefined;
	confirmTransactionFlow: (transaction: Transaction) => Promise<void>;
};
export interface TransactionFormProps {
	visible: boolean;
	fromEntity: EntityWithBalance | null;
	toEntity: EntityWithBalance | null;
	onClose: () => void;
	existingTransaction?: Transaction;
	/** Opens in quick-add mode: entity pickers shown upfront, no drag required */
	quickAdd?: boolean;
	/**
	 * Which "+" mini-menu row opened this form. Narrows both pickers
	 * to that flow's entity types and seeds whatever the board makes
	 * unambiguous. Without it quick-add stays unfiltered, as it was before the
	 * menu existed.
	 */
	quickAddKind?: QuickAddKind;
	seriesScope?: SeriesScope;
	bindings: TransactionFormBindings;
	practice?: {
		initialAmountMinor?: number;
		timestamp: number;
		header?: ReactNode;
		guidance?: ReactNode;
	};
}

export function TransactionForm({
	visible,
	fromEntity,
	toEntity,
	onClose,
	existingTransaction,
	quickAdd,
	quickAddKind,
	seriesScope,
	bindings,
	practice,
}: TransactionFormProps) {
	const [amount, setAmount] = useState('');
	const [note, setNote] = useState('');
	const [selectedDate, setSelectedDate] = useState(new Date());
	const [showDatePicker, setShowDatePicker] = useState(false);
	const repeat = useRepeatState(selectedDate);
	const resetRepeat = repeat.reset;
	const [selectedFromId, setSelectedFromId] = useState<string | null>(null);
	const [selectedToId, setSelectedToId] = useState<string | null>(null);
	const [showFromSheet, setShowFromSheet] = useState(false);
	const [showToSheet, setShowToSheet] = useState(false);

	// Savings funding — portion of typed amount sourced from savings reservations
	// (integer minor units)
	const [totalFundedMinor, setTotalFundedMinor] = useState(0);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const inputRef = useRef<TextInputInstance>(null);
	const fundingRef = useRef<SavingsFundingHandle>(null);

	const {
		createTransactionBatch,
		updateTransaction,
		updateTransactionWithScope,
		materializeOccurrence,
		replaceTransactionWithSplit,
		addRecurringTransaction,
		appCurrency,
		confirmTransactionFlow,
		entities,
	} = bindings;
	const latestBindings = useRef(bindings);
	latestBindings.current = bindings;
	const openingCurrency = fromEntity?.currency ?? appCurrency;
	const active = useRef(false);
	const submitting = useRef(false);
	const openingVersion = useRef(0);
	const [submitError, setSubmitError] = useState('');
	const closeSaved = () => {
		if (!active.current) return;
		active.current = false;
		void KeyboardController.dismiss();
		onClose();
	};

	const isEditing = !!existingTransaction;

	const selectedFromEntity = useMemo(
		() => (selectedFromId ? (entities.find((e) => e.id === selectedFromId) ?? null) : null),
		[selectedFromId, entities]
	);

	const selectedToEntity = useMemo(
		() => (selectedToId ? (entities.find((e) => e.id === selectedToId) ?? null) : null),
		[selectedToId, entities]
	);

	// In quickAdd mode, currency follows the selected from-entity
	const currency =
		existingTransaction?.currency ??
		selectedFromEntity?.currency ??
		fromEntity?.currency ??
		appCurrency;

	const maxDecimalPlaces = useMemo(() => getCurrencyDecimalPlaces(currency), [currency]);
	const split = useSplitState(currency, maxDecimalPlaces);
	const {
		isSplitMode,
		splits,
		activeSplitIndex,
		splitTotalMinor,
		splitTotalDraft,
		anchorAmountMinor,
		setTotalDraft: setSplitTotalDraft,
		reset: resetSplit,
	} = split;

	const amountExpr = useExpressionInput(
		isSplitMode ? splitTotalDraft : amount,
		useCallback(
			(v: string) => {
				if (isSplitMode) {
					setSplitTotalDraft(v);
				} else {
					setAmount(v);
				}
			},
			[isSplitMode, setSplitTotalDraft]
		),
		{ maxDecimalPlaces }
	);

	const validFromEntities = useMemo(() => {
		if (!selectedToEntity) return [];
		return getValidFromEntities(entities, selectedToEntity, currency);
	}, [selectedToEntity, entities, currency]);

	// The mini-menu row this form was opened for, if any.
	const kindSpec = useMemo(
		() => (quickAddKind ? getQuickAddKind(quickAddKind) : null),
		[quickAddKind]
	);

	// In quickAdd mode, valid from-sources are income + account entities (things
	// that can send money) — narrowed further to the kind's own types when the
	// form was opened from the mini-menu.
	const quickAddFromEntities = useMemo(() => {
		if (!quickAdd) return [];
		const allowed = kindSpec?.fromTypes ?? ['income', 'account', 'category'];
		return entities.filter(
			(e) =>
				allowed.includes(e.type) &&
				isEntityActive(e) &&
				e.id !== BALANCE_ADJUSTMENT_ENTITY_ID
		);
	}, [quickAdd, kindSpec, entities]);

	const validToEntities = useMemo(() => {
		if (!selectedFromEntity) return [];
		const valid = getValidToEntities(
			entities,
			selectedFromEntity,
			currency,
			selectedFromId ?? undefined
		);
		if (!kindSpec) return valid;
		return valid.filter((e) => kindSpec.toTypes.includes(e.type));
	}, [selectedFromEntity, entities, currency, selectedFromId, kindSpec]);

	// Valid targets for split entity picker
	const validSplitTargets = useMemo(() => {
		const source = selectedFromEntity ?? fromEntity;
		if (!source) return [];
		return getValidToEntities(entities, source, currency);
	}, [selectedFromEntity, fromEntity, entities, currency]);

	useEffect(() => {
		openingVersion.current++;
		active.current = visible;
		submitting.current = false;
		setSubmitError('');
		if (visible) {
			if (existingTransaction) {
				setAmount(
					formatAmountForInput(
						existingTransaction.amount_minor,
						existingTransaction.currency
					)
				);
				setNote(existingTransaction.note ?? '');
				setSelectedDate(new Date(existingTransaction.timestamp));
				setSelectedFromId(existingTransaction.from_entity_id);
				setSelectedToId(existingTransaction.to_entity_id);
			} else {
				setAmount(
					practice?.initialAmountMinor === undefined
						? ''
						: formatAmountForInput(practice.initialAmountMinor, openingCurrency)
				);
				setNote('');
				setSelectedDate(new Date(practice?.timestamp ?? Date.now()));
				// Pre-fill with default account in quickAdd mode; a mini-menu kind
				// seeds both sides as far as the board makes them unambiguous.
				const currentEntities = latestBindings.current.getEntities();
				const seed = kindSpec ? seedQuickAddSelection(kindSpec, currentEntities) : null;
				const defaultAccount =
					quickAdd && !kindSpec
						? currentEntities.find(
								(e) => e.type === 'account' && e.is_default && !e.is_deleted
							)
						: null;
				setSelectedFromId(fromEntity?.id ?? seed?.fromId ?? defaultAccount?.id ?? null);
				setSelectedToId(toEntity?.id ?? seed?.toId ?? null);
			}
			setShowDatePicker(false);
			setShowFromSheet(false);
			setShowToSheet(false);
			resetSplit();
			setTotalFundedMinor(0);
			setIsSubmitting(false);
			resetRepeat();
			const ref = amountExpr.inputRef;
			const timer = setTimeout(() => {
				if (active.current) ref.current?.focus();
			}, 100);
			return () => {
				active.current = false;
				clearTimeout(timer);
			};
		}
	}, [
		visible,
		existingTransaction,
		quickAdd,
		kindSpec,
		amountExpr.inputRef,
		fromEntity?.id,
		toEntity?.id,
		practice?.initialAmountMinor,
		practice?.timestamp,
		openingCurrency,
		resetRepeat,
		resetSplit,
	]);

	const handleFromSelect = (entity: Entity) => {
		setSelectedFromId(entity.id);
		let toInvalidated = false;
		if (selectedToId) {
			// The currency this picks *becomes* — mirrors the `currency` memo,
			// which follows the selected source unless editing pins it. Using the
			// render-time `currency` instead would judge the destination against
			// the previous source, and a seeded destination can now outlive an
			// empty source, where that fell back to the app currency.
			const nextCurrency = existingTransaction?.currency ?? entity.currency;
			const validTos = getValidToEntities(entities, entity, nextCurrency, entity.id);
			if (!validTos.some((e) => e.id === selectedToId)) {
				setSelectedToId(null);
				toInvalidated = true;
			}
		}
		// Automatically advance to the to-entity picker when needed
		if (toInvalidated || (!isEditing && !selectedToId)) {
			setTimeout(() => setShowToSheet(true), 350);
		}
	};

	const handleToSelect = (entity: Entity) => {
		setSelectedToId(entity.id);
		// Focus amount field after picking destination
		if (!isEditing) {
			setTimeout(() => amountExpr.inputRef.current?.focus(), 350);
		}
	};

	// ── Split mode handlers ───────────────────────────────────────────────────

	const handleEnterSplitMode = () =>
		// The anchor follows the current selection (handles edit and post-picker create)
		split.enter(amountExpr.resolve(), selectedToId ?? toEntity?.id ?? null);

	// Collapse split mode back to single transaction
	const handleMerge = () => {
		split.exit();
		// Restore the amount the user had typed before entering split mode
		setAmount(splitTotalMinor > 0 ? formatAmountForInput(splitTotalMinor, currency) : '');
		setTimeout(() => amountExpr.inputRef.current?.focus(), 50);
	};

	// ── Delete ────────────────────────────────────────────────────────────────

	const handleDelete = useTransactionDelete(existingTransaction, seriesScope, onClose, bindings);

	// ── Cancel ────────────────────────────────────────────────────────────────

	const handleCancel = useCallback(() => {
		active.current = false;
		openingVersion.current++;
		void KeyboardController.dismiss();
		onClose();
	}, [onClose]);

	// ── Guard: require entities ───────────────────────────────────────────────

	if (isEditing) {
		if (!existingTransaction || !selectedFromId || !selectedToId) return null;
	} else if (!quickAdd) {
		if (!fromEntity || !toEntity) return null;
	}

	// All modes track selection via state; prop entities are fallback for first render
	const displayFromEntity = selectedFromEntity ?? fromEntity;
	const displayToEntity = selectedToEntity ?? toEntity;

	const getSuggestedAmount = (): number | null => {
		if (isEditing || !fromEntity || !toEntity || isSplitMode) return null;
		// Hide if user changed entities from the DnD originals
		if (displayFromEntity?.id !== fromEntity.id || displayToEntity?.id !== toEntity.id)
			return null;
		if (fromEntity.type === 'income')
			return fromEntity.remaining > 0 ? fromEntity.remaining : null;
		if (fromEntity.type === 'account' && toEntity.type === 'saving')
			return toEntity.remaining > 0 ? toEntity.remaining : null;
		return null;
	};
	const suggestedAmount = getSuggestedAmount();

	const entitiesSelected = !!(selectedFromId && selectedToId);

	const canSave = isSplitMode
		? // At least one saveable transaction: anchor with entity & positive amount, or any non-anchor with entity & positive amount
			(splits[0]?.toEntityId != null && anchorAmountMinor > 0) ||
			splits.slice(1).some((s) => s.toEntityId && parseAmountToMinor(s.amount, currency) > 0)
		: !!(amount && parseAmountToMinor(amount, currency) > 0) && entitiesSelected;

	// ── Submit ────────────────────────────────────────────────────────────────

	// Resolves to `true` only when the edit was persisted and the modal closed.
	// "Confirm now" chains off that: a failed or rejected save must not go on to
	// confirm.
	const handleSubmit = async (): Promise<boolean> => {
		if (submitting.current || !active.current) return false;
		const version = openingVersion.current;
		submitting.current = true;
		setIsSubmitting(true);
		setSubmitError('');

		// Resolve any pending calculator expression before submitting.
		// The split branches don't consume `resolvedAmount` (they use `splitTotal`);
		// calling .resolve() here still has the desired side effect of flushing the
		// pending expression in all paths.
		const resolvedAmount = amountExpr.resolve({ rejectInvalid: true });

		try {
			// Editing a virtual occurrence: materialize it into a real row first so
			// every downstream edit path (split, scoped update, plain update) acts on
			// a persisted row addressed by its deterministic id.
			if (existingTransaction?.isVirtual) {
				await materializeOccurrence(existingTransaction);
			}

			const plan = buildSubmitPlan({
				existing: existingTransaction,
				seriesScope,
				date: selectedDate,
				practiceTimestamp: practice?.timestamp,
				note,
				amount: resolvedAmount,
				currency,
				fromId: selectedFromId,
				toId: selectedToId,
				from: selectedFromEntity,
				to: selectedToEntity,
				openedFrom: fromEntity,
				split: isSplitMode
					? {
							from: displayFromEntity,
							totalMinor: splitTotalMinor,
							rows: splits.map((s) => ({
								toEntityId: s.toEntityId,
								amount: s.amount,
							})),
						}
					: null,
				repeat: repeat.draft,
				funded: fundingRef.current?.getFundedReservations() ?? [],
			});

			switch (plan.kind) {
				case 'invalid':
					if (plan.reason === 'invalid-amount' && practice)
						setSubmitError('Enter a valid amount or expression.');
					setIsSubmitting(false);
					return false;
				case 'split-replace':
					await replaceTransactionWithSplit(plan.originalId, plan.rows);
					break;
				case 'create':
					await createTransactionBatch(plan.transactions);
					break;
				case 'update':
					if (plan.scope)
						await updateTransactionWithScope(plan.id, plan.updates, plan.scope);
					else await updateTransaction(plan.id, plan.updates);
					break;
				case 'recurring':
					await addRecurringTransaction(plan.transaction, plan.recurrence);
					if (plan.releases.length > 0) await createTransactionBatch(plan.releases);
					break;
				case 'releases-only':
					if (plan.releases.length > 0) await createTransactionBatch(plan.releases);
					break;
			}
			if (version === openingVersion.current) closeSaved();
			return true;
		} catch (error) {
			console.error('Failed to save transaction:', error);
			const detail =
				error instanceof TransactionValidationError
					? error.message
					: 'Could not save the transaction. Please try again.';
			if (active.current && version === openingVersion.current) {
				if (practice) setSubmitError(error instanceof Error ? error.message : detail);
				else Alert.alert('Save failed', detail);
			}
			return false;
		} finally {
			if (version === openingVersion.current) {
				submitting.current = false;
				if (active.current) setIsSubmitting(false);
			}
		}
	};

	// ── Confirm now ───────────────────────────────────────────────────────────

	/**
	 * A scheduled charge can land before its date. Pending form edits are
	 * saved through the normal submit path FIRST — the button sits in the same
	 * scroll region as the editable fields, so confirming the stored values would
	 * silently discard whatever the user just typed. The button is gated on the
	 * same `canSave` as Save, so an invalid form can never reach this path.
	 *
	 * An untouched form skips the save entirely: a no-op update would still churn
	 * `updated_at` and the reminder fingerprint.
	 *
	 * The confirm flow itself asks before rewriting the date when the transaction
	 * is ahead of schedule, so this stays a single button.
	 */
	const handleConfirmNow = () => {
		if (!existingTransaction) return;
		const target = existingTransaction;

		// Resolve a pending calculator expression the same way the save path does,
		// so the comparison below sees the value that would actually be written
		// ("10+5" reads as 105 unresolved, which could look unchanged).
		const resolvedAmount = amountExpr.resolve();
		const hasPendingEdits =
			parseAmountToMinor(resolvedAmount, currency) !== target.amount_minor ||
			(note.trim() || undefined) !== (target.note ?? undefined) ||
			selectedDate.getTime() !== target.timestamp ||
			selectedFromId !== target.from_entity_id ||
			selectedToId !== target.to_entity_id;

		if (!hasPendingEdits) {
			void KeyboardController.dismiss();
			onClose();
			void confirmTransactionFlow(target);
			return;
		}

		void (async () => {
			// handleSubmit owns the keyboard dismissal, the close and the failure
			// Alert; when it fails the modal stays open with the edits intact and
			// there is nothing to confirm. A series edit routes through
			// `updateTransactionWithScope` with the scope chosen when the occurrence
			// was opened, so nothing re-prompts here.
			if (!(await handleSubmit())) return;
			// Confirm the SAVED row, never the prop this modal was opened with: the
			// flow reads the timestamp to decide whether this is an early confirm,
			// and reads `isVirtual` to decide whether to materialize.
			const saved = bindings.getTransaction(target.id);
			await confirmTransactionFlow(saved ?? target);
		})();
	};

	// ── Render ────────────────────────────────────────────────────────────────

	return (
		<PageSheetModal visible={visible} onRequestClose={handleCancel}>
			{practice?.header}
			{/* Header */}
			<View className="border-b border-paper-300 px-5 py-4">
				<Text className="font-sans-semibold text-base text-ink">
					{isEditing
						? 'Edit Transaction'
						: quickAdd
							? 'Add Transaction'
							: 'New Transaction'}
				</Text>
				<View className="mt-3 flex-row items-center justify-between">
					<Pressable
						onPress={handleCancel}
						hitSlop={20}
						testID="transaction-cancel-button"
					>
						<Text className="font-sans text-base text-ink-muted">Cancel</Text>
					</Pressable>

					<Pressable
						onPress={() => {
							void handleSubmit();
						}}
						disabled={!canSave || isSubmitting}
						hitSlop={20}
						testID="transaction-save-button"
					>
						<Text
							className={`font-sans-semibold text-base ${canSave && !isSubmitting ? 'text-accent' : 'text-ink-muted'}`}
						>
							{isSubmitting ? 'Saving…' : 'Save'}
						</Text>
					</Pressable>
				</View>
			</View>

			<KeyboardAwareScrollView
				bottomOffset={50}
				keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
				keyboardShouldPersistTaps="handled"
				className="flex-1 px-5 pt-6"
				testID="transaction-form-scroll"
			>
				{practice?.guidance}
				{!!submitError && (
					<Text accessibilityRole="alert" className="mb-4 text-negative">
						{submitError}
					</Text>
				)}
				{/* From → To */}
				<View className="mb-8 flex-row items-start">
					<TransactionEntityBubble
						entity={displayFromEntity}
						onPress={() => setShowFromSheet(true)}
						emptyLabel={quickAdd ? 'From' : undefined}
						testID="transaction-from-button"
						readOnly={!!practice}
					/>
					<View className="items-center px-2 py-3">
						<ArrowRight size={24} color={colors.ink.DEFAULT} />
					</View>
					<TransactionEntityBubble
						entity={displayToEntity}
						onPress={() => setShowToSheet(true)}
						emptyLabel={quickAdd ? 'To' : undefined}
						testID="transaction-to-button"
						readOnly={!!practice}
					/>
				</View>

				{/* Series indicator */}
				{isEditing && existingTransaction?.series_id && (
					<View className="mb-4 rounded-lg bg-info/10 px-3 py-2">
						<Text className="font-sans text-sm text-info">
							Part of a recurring series
							{seriesScope === 'future'
								? ' — editing all future'
								: ' — editing this one'}
						</Text>
					</View>
				)}

				{/* Amount / Total Paid */}
				<View className="mb-6">
					<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
						Amount
					</Text>
					<TransactionEntryFields currency={currency} expression={amountExpr} />
					{amountExpr.preview && (
						<Text className="mt-1 font-sans text-base text-ink-muted">
							{amountExpr.preview}
						</Text>
					)}
					{!canSave && amount !== '' && parseAmountToMinor(amount, currency) <= 0 && (
						<Text className="mt-1 font-sans text-xs text-ink-muted">
							Amount must be greater than 0
						</Text>
					)}
					{!isEditing && suggestedAmount && (
						<Pressable
							onPress={() =>
								setAmount(formatAmountForInput(suggestedAmount, currency))
							}
							className="mt-3 self-start rounded-full bg-paper-200 px-3 py-1.5"
							testID="transaction-suggested-amount-button"
						>
							<Text className="font-sans text-sm text-ink-muted">
								Use remaining: {formatAmount(suggestedAmount, currency)}
							</Text>
						</Pressable>
					)}
					{/* Show note when part of the amount is sourced from savings */}
					{totalFundedMinor > 0 && (
						<Text className="mt-2 font-sans text-sm text-ink-muted">
							{formatAmount(totalFundedMinor, currency)} from savings
						</Text>
					)}
				</View>

				{/* Note */}
				<View className="mb-6">
					<Text className="mb-2 font-sans text-sm uppercase tracking-wider text-ink-muted">
						Note (optional)
					</Text>
					<View className={textInputClassNames.container}>
						<TextInput
							{...sharedTextInputProps}
							ref={inputRef}
							value={note}
							onChangeText={setNote}
							placeholder="Add a note..."
							className={textInputClassNames.input}
							style={styles.input}
							placeholderTextColor={colors.ink.placeholder}
							testID="transaction-note-input"
						/>
					</View>
				</View>

				{/* Date */}
				<TransactionDateField
					value={selectedDate}
					onChange={setSelectedDate}
					disabled={!!practice}
					showPicker={showDatePicker}
					onShowPickerChange={setShowDatePicker}
				/>

				{/* Fund from savings — show when source is an account with reservations */}
				{!isEditing && displayFromEntity?.type === 'account' && (
					<SavingsFundingForm
						transactions={bindings.allTimeTransactions}
						entities={entities}
						ref={fundingRef}
						accountEntityId={displayFromEntity.id}
						currency={currency}
						enteredAmountMinor={
							isSplitMode
								? splitTotalMinor
								: parseAmountToMinor(amount, currency) || 0
						}
						onFundingChange={setTotalFundedMinor}
						maxDecimalPlaces={maxDecimalPlaces}
					/>
				)}

				{/* Split — only for account → category; hidden when editing "all future" of a series */}
				{!quickAdd &&
					displayFromEntity?.type === 'account' &&
					displayToEntity?.type === 'category' &&
					(!seriesScope || seriesScope === 'single') && (
						<SplitSection
							splitState={split}
							entities={entities}
							currency={currency}
							disabled={!!practice}
							onToggle={isSplitMode ? handleMerge : handleEnterSplitMode}
						/>
					)}

				{/* Repeat — create mode only */}
				{!isEditing && (
					<RepeatSection
						repeat={repeat}
						selectedDate={selectedDate}
						disabled={!!practice}
					/>
				)}

				{/* Confirm now — edit mode, unconfirmed only. Hidden in split mode:
				    saving a split replaces this transaction with N new rows, so there
				    is no single transaction left for "confirm this one" to name. */}
				{isEditing && existingTransaction?.is_confirmed === false && !isSplitMode && (
					<Pressable
						onPress={handleConfirmNow}
						// Confirm now saves first, so it carries Save's validation
						// verbatim — an invalid form must not reach the combined path.
						disabled={!canSave || isSubmitting}
						className={`mb-3 flex-row items-center justify-center gap-2 rounded-lg border py-3 ${
							canSave && !isSubmitting
								? 'border-info/30 bg-info/10'
								: 'border-paper-300 bg-paper-200'
						}`}
						testID="transaction-confirm-now-button"
					>
						<CircleCheck
							size={16}
							color={
								canSave && !isSubmitting ? colors.info.DEFAULT : colors.ink.muted
							}
						/>
						<Text
							className={`font-sans-semibold text-base ${canSave && !isSubmitting ? 'text-info' : 'text-ink-muted'}`}
						>
							Confirm now
						</Text>
					</Pressable>
				)}

				{/* Delete — edit mode only */}
				{isEditing && (
					<Pressable
						onPress={handleDelete}
						className="mb-8 items-center rounded-lg border border-negative/30 bg-negative/10 py-3"
						testID="transaction-delete-button"
					>
						<Text className="font-sans-semibold text-base text-negative">
							Delete Transaction
						</Text>
					</Pressable>
				)}
			</KeyboardAwareScrollView>

			<KeyboardExtender enabled={amountExpr.focused}>
				<OperatorToolbar
					onOperator={amountExpr.insertOperator}
					onEquals={amountExpr.resolve}
				/>
			</KeyboardExtender>

			{/* Entity pickers */}
			<EntitySelectionSheet
				visible={showFromSheet}
				title="Select Source"
				entities={quickAdd ? quickAddFromEntities : validFromEntities}
				selectedId={selectedFromId}
				onSelect={handleFromSelect}
				onClose={() => setShowFromSheet(false)}
				testID="entity-selection-sheet-from"
				testIDPrefix="from-option"
			/>
			<EntitySelectionSheet
				visible={showToSheet}
				title="Select Destination"
				entities={validToEntities}
				selectedId={selectedToId}
				onSelect={handleToSelect}
				onClose={() => setShowToSheet(false)}
				testID="entity-selection-sheet-to"
				testIDPrefix="to-option"
			/>

			{/* Split entity picker */}
			<EntitySelectionSheet
				visible={activeSplitIndex !== null}
				title="Select Category"
				entities={validSplitTargets}
				selectedId={
					activeSplitIndex !== null
						? (splits[activeSplitIndex]?.toEntityId ?? null)
						: null
				}
				onSelect={split.selectEntity}
				onClose={() => split.setActiveSplitIndex(null)}
			/>
		</PageSheetModal>
	);
}
