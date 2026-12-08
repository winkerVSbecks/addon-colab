/**
 * The collection page's undo history: Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z (or Ctrl+Y) redoes the
 * last change made on this page, in this browser tab: a story moved (dragged or nudged), a width tried
 * with the width handle, a viewport chosen (one story's, or "Apply to all stories"), an Arrange layout,
 * a story removed. Changes made elsewhere (another tab, an agent) are not in it. It lasts while the
 * page stays loaded and starts empty for another collection.
 *
 * Each entry knows how to undo and redo itself; this module only keeps their order. Doing something
 * new after an undo drops what could have been redone, as in any editor.
 */

/** One change that can be undone and redone. */
export interface UndoEntry {
  /** What the change was, for "Undid …" ("Move Button", "Arrange as Grid"). */
  label: string;
  undo: () => void;
  redo: () => void;
}

/** How many changes are kept; older ones can no longer be undone. */
export const UNDO_LIMIT = 100;

export class UndoHistory {
  private past: UndoEntry[] = [];
  private future: UndoEntry[] = [];

  constructor(private readonly limit = UNDO_LIMIT) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** The change an undo would undo now. */
  get last(): UndoEntry | undefined {
    return this.past[this.past.length - 1];
  }

  /** Records a change that was just made. Whatever could have been redone is dropped. */
  push(entry: UndoEntry): void {
    this.past.push(entry);
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.future = [];
  }

  /** Undoes the last change; returns it, or undefined when there is nothing to undo. */
  undo(): UndoEntry | undefined {
    const entry = this.past.pop();
    if (!entry) return undefined;
    this.future.push(entry);
    entry.undo();
    return entry;
  }

  /** Redoes the last undone change; returns it, or undefined when there is nothing to redo. */
  redo(): UndoEntry | undefined {
    const entry = this.future.pop();
    if (!entry) return undefined;
    this.past.push(entry);
    entry.redo();
    return entry;
  }

  /**
   * Undoes one particular change, wherever it is in the history (a notice's Undo button, with other
   * changes made since). It can then be redone like any undone change. False when it is not in the
   * history (already undone, or forgotten).
   */
  undoEntry(entry: UndoEntry): boolean {
    const index = this.past.lastIndexOf(entry);
    if (index < 0) return false;
    if (index === this.past.length - 1) {
      this.undo();
      return true;
    }
    this.past.splice(index, 1);
    this.future.push(entry);
    entry.undo();
    return true;
  }

  /** Forgets everything (another collection opened). */
  clear(): void {
    this.past = [];
    this.future = [];
  }
}

/** Which history key a key press is: Cmd/Ctrl+Z undo, Shift+Cmd/Ctrl+Z or Ctrl+Y redo. */
export function historyKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>) {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) return 'redo';
  return null;
}

/** Whether a key press is typing into a field, whose own undo it is. */
export function isEditing(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  return !!element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}
