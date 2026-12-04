/**
 * "View modes": a story's Chromatic modes side by side, from the story's own page, without making a
 * collection. Shared by the manager (the toolbar button) and the preview (the page). No runtime imports
 * beyond `./constants` and `./collection-file`.
 *
 * - The toolbar button sets the `colabModes` global to the open story's id. The preview decorator shows
 *   the collection page, on an unsaved collection holding that one story (`draftModesCollection`), when
 *   the global names the story being rendered. Naming the story, not just "on", means a story selected
 *   afterwards renders as itself before the manager clears the global.
 * - The page goes over the story, never in its place (`ModesViewLayer`): the story still renders in
 *   its root, so its play function runs on the story, also on a fresh link or a reload with the global
 *   in the URL, and the page's mode frames load only once that play function has finished.
 * - Nothing is written to the collection directory unless the page's "Save as collection" is used. The
 *   page then asks the manager to open the new collection (`OPEN_COLLECTION`).
 */
import { type CollectionFile, collectionIdFromName, createCollectionFile } from './collection-file';
import { ADDON_ID } from './constants';

/** The global holding the id of the story whose modes are shown; empty when none. */
export const MODES_GLOBAL = 'colabModes';

/** Preview → manager: open the collection with this file id once it is in the index. Payload: `{ id }`. */
export const OPEN_COLLECTION = `${ADDON_ID}/open-collection`;

/** The id of the story whose modes the globals ask for, if any. */
export function modesViewStoryId(globals: Record<string, unknown> | undefined): string | undefined {
  const value = globals?.[MODES_GLOBAL];
  return typeof value === 'string' && value ? value : undefined;
}

/** Whether the globals ask for this story's modes. */
export function isModesViewOf(globals: Record<string, unknown> | undefined, storyId: string): boolean {
  return modesViewStoryId(globals) === storyId;
}

/** The name a saved modes view gets unless the user changes it: "Button / Themed modes". */
export function modesViewName(story: { title: string; name: string }): string {
  const component = story.title.split('/').at(-1)?.trim() || story.title;
  return `${component} / ${story.name} modes`.slice(0, 200);
}

/** The id of the unsaved collection for a story's modes; used for per-collection browser state only. */
export function modesViewCollectionId(storyId: string): string {
  return collectionIdFromName(`modes ${storyId}`) || 'modes';
}

/**
 * The unsaved collection a modes view shows: the one story, in the Columns view (each mode at full
 * size, side by side), with every mode the story has.
 */
export function draftModesCollection(
  storyId: string,
  story: { title: string; name: string },
  now = new Date(),
): CollectionFile {
  const collection = createCollectionFile({
    id: modesViewCollectionId(storyId),
    name: modesViewName(story),
    view: 'columns',
    now,
  });
  return { ...collection, items: [{ id: 'item-modes-view', storyId }] };
}
