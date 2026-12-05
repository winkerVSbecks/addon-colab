import { describe, expect, it } from 'vitest';

import type { Anchor, StoryItem, Thread } from '../../collection-file';
import {
  filterCounts,
  lastAuthor,
  matchesFilter,
  openThreadOrder,
  stepThread,
  threadGroups,
  waitingBadge,
  waitingOnUser,
  spokenExcerpt,
  threadAbout,
} from './thread-list';

const items: StoryItem[] = [
  { id: 'a', storyId: 'button--primary' },
  { id: 'b', storyId: 'header--logged-in' },
];

let clock = 0;
function thread(
  id: string,
  anchor: Anchor,
  { status = 'open', replies = [] as Thread['author'][], author = 'user' as Thread['author'] } = {},
): Thread {
  clock += 1;
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, n)).toISOString();
  return {
    id,
    author,
    body: id,
    status: status as Thread['status'],
    anchor,
    createdAt: at(clock),
    ...(status === 'resolved' ? { resolvedAt: at(50) } : {}),
    replies: replies.map((who, index) => ({
      id: `${id}-r${index}`,
      author: who,
      body: 'r',
      createdAt: at(40 + index),
    })),
  };
}

const onA: Anchor = { type: 'story', itemId: 'a', storyId: 'button--primary' };
const onB: Anchor = { type: 'story', itemId: 'b', storyId: 'header--logged-in' };
const onGone: Anchor = { type: 'story', itemId: 'gone', storyId: 'page--x' };
const onCollection: Anchor = { type: 'collection' };

const threads = [
  thread('b1', onB),
  thread('a-resolved', onA, { status: 'resolved' }),
  thread('a1', onA, { replies: ['agent'] }),
  thread('collection1', onCollection, { author: 'agent' }),
  thread('gone1', onGone),
  thread('a2', onA, { replies: ['agent', 'user'] }),
];

describe('who is waiting', () => {
  it('reads the last message', () => {
    expect(lastAuthor(threads[2]!)).toBe('agent');
    expect(lastAuthor(threads[5]!)).toBe('user');
    expect(lastAuthor(threads[3]!)).toBe('agent');
  });

  it('is the user when an open thread ends with the agent', () => {
    expect(waitingOnUser(threads[2]!)).toBe(true);
    expect(waitingOnUser(threads[3]!)).toBe(true);
    expect(waitingOnUser(threads[5]!)).toBe(false);
    expect(waitingOnUser(thread('x', onA, { status: 'resolved', replies: ['agent'] }))).toBe(false);
  });

  it('says the agent asked when it started the thread and the user has not answered', () => {
    expect(waitingBadge(threads[3]!)).toBe('Agent asked');
    expect(waitingBadge(thread('x', onA, { author: 'agent', replies: ['agent'] }))).toBe('Agent asked');
  });

  it('says the agent replied when it answered the user', () => {
    expect(waitingBadge(threads[2]!)).toBe('Agent replied');
    expect(waitingBadge(thread('x', onA, { author: 'agent', replies: ['user', 'agent'] }))).toBe('Agent replied');
  });

  it('has no badge when nothing waits on the user', () => {
    expect(waitingBadge(threads[0]!)).toBeUndefined();
    expect(waitingBadge(threads[5]!)).toBeUndefined();
    expect(waitingBadge(thread('x', onA, { author: 'agent', status: 'resolved' }))).toBeUndefined();
    expect(waitingBadge(thread('x', onA, { author: 'agent', replies: ['user'] }))).toBeUndefined();
  });

  it('filters', () => {
    expect(threads.filter((t) => matchesFilter(t, 'waiting')).map((t) => t.id)).toEqual(['a1', 'collection1']);
    expect(threads.filter((t) => matchesFilter(t, 'resolved')).map((t) => t.id)).toEqual(['a-resolved']);
    expect(threads.filter((t) => matchesFilter(t, 'all'))).toHaveLength(6);
  });

  it('counts each filter', () => {
    expect(filterCounts(threads)).toEqual({ open: 5, waiting: 2, resolved: 1, all: 6 });
    expect(filterCounts([])).toEqual({ open: 0, waiting: 0, resolved: 0, all: 0 });
  });
});

describe('threadGroups', () => {
  it('puts the collection first, then stories in collection order, then removed stories', () => {
    const groups = threadGroups(threads, items, 'open');
    expect(groups.map((g) => g.key)).toEqual(['collection', 'a', 'b', 'removed']);
    expect(groups[1]!.threads.map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(groups[1]!.item).toBe(items[0]);
  });

  it('lists open before resolved, oldest first, under All', () => {
    const a = threadGroups(threads, items, 'all').find((g) => g.key === 'a')!;
    expect(a.threads.map((t) => t.id)).toEqual(['a1', 'a2', 'a-resolved']);
  });

  it('counts open threads per group whatever the filter, and drops empty groups', () => {
    const groups = threadGroups(threads, items, 'resolved');
    expect(groups.map((g) => g.key)).toEqual(['a']);
    expect(groups[0]!.openCount).toBe(2);
  });

  it('has no groups without threads', () => {
    expect(threadGroups([], items, 'all')).toEqual([]);
  });
});

describe('next and previous open thread', () => {
  const order = openThreadOrder(threads, items);

  it('follows the list order', () => {
    expect(order).toEqual(['collection1', 'a1', 'a2', 'b1', 'gone1']);
  });

  it('steps and wraps', () => {
    expect(stepThread(order, 'a1', 1)).toBe('a2');
    expect(stepThread(order, 'a1', -1)).toBe('collection1');
    expect(stepThread(order, 'gone1', 1)).toBe('collection1');
    expect(stepThread(order, 'collection1', -1)).toBe('gone1');
  });

  it('starts at either end without a current open thread', () => {
    expect(stepThread(order, null, 1)).toBe('collection1');
    expect(stepThread(order, 'a-resolved', -1)).toBe('gone1');
    expect(stepThread([], null, 1)).toBeNull();
  });
});

describe('spokenExcerpt', () => {
  it('keeps a short message, with its whitespace collapsed', () => {
    expect(spokenExcerpt('  Make it\n\nsecondary.  ')).toBe('Make it secondary.');
  });

  it('cuts a long message at a word, about 150 characters in', () => {
    const long = 'The checkout summary reads well on desktop. '.repeat(120);
    const spoken = spokenExcerpt(long);
    expect(spoken.length).toBeLessThanOrEqual(151);
    expect(spoken.length).toBeGreaterThan(100);
    expect(spoken).toMatch(/[a-z.]…$/);
    expect(long.startsWith(spoken.slice(0, -1))).toBe(true);
  });

  it('cuts a long unbroken string at 150 characters', () => {
    expect(spokenExcerpt(`https://example.com/${'a'.repeat(500)}`)).toHaveLength(151);
  });
});

describe('threadAbout', () => {
  const name = (storyId: string) => storyId.replace('--', ' / ');
  const story = (itemId: string, mode?: string): Anchor => ({
    type: 'story',
    itemId,
    storyId: 'button--primary',
    ...(mode ? { mode } : {}),
  });
  const shown = new Map([
    ['a', ['light', 'dark']],
    ['b', []],
  ]);

  it("names a thread's mode after its story", () => {
    expect(threadAbout(thread('t1', story('a', 'dark')), items, name, shown)).toBe('button / primary · dark');
    expect(threadAbout(thread('t2', story('a')), items, name, shown)).toBe('button / primary');
  });

  it('says when a thread made on a mode is not on the page', () => {
    expect(threadAbout(thread('t3', story('a', 'dark mobile')), items, name, shown)).toBe(
      'button / primary · dark mobile (mode not on the page)',
    );
    expect(threadAbout(thread('t4', story('b', 'dark')), items, name, shown)).toBe(
      'button / primary · dark (mode not on the page)',
    );
    // Without the shown modes it does not guess.
    expect(threadAbout(thread('t5', story('b', 'dark')), items, name)).toBe('button / primary · dark');
  });

  it('says when its story was removed, and names element threads', () => {
    expect(threadAbout(thread('t6', story('gone', 'dark')), items, name, shown)).toBe(
      'button / primary · dark (no longer in the collection)',
    );
    const element: Anchor = {
      type: 'element',
      itemId: 'a',
      mode: 'light',
      target: {
        storyId: 'button--primary',
        title: 'Button',
        importPath: './Button.stories.ts',
        selector: 'button',
        html: '<button>Go</button>',
        text: 'Go',
        role: 'button',
        name: 'Go',
      },
    };
    expect(threadAbout(thread('t7', element), items, name, shown)).toBe('button “Go” in button / primary · light');
    expect(threadAbout(thread('t8', { type: 'collection' }), items, name, shown)).toBe('The whole collection');
  });
});
