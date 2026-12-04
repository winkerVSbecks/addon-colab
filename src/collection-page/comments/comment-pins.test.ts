import { describe, expect, it } from 'vitest';

import type { Anchor, ElementTarget, Thread as Comment } from '../../collection-file';
import {
  type ElementOffset,
  anchorFrameId,
  anchorMode,
  anchorStoryId,
  describeAnchor,
  describeTarget,
  pinPlacement,
  sortComments,
  stackIndexes,
  threadFrameMode,
  timeAgo,
} from './comment-pins';

const frames = new Map([['frame_hdr', { id: 'frame_hdr', x: 420, y: 10, width: 960 }]]);
const target: ElementTarget = {
  storyId: 'example-header--logged-out',
  title: 'Example/Header',
  importPath: './src/stories/Header.stories.ts',
  selector: 'button.storybook-button--secondary',
  html: '<button type="button">Log in</button>',
  text: 'Log in',
  role: 'button',
  name: 'Log in',
};
const elementAnchor: Anchor = { type: 'element', itemId: 'frame_hdr', target };
const at = (offset: ElementOffset) => () => offset;

describe('pinPlacement', () => {
  it('puts a frame pin at the corner, or at its offset from the corner', () => {
    const corner = pinPlacement({ type: 'story', itemId: 'frame_hdr', storyId: 's' }, frames, at({ kind: 'pending' }));
    expect(corner).toEqual({ state: 'attached', point: { x: 420, y: 10 }, frameId: 'frame_hdr' });
    const offset = pinPlacement(
      { type: 'story', itemId: 'frame_hdr', storyId: 's', x: 30, y: 5 },
      frames,
      at({ kind: 'pending' }),
    );
    expect(offset).toMatchObject({ point: { x: 450, y: 15 } });
  });

  it('puts an element pin at the element, following the frame', () => {
    const placed = pinPlacement(elementAnchor, frames, at({ kind: 'offset', offset: { x: 800, y: 20 } }));
    expect(placed).toEqual({ state: 'attached', point: { x: 1220, y: 30 }, frameId: 'frame_hdr' });
    const moved = new Map([['frame_hdr', { id: 'frame_hdr', x: 0, y: 0, width: 960 }]]);
    expect(pinPlacement(elementAnchor, moved, at({ kind: 'offset', offset: { x: 800, y: 20 } }))).toMatchObject({
      point: { x: 800, y: 20 },
    });
  });

  it('falls back to the frame corner when the element is gone (detached) or not rendered yet', () => {
    expect(pinPlacement(elementAnchor, frames, at({ kind: 'detached' }))).toEqual({
      state: 'detached',
      point: { x: 420, y: 10 },
      frameId: 'frame_hdr',
    });
    expect(pinPlacement(elementAnchor, frames, at({ kind: 'pending' }))).toMatchObject({ state: 'pending' });
  });

  it('has no place on the page for an anchor to a removed story', () => {
    expect(pinPlacement({ ...elementAnchor, itemId: 'frame_gone' }, frames, at({ kind: 'detached' }))).toEqual({
      state: 'orphan',
      frameId: 'frame_gone',
    });
    expect(
      pinPlacement({ type: 'story', itemId: 'frame_gone', storyId: 's', x: 1, y: 1 }, frames, at({ kind: 'pending' })),
    ).toEqual({ state: 'orphan', frameId: 'frame_gone' });
  });
});

describe('stackIndexes', () => {
  it('numbers pins that share a spot, so several comments on one anchor fan out', () => {
    const indexes = stackIndexes([
      { id: 'a', point: { x: 10, y: 10 } },
      { id: 'b', point: { x: 10.2, y: 9.9 } },
      { id: 'c', point: { x: 50, y: 10 } },
      { id: 'd', point: { x: 10, y: 10 } },
    ]);
    expect([...indexes]).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 0],
      ['d', 2],
    ]);
  });
});

describe('anchors and descriptions', () => {
  it('knows the frame and story of each anchor type', () => {
    expect(anchorFrameId(elementAnchor)).toBe('frame_hdr');
    expect(anchorStoryId(elementAnchor)).toBe('example-header--logged-out');
    expect(anchorStoryId({ type: 'story', itemId: 'f', storyId: 's' })).toBe('s');
    expect(anchorFrameId({ type: 'collection' })).toBeUndefined();
    expect(anchorStoryId({ type: 'collection' })).toBeUndefined();
  });

  it('describes targets and anchors in a few words', () => {
    expect(describeTarget(target)).toBe('button “Log in”');
    expect(describeTarget({ html: '<h1>Acme</h1>', text: 'Acme' })).toBe('h1 “Acme”');
    expect(describeTarget({ html: '<div></div>', text: '' })).toBe('div');
    expect(describeTarget({ html: '<p>x</p>', text: 'y'.repeat(100) })).toMatch(/^p “y+…”$/);
    const name = () => 'Header';
    expect(describeAnchor(elementAnchor, name)).toBe('button “Log in” in Header');
    expect(describeAnchor({ type: 'story', itemId: 'f', storyId: 's' }, name)).toBe('Header');
    expect(describeAnchor({ type: 'collection' }, name)).toBe('In the collection');
  });
});

describe('sortComments', () => {
  const comment = (id: string, status: 'open' | 'resolved', createdAt: string): Comment => ({
    id,
    author: 'user',
    body: id,
    status,
    anchor: { type: 'collection' },
    createdAt,
    ...(status === 'resolved' ? { resolvedAt: createdAt } : {}),
    replies: [],
  });

  it('lists open comments first, oldest first', () => {
    const sorted = sortComments([
      comment('r', 'resolved', '2026-01-01T00:00:00.000Z'),
      comment('b', 'open', '2026-01-03T00:00:00.000Z'),
      comment('a', 'open', '2026-01-02T00:00:00.000Z'),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(['a', 'b', 'r']);
  });
});

describe('timeAgo', () => {
  const now = new Date('2026-11-25T12:00:00.000Z');
  it.each([
    ['2026-11-25T11:59:50.000Z', 'just now'],
    ['2026-11-25T11:55:00.000Z', '5 min ago'],
    ['2026-11-25T09:00:00.000Z', '3 h ago'],
    ['2026-11-23T12:00:00.000Z', '2 d ago'],
    ['2026-10-01T12:00:00.000Z', '2026-10-01'],
    ['2026-11-25T12:05:00.000Z', 'just now'],
  ])('%s is %s', (iso, text) => expect(timeAgo(iso, now)).toBe(text));
});

describe('threadFrameMode', () => {
  const story = (mode?: string): Extract<Anchor, { type: 'story' }> => ({
    type: 'story',
    itemId: 'item_1',
    storyId: 'example-button--themed',
    ...(mode ? { mode } : {}),
  });
  const shown = ['light desktop', 'dark desktop'];

  it("puts a thread made on a mode on that mode's frame", () => {
    expect(threadFrameMode(story('dark desktop'), shown)).toBe('dark desktop');
    expect(threadFrameMode({ ...elementAnchor, mode: 'light desktop' }, shown)).toBe('light desktop');
  });

  it('takes a thread whose mode is hidden, narrowed away or gone off the page', () => {
    expect(threadFrameMode(story('dark mobile'), shown)).toBe(false);
    expect(threadFrameMode(story('dark desktop'), [])).toBe(false);
  });

  it("puts a thread without a mode on the story's one frame, or on the first mode's frame", () => {
    expect(threadFrameMode(story(), [])).toBeUndefined();
    expect(threadFrameMode(story(), shown)).toBe('light desktop');
  });

  it('reads the mode of story and element anchors only', () => {
    expect(anchorMode(story('dark desktop'))).toBe('dark desktop');
    expect(anchorMode(story())).toBeUndefined();
    expect(anchorMode({ type: 'collection' })).toBeUndefined();
  });
});
