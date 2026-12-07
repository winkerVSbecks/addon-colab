import { describe, expect, it, vi } from 'vitest';

import { UndoHistory, type UndoEntry, historyKey, isEditing } from './undo-history';

const entry = (label: string): UndoEntry => ({ label, undo: vi.fn(), redo: vi.fn() });

describe('UndoHistory', () => {
  it('undoes the latest change first and redoes in the same order', () => {
    const history = new UndoHistory();
    const a = entry('a');
    const b = entry('b');
    history.push(a);
    history.push(b);
    expect(history.undo()).toBe(b);
    expect(history.undo()).toBe(a);
    expect(history.undo()).toBeUndefined();
    expect(a.undo).toHaveBeenCalledOnce();
    expect(b.undo).toHaveBeenCalledOnce();
    expect(history.redo()).toBe(a);
    expect(history.redo()).toBe(b);
    expect(history.redo()).toBeUndefined();
    expect(a.redo).toHaveBeenCalledOnce();
  });

  it('drops what could be redone when something new is done', () => {
    const history = new UndoHistory();
    history.push(entry('a'));
    history.undo();
    expect(history.canRedo).toBe(true);
    history.push(entry('b'));
    expect(history.canRedo).toBe(false);
  });

  it('keeps only the latest changes', () => {
    const history = new UndoHistory(2);
    const [a, b, c] = [entry('a'), entry('b'), entry('c')];
    history.push(a);
    history.push(b);
    history.push(c);
    expect(history.undo()).toBe(c);
    expect(history.undo()).toBe(b);
    expect(history.undo()).toBeUndefined();
  });

  it('undoes one change from further back (a notice’s Undo), which can then be redone', () => {
    const history = new UndoHistory();
    const [a, b] = [entry('a'), entry('b')];
    history.push(a);
    history.push(b);
    expect(history.undoEntry(a)).toBe(true);
    expect(a.undo).toHaveBeenCalledOnce();
    expect(b.undo).not.toHaveBeenCalled();
    expect(history.undoEntry(a)).toBe(false);
    expect(history.undo()).toBe(b);
    expect(history.redo()).toBe(b);
    expect(history.redo()).toBe(a);
  });

  it('forgets everything on clear', () => {
    const history = new UndoHistory();
    history.push(entry('a'));
    history.clear();
    expect(history.canUndo).toBe(false);
  });
});

describe('historyKey', () => {
  const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    historyKey({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  it('reads Cmd/Ctrl+Z as undo and Shift+Cmd/Ctrl+Z or Ctrl+Y as redo', () => {
    expect(press('z', { metaKey: true })).toBe('undo');
    expect(press('z', { ctrlKey: true })).toBe('undo');
    expect(press('Z', { metaKey: true, shiftKey: true })).toBe('redo');
    expect(press('z', { ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(press('y', { ctrlKey: true })).toBe('redo');
  });
  it('ignores other keys', () => {
    expect(press('z')).toBeNull();
    expect(press('z', { metaKey: true, altKey: true })).toBeNull();
    expect(press('y', { metaKey: true })).toBeNull();
    expect(press('x', { metaKey: true })).toBeNull();
  });
});

describe('isEditing', () => {
  it('is true in fields only', () => {
    const fake = (match: boolean) => ({ closest: () => (match ? {} : null) }) as unknown as EventTarget;
    expect(isEditing(fake(true))).toBe(true);
    expect(isEditing(fake(false))).toBe(false);
    expect(isEditing(null)).toBe(false);
  });
});
