import { useCallback, useState } from 'react';

export interface UseBoardEditMode {
	/** Whether the board is currently in edit mode. */
	editing: boolean;
	/** Flips the board in and out of edit mode. */
	toggle: () => void;
}

/**
 * Owns the home board's edit-mode flag. Edit mode changes how taps and drags
 * behave everywhere at once: a tap opens the entity detail modal instead of
 * starting a transaction, and a drag reorders within its section instead of
 * moving money between sections.
 *
 * One boolean for the whole board, toggled by a single pencil in the summary
 * header, rather than per-section toggles: per-section pencil/checkmark icons on
 * the dividers read as status indicators, not buttons. A single flag is also
 * what lets the whole screen tint while it's on.
 *
 * Deliberately component state, not store state: edit mode is a transient
 * posture, and restoring it on a cold start would drop the user onto a board
 * where tapping a category doesn't record a spend.
 */
export function useBoardEditMode(): UseBoardEditMode {
	const [editing, setEditing] = useState(false);
	const toggle = useCallback(() => setEditing((prev) => !prev), []);
	return { editing, toggle };
}
