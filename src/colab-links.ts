/**
 * Links to what is in this Storybook: a comment thread, a frame or a section of a collection, a collection or
 * a story. A link is the Storybook URL that opens it, so it also works in a browser's address bar, a chat or a
 * pull request, and a comment keeps it as plain text:
 *
 * `http://localhost:6006/?path=/story/colab-collection-board--collection&thread=thread-1`
 *
 * with `thread`, `frame` (an item id) or `section`, or none for the whole collection. Safe to import anywhere.
 */
import { collectionIdOfStory, collectionStoryId } from './collection-entry';
import { FRAME_QUERY_PARAM, SECTION_QUERY_PARAM, THREAD_QUERY_PARAM, idParam } from './frame-selection';

/** A place in a collection. At most one of the ids; none means the collection. */
export interface CollectionPlace {
  collectionId: string;
  threadId?: string;
  itemId?: string;
  sectionId?: string;
}

export interface ColabLink extends Partial<CollectionPlace> {
  /** The Storybook entry it opens: a story, a docs page or a collection. */
  storyId: string;
}

const idOf = (value: string | null) => idParam(value) ?? undefined;

/**
 * The link to a place. `base`: any URL in this Storybook, as the manager (`…/`) and the preview
 * (`…/iframe.html`) are served from the same folder.
 */
export function collectionLink({ collectionId, threadId, itemId, sectionId }: CollectionPlace, base: string): string {
  return linkUrl({ storyId: collectionStoryId(collectionId), threadId, itemId, sectionId }, base);
}

/** The URL of a link in the Storybook at `base`, whichever Storybook it was copied from. */
export function linkUrl({ storyId, threadId, itemId, sectionId }: ColabLink, base: string): string {
  const url = new URL(`./?path=/story/${encodeURIComponent(storyId)}`, base);
  // Not `searchParams`, which would encode the slashes in `path`.
  for (const [key, id] of [
    [THREAD_QUERY_PARAM, threadId],
    [FRAME_QUERY_PARAM, itemId],
    [SECTION_QUERY_PARAM, sectionId],
  ]) {
    if (id) url.search += `&${key}=${encodeURIComponent(id)}`;
  }
  return url.href;
}

const folder = ({ protocol, host, pathname }: URL) =>
  `${protocol}//${host}${pathname.slice(0, pathname.lastIndexOf('/') + 1)}`;
const isLoopback = ({ hostname }: URL) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');

/**
 * What a URL opens in this Storybook, or null when it goes somewhere else. A link to any local Storybook
 * counts as this one: collections are committed, and a teammate's runs on another port, or is published.
 */
export function parseColabLink(text: string, base: string): ColabLink | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (!isLoopback(url) && folder(url) !== folder(new URL(base))) return null;
  const storyId = /^\/(?:story|docs)\/([a-z0-9][\w-]*)$/i.exec(url.searchParams.get('path') ?? '')?.[1];
  if (!storyId) return null;
  const collectionId = collectionIdOfStory(storyId);
  if (!collectionId) return { storyId };
  const threadId = idOf(url.searchParams.get(THREAD_QUERY_PARAM));
  if (threadId) return { storyId, collectionId, threadId };
  const itemId = idOf(url.searchParams.get(FRAME_QUERY_PARAM));
  if (itemId) return { storyId, collectionId, itemId };
  const sectionId = idOf(url.searchParams.get(SECTION_QUERY_PARAM));
  return sectionId ? { storyId, collectionId, sectionId } : { storyId, collectionId };
}

export interface LinkPart {
  /** As written. */
  url: string;
  /** What it opens here; null for a link to another site. */
  link: ColabLink | null;
}

const URLS = /https?:\/\/[^\s<>"]+/gi;

/** The URL at the start of `text`, without the punctuation of the sentence it is in. */
function trimUrl(text: string): string {
  let url = text;
  for (;;) {
    const last = url.at(-1)!;
    const open = { ')': '(', ']': '[' }[last];
    const unbalanced = open && url.split(last).length > url.split(open).length;
    if (!unbalanced && !/[.,;:!?'*_`]/.test(last)) return url;
    url = url.slice(0, -1);
  }
}

/** A comment's text, cut at its links. */
export function linkParts(text: string, base: string): (string | LinkPart)[] {
  const parts: (string | LinkPart)[] = [];
  let from = 0;
  for (const match of text.matchAll(URLS)) {
    const url = trimUrl(match[0]);
    if (!URL.canParse(url)) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push({ url, link: parseColabLink(url, base) });
    from = match.index + url.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
