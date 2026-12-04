import { describe, expect, it } from 'vitest';

import type { StoryMode } from '../../modes';
import { MODES_HIDDEN_PREFIX, rememberModesShown, rememberedModesShown, shownModes } from './mode-frames';

const modes: StoryMode[] = [
  { name: 'light mobile', globals: { theme: 'light' }, viewport: { name: 'mobile1' } },
  { name: 'dark mobile', globals: { theme: 'dark' }, viewport: { name: 'mobile1' } },
  { name: 'light desktop', globals: { theme: 'light' }, viewport: { width: 1280 } },
  { name: 'dark desktop', globals: { theme: 'dark' }, viewport: { width: 1280 } },
];

describe('shownModes', () => {
  it('shows every mode when the item does not narrow them', () => {
    expect(shownModes(modes, undefined, true)).toBe(modes);
  });

  it('shows none while the modes are unknown, or when the story has none', () => {
    expect(shownModes(undefined, undefined, true)).toEqual([]);
    expect(shownModes([], undefined, true)).toEqual([]);
  });

  it('shows none when the toolbar hides modes', () => {
    expect(shownModes(modes, undefined, false)).toEqual([]);
    expect(shownModes(modes, ['dark mobile'], false)).toEqual([]);
  });

  it('shows the story once when the item turns modes off', () => {
    expect(shownModes(modes, false, true)).toEqual([]);
  });

  it("shows only the listed modes, in the story's order", () => {
    expect(shownModes(modes, ['dark desktop', 'light mobile'], true).map((mode) => mode.name)).toEqual([
      'light mobile',
      'dark desktop',
    ]);
  });

  it('ignores names the story does not have, and shows the story once when none match', () => {
    expect(shownModes(modes, ['dark mobile', 'sepia'], true).map((mode) => mode.name)).toEqual(['dark mobile']);
    expect(shownModes(modes, ['sepia'], true)).toEqual([]);
  });
});

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  };
}

describe('remembered modes toggle', () => {
  it('shows modes until this browser hides them, per collection', () => {
    const storage = memoryStorage();
    expect(rememberedModesShown('review', storage)).toBe(true);
    rememberModesShown('review', false, storage);
    expect(rememberedModesShown('review', storage)).toBe(false);
    expect(rememberedModesShown('other', storage)).toBe(true);
    expect(storage.getItem(`${MODES_HIDDEN_PREFIX}review`)).toBe('hidden');
    rememberModesShown('review', true, storage);
    expect(rememberedModesShown('review', storage)).toBe(true);
    expect(storage.length).toBe(0);
  });

  it('shows modes when storage is unavailable or throws', () => {
    expect(rememberedModesShown('review', undefined)).toBe(true);
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(rememberedModesShown('review', broken)).toBe(true);
    expect(() => rememberModesShown('review', false, broken)).not.toThrow();
  });
});
