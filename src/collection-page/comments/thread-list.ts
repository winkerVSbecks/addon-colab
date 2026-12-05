/**
 * What the thread sidebar lists, as pure functions: which threads a filter keeps, how they are
 * grouped (the collection as a whole first, then each story in the collection's order, then threads whose
 * story was removed), the counts on the filters and groups, and which open thread comes next.
 */
import type { Author, StoryItem, Thread } from '../../collection-file';
import { describeTarget, threadFrameMode } from './comment-pins';

export type ThreadFilter = 'open' | 'waiting' | 'resolved' | 'all';

export const THREAD_FILTERS: readonly ThreadFilter[] = ['open', 'waiting', 'resolved', 'all'];

export const FILTER_LABELS: Record<ThreadFilter, string> = {
  open: 'Open',
  waiting: 'Waiting on me',
  resolved: 'Resolved',
  all: 'All',
};

/** Who wrote a thread's last message. */
export function lastAuthor(thread: Thread): Author {
  return thread.replies.length ? thread.replies[thread.replies.length - 1]!.author : thread.author;
}

/** When a thread's last message was written. */
export function lastMessageAt(thread: Thread): string {
  return thread.replies.length ? thread.replies[thread.replies.length - 1]!.createdAt : thread.createdAt;
}

/** An open thread whose last message is the agent's: the user is the one to answer. */
export function waitingOnUser(thread: Thread): boolean {
  return thread.status === 'open' && lastAuthor(thread) === 'agent';
}

/**
 * The badge on a thread waiting on the user: "Agent asked" when the agent started it and the user has
 * not written in it yet, "Agent replied" when the agent answered the user; undefined when nothing waits.
 */
export function waitingBadge(thread: Thread): 'Agent asked' | 'Agent replied' | undefined {
  if (!waitingOnUser(thread)) return undefined;
  const userWrote = thread.author === 'user' || thread.replies.some((reply) => reply.author === 'user');
  return userWrote ? 'Agent replied' : 'Agent asked';
}

export function matchesFilter(thread: Thread, filter: ThreadFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'resolved') return thread.status === 'resolved';
  if (filter === 'waiting') return waitingOnUser(thread);
  return thread.status === 'open';
}

export function filterCounts(threads: readonly Thread[]): Record<ThreadFilter, number> {
  const counts: Record<ThreadFilter, number> = { open: 0, waiting: 0, resolved: 0, all: threads.length };
  for (const thread of threads) {
    if (thread.status === 'resolved') counts.resolved++;
    else counts.open++;
    if (waitingOnUser(thread)) counts.waiting++;
  }
  return counts;
}

export type ThreadGroupKind = 'collection' | 'story' | 'removed';

export interface ThreadGroup {
  /** `collection`, `removed`, or the story item's id. */
  key: string;
  kind: ThreadGroupKind;
  /** The item, for a story group. */
  item?: StoryItem;
  /** The group's threads that pass the filter: open first, then resolved; oldest first within each. */
  threads: Thread[];
  /** Open threads in the group, whatever the filter. */
  openCount: number;
}

/** Open first, then resolved; oldest first within each. */
function byStatusThenAge(a: Thread, b: Thread): number {
  if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
  return a.createdAt.localeCompare(b.createdAt);
}

/**
 * The sidebar's groups: threads in the collection as a whole, then one group per story in the collection's
 * order, then threads whose story is no longer in the collection. Groups with no thread passing the
 * filter are left out.
 */
export function threadGroups(
  threads: readonly Thread[],
  items: readonly StoryItem[],
  filter: ThreadFilter,
): ThreadGroup[] {
  const itemIds = new Set(items.map((item) => item.id));
  const buckets = new Map<string, Thread[]>();
  const add = (key: string, thread: Thread) => {
    const list = buckets.get(key);
    if (list) list.push(thread);
    else buckets.set(key, [thread]);
  };
  for (const thread of threads) {
    const { anchor } = thread;
    if (anchor.type === 'collection') add('collection', thread);
    else if (itemIds.has(anchor.itemId)) add(`item:${anchor.itemId}`, thread);
    else add('removed', thread);
  }
  const groups: ThreadGroup[] = [];
  const push = (key: string, kind: ThreadGroupKind, bucket: Thread[] | undefined, item?: StoryItem) => {
    if (!bucket) return;
    const shown = bucket.filter((thread) => matchesFilter(thread, filter)).sort(byStatusThenAge);
    if (shown.length === 0) return;
    groups.push({
      key,
      kind,
      ...(item ? { item } : {}),
      threads: shown,
      openCount: bucket.filter((thread) => thread.status === 'open').length,
    });
  };
  push('collection', 'collection', buckets.get('collection'));
  for (const item of items) push(item.id, 'story', buckets.get(`item:${item.id}`), item);
  push('removed', 'removed', buckets.get('removed'));
  return groups;
}

/** Every open thread, in the order the sidebar lists them (as under the Open filter). */
export function openThreadOrder(threads: readonly Thread[], items: readonly StoryItem[]): string[] {
  return threadGroups(threads, items, 'open').flatMap((group) => group.threads.map((thread) => thread.id));
}

/**
 * The open thread after (`step` 1) or before (-1) `current` in `order`, wrapping at either end. With
 * no current thread, or one not in the order (a resolved one), the first or last.
 */
export function stepThread(order: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (order.length === 0) return null;
  const index = current === null ? -1 : order.indexOf(current);
  if (index === -1) return step === 1 ? order[0]! : order[order.length - 1]!;
  return order[(index + step + order.length) % order.length]!;
}

/** "3 open", "No open threads". */
export function openCountLabel(count: number): string {
  return count === 0 ? 'No open threads' : `${count} open`;
}

/** "1 reply", "4 replies". */
export function repliesLabel(count: number): string {
  return count === 1 ? '1 reply' : `${count} replies`;
}

/** Characters of a message kept in a list row's accessible name. */
const SPOKEN_EXCERPT = 150;

/**
 * The start of a message for a list row's accessible name: whitespace (line breaks too) collapsed
 * and cut at a word near `SPOKEN_EXCERPT` characters, with "…". A screen reader announces the row
 * on every arrow key; the whole message is read in the conversation.
 */
export function spokenExcerpt(body: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (text.length <= SPOKEN_EXCERPT) return text;
  const cut = text.slice(0, SPOKEN_EXCERPT);
  const space = cut.lastIndexOf(' ');
  return `${space > SPOKEN_EXCERPT * 0.6 ? cut.slice(0, space) : cut}…`;
}

/**
 * What a thread is about, for its row and conversation: "button “Log in” in Header / Logged In", a
 * story's name, or the collection. A thread made on a mode names it after the story ("Button /
 * Themed · dark desktop"). A thread with no frame on the page says so: its story was removed, or
 * (when `shownModes`, each item's modes shown as frames, is given) its mode is not shown.
 */
export function threadAbout(
  thread: Thread,
  items: readonly StoryItem[],
  storyName: (storyId: string) => string,
  shownModes?: ReadonlyMap<string, readonly string[]>,
): string {
  const { anchor } = thread;
  if (anchor.type === 'collection') return 'The whole collection';
  const storyId = anchor.type === 'element' ? anchor.target.storyId : anchor.storyId;
  const name = anchor.mode === undefined ? storyName(storyId) : `${storyName(storyId)} · ${anchor.mode}`;
  const where = !items.some((item) => item.id === anchor.itemId)
    ? ' (no longer in the collection)'
    : shownModes && threadFrameMode(anchor, shownModes.get(anchor.itemId) ?? []) === false
      ? ' (mode not on the page)'
      : '';
  if (anchor.type === 'element') return `${describeTarget(anchor.target)} in ${name}${where}`;
  return `${name}${where}`;
}
