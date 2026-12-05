/**
 * Which of a story's Chromatic modes the collection page shows as frames, and whether modes are shown
 * at all for a collection. Pure apart from the storage helpers, so it can be tested without a browser.
 *
 * - A story's modes come from its parameters (`src/modes.ts`, `useStoryModes`), in declared order.
 * - The item narrows them (`StoryItem.modes`, M-2): absent shows every mode, `false` shows the story
 *   once, a list shows the named modes (in the story's order; unknown names are ignored).
 * - The toolbar's Modes toggle turns every story back into one frame for this collection. It is a
 *   choice for the person at this browser, remembered per collection in localStorage, never in the file.
 */
import type { ItemModes } from '../../collection-file';
import type { StoryMode } from '../../modes';

const NONE: readonly StoryMode[] = [];

/**
 * The modes to draw a frame for, in the story's order. Empty when modes are hidden, the item turns
 * them off, none of its names match, or the story has none (or they are not known yet).
 */
export function shownModes(
  modes: readonly StoryMode[] | undefined,
  itemModes: ItemModes | undefined,
  modesShown: boolean,
): readonly StoryMode[] {
  if (!modesShown || !modes?.length || itemModes === false) return NONE;
  if (!itemModes) return modes;
  const wanted = new Set(itemModes);
  const picked = modes.filter((mode) => wanted.has(mode.name));
  return picked.length ? picked : NONE;
}

/** Where a collection's hidden modes are remembered (this browser; the value is "hidden"). */
export const MODES_HIDDEN_PREFIX = 'addon-colab/modes-hidden/';

/** Whether modes are shown for a collection: yes unless this browser hid them. */
export function rememberedModesShown(collectionId: string, storage: Storage | undefined = safeLocalStorage()): boolean {
  try {
    return storage?.getItem(MODES_HIDDEN_PREFIX + collectionId) !== 'hidden';
  } catch {
    return true;
  }
}

/** Remembers whether modes are shown for a collection. */
export function rememberModesShown(
  collectionId: string,
  shown: boolean,
  storage: Storage | undefined = safeLocalStorage(),
) {
  try {
    if (shown) storage?.removeItem(MODES_HIDDEN_PREFIX + collectionId);
    else storage?.setItem(MODES_HIDDEN_PREFIX + collectionId, 'hidden');
  } catch {
    // Not remembered.
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
