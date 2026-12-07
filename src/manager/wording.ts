/** Text helpers for the Collections menu and dialogs, kept apart from the components so they can be tested in Node. */
import { collectionNameKey } from '../collection-entry';

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What else goes with a deleted collection, e.g. " with its 3 stories and 1 comment"; empty when there is nothing. */
export function deleteContents(counts?: { frames: number; comments: number }): string {
  if (!counts) return '';
  const parts = [
    counts.frames > 0 ? plural(counts.frames, 'story', 'stories') : '',
    counts.comments > 0 ? plural(counts.comments, 'comment') : '',
  ].filter(Boolean);
  return parts.length ? ` with its ${parts.join(' and ')}` : '';
}

/** Names (by `collectionNameKey`) that more than one collection uses. */
export function duplicateNames(collections: { name: string }[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of collections) {
    const key = collectionNameKey(name);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return duplicates;
}

/** The second line of a collection in the menu. Collections that share a name also show their file name. */
export function collectionDetails(
  collection: { id: string; itemCount: number; openThreadCount: number },
  { showFile = false } = {},
): string {
  const parts = [plural(collection.itemCount, 'story', 'stories')];
  if (collection.openThreadCount) parts.push(`${collection.openThreadCount} open`);
  if (showFile) parts.unshift(`${collection.id}.json`);
  return parts.join(' · ');
}

/**
 * The name offered for a collection made from a story's Add to collection menu: the story's component
 * (the last part of its title), e.g. `Example/Button` → `Button`. Empty when there is no title.
 */
export function suggestedCollectionName(title: string | undefined): string {
  const component = title?.split('/').pop()?.trim();
  return component ?? '';
}
