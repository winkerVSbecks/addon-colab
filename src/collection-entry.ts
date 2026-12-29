/**
 * How collections appear in Storybook's index: one sidebar entry per collection file, under "Collections".
 * Shared by the indexer (Node), the manager and the preview, so it has no runtime imports
 * beyond `./collection-file`'s id check.
 *
 * Story ids are fixed by the file name, not the collection name, so renaming a collection keeps its URL:
 * - `design-review.json` → `colab-collection-design-review--collection`
 * - a file whose name is not a collection id (`My Board.json`) → `colab-collection-my-board-<hash>--invalid`
 *   (it can only be shown as broken and deleted, and the hash keeps two such names apart)
 */
import { isCollectionId } from './collection-file';

/** Sidebar group (index title) that holds every collection. */
export const COLLECTION_TITLE = 'Collections';
/** Tag on every collection entry. The manager uses it to tell collections from stories. */
export const COLLECTION_TAG = 'colab-collection';
/** Extra tag on entries whose file cannot be read as a collection. */
export const INVALID_COLLECTION_TAG = 'colab-collection-invalid';
/** Story parameter that carries the collection file id (file name without `.json`) to the preview. */
export const COLLECTION_PARAMETER = 'colabCollection';
/**
 * Story parameter that carries the whole collection in a static build (`storybook build`), read from its
 * file at build time. Its presence makes the collection page read-only: there is no collection server.
 */
export const COLLECTION_PUBLISHED_PARAMETER = 'colabPublishedCollection';

const META_PREFIX = 'colab-collection-';
/** Export names of the generated CSF stub; Storybook derives the `--collection` / `--invalid` suffix from them. */
const COLLECTION_EXPORT_NAME = 'Collection';
const INVALID_EXPORT_NAME = 'Invalid';

/** Lowercase letters, digits and single dashes: unchanged by Storybook's own id sanitising. */
function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** FNV-1a, 32 bit, base 36. Only used to keep ids of oddly named files apart. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** The CSF meta id (component id) for a collection file. */
export function collectionMetaId(fileId: string): string {
  if (isCollectionId(fileId)) return `${META_PREFIX}${fileId}`;
  const base = slug(fileId);
  return `${META_PREFIX}${base ? `${base}-` : ''}${shortHash(fileId)}`;
}

/** The export name used for a collection file in its CSF stub. */
export function collectionExportName(fileId: string): string {
  return isCollectionId(fileId) ? COLLECTION_EXPORT_NAME : INVALID_EXPORT_NAME;
}

/** The Storybook story id (the `?path=/story/<id>` part of the URL) for a collection file id. */
export function collectionStoryId(fileId: string): string {
  return `${collectionMetaId(fileId)}--${collectionExportName(fileId).toLowerCase()}`;
}

/** The collection file id a collection's story id is for; undefined for other stories, and for broken files. */
export function collectionIdOfStory(storyId: string): string | undefined {
  const fileId = storyId.slice(META_PREFIX.length, storyId.lastIndexOf('--'));
  return isCollectionId(fileId) && collectionStoryId(fileId) === storyId ? fileId : undefined;
}

/** The key two collection names are compared by: people read "Board" and "board " as the same name. */
export function collectionNameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/**
 * The sidebar label for a collection. Collections can share a name (made by hand, by an agent, or renamed),
 * so when another collection has the same name the file id is added: "Board (board-2)".
 */
export function collectionEntryName(name: string, fileId: string, sharedName: boolean): string {
  return sharedName ? `${name} (${fileId})` : name;
}

/** Whether a story id belongs to a collection entry (works after the entry has left the index). */
export function isCollectionStoryId(storyId: string | undefined): boolean {
  return !!storyId?.startsWith(META_PREFIX);
}

/** Whether an index entry is a collection, from its tags. */
export function isCollectionEntry(entry: { tags?: string[] } | undefined | null): boolean {
  return !!entry?.tags?.includes(COLLECTION_TAG);
}
