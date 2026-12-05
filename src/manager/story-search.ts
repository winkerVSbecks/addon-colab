/**
 * Finds stories in Storybook's index for the "Add stories" dialog: every story (no docs, groups or
 * collection entries), filtered by a query whose words must all appear in the story's title or name.
 */
import { isCollectionEntry } from '../collection-entry';

/** The part of a Storybook index entry the search reads. */
interface IndexEntry {
  type?: string;
  id: string;
  title?: string;
  name?: string;
  tags?: string[];
}

export interface StoryMatch {
  id: string;
  name: string;
  /** The story's title as a path, e.g. `Example › Button`. */
  path: string;
}

/** Stories matching `query`, in index order, at most `limit` of them. */
export function searchStories(
  index: Record<string, IndexEntry | undefined>,
  query: string,
  { limit = 100 }: { limit?: number } = {},
): StoryMatch[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches: StoryMatch[] = [];
  for (const entry of Object.values(index)) {
    if (matches.length >= limit) break;
    if (!entry || entry.type !== 'story' || isCollectionEntry(entry)) continue;
    const title = entry.title ?? '';
    const name = entry.name ?? entry.id;
    const haystack = `${title} ${name}`.toLowerCase();
    if (!words.every((word) => haystack.includes(word))) continue;
    matches.push({ id: entry.id, name, path: title.split('/').join(' › ') });
  }
  return matches;
}
