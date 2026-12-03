import { describe, expect, it } from 'vitest';

import { createCanvasFile } from '../../canvas-file';
import {
  ASSUMED_STORY_HEIGHT,
  describeAnchor,
  lastMessage,
  storiesFromIndex,
  storyRect,
  summarizeCanvas,
  summarizeThread,
} from './format';

const context = (heights?: Map<string, number>) => ({
  lookup: () => undefined,
  indexAvailable: false,
  heights,
  canvasUrl: (id: string) => `/?path=/story/colab-canvas-${id}--canvas`,
});

describe('describeAnchor', () => {
  const canvas = createCanvasFile({ id: 'rows', name: 'Rows', now: new Date('2026-11-25T00:00:00.000Z') });
  const target = {
    storyId: 'example-rows--default',
    title: 'Example/Rows',
    importPath: './src/stories/Rows.stories.tsx',
    selector: 'ul.rows > li:nth-of-type(3) > button',
    html: '<button>Delete</button>',
    text: 'Delete',
    role: 'button',
    name: 'Delete',
  };

  it("passes on the row's text for an element in a repeated row", () => {
    const location = describeAnchor(
      { type: 'element', itemId: 'frame-a', target: { ...target, context: 'Row C Delete', lookAlikes: 4 } },
      canvas,
      () => undefined,
    );
    expect(location).toMatchObject({ type: 'element', name: 'Delete', context: 'Row C Delete' });
    // The look-alike count is for the board's pin matching only.
    expect(location).not.toHaveProperty('lookAlikes');
  });

  it('leaves context out when the target has none', () => {
    const location = describeAnchor({ type: 'element', itemId: 'frame-a', target }, canvas, () => undefined);
    expect(location).not.toHaveProperty('context');
  });
});

describe('story heights', () => {
  const base = createCanvasFile({ id: 'heights', name: 'Heights', now: new Date('2026-11-25T00:00:00.000Z') });
  const canvas = {
    ...base,
    items: [
      { id: 'frame-button', storyId: 'example-button--primary', placement: { x: 0, y: 0, width: 240 } },
      { id: 'frame-header', storyId: 'example-header--logged-in', placement: { x: 0, y: 100, width: 960 } },
      // Not placed in the canvas view: left out of stroke and position checks.
      { id: 'item-unplaced', storyId: 'example-page--logged-in' },
    ],
    // A circle around the header only.
    strokes: [
      {
        id: 'stroke-1',
        color: 'red',
        width: 2,
        points: [
          [-20, 90],
          [980, 90],
          [980, 190],
          [-20, 190],
        ] as [number, number][],
      },
    ],
  };

  it('assumes a height for stories the page has not reported, and says so', () => {
    const details = summarizeCanvas(canvas, context());
    expect(details.note).toContain(`${ASSUMED_STORY_HEIGHT}px`);
    expect(details.stories.map((s) => s.itemId)).toEqual(['frame-button', 'frame-header', 'item-unplaced']);
    expect(details.stories[0]).not.toHaveProperty('renderedHeight');
    expect(details.stories[2]).not.toHaveProperty('placement');
    // Without an index, a failed lookup does not mean the story is gone.
    expect(details.stories[0]).not.toHaveProperty('missing');
    // With 400px assumed, the button reaches into the circle.
    expect(details.strokes[0]?.stories.map((s) => s.itemId)).toContain('frame-button');
  });

  it('uses the heights the page drew the stories at', () => {
    const heights = new Map([
      ['frame-button', 68],
      ['frame-header', 63],
    ]);
    const details = summarizeCanvas(canvas, context(heights));
    expect(details.note).toBeUndefined();
    expect(details.stories[0]).toMatchObject({ itemId: 'frame-button', renderedHeight: 68 });
    expect(details.stories[0]?.placement).not.toHaveProperty('height');
    expect(details.strokes[0]?.stories).toEqual([
      { itemId: 'frame-header', storyId: 'example-header--logged-in', relation: 'surrounds' },
    ]);
  });

  it('says nothing about heights when no stroke or position thread depends on them', () => {
    expect(summarizeCanvas({ ...canvas, strokes: [] }, context()).note).toBeUndefined();
  });

  it('prefers the rendered height over a stored minimum, and the stored one over the assumption', () => {
    const story = { id: 'f', storyId: 's', placement: { x: 0, y: 0, width: 100, height: 50 } };
    expect(storyRect(story)).toMatchObject({ height: 50, heightAssumed: false });
    expect(storyRect(story, new Map([['f', 80]]))).toMatchObject({ height: 80, heightAssumed: false });
    expect(storyRect({ ...story, placement: { x: 0, y: 0, width: 100 } })).toMatchObject({
      height: ASSUMED_STORY_HEIGHT,
      heightAssumed: true,
    });
  });
});

describe('who spoke last', () => {
  const canvas = createCanvasFile({ id: 'talk', name: 'Talk', now: new Date('2026-11-25T00:00:00.000Z') });
  const thread = {
    id: 'thread-1',
    author: 'agent' as const,
    body: 'Should the empty state show an illustration?',
    status: 'open' as const,
    anchor: { type: 'position' as const, x: 0, y: 0 },
    createdAt: '2026-11-25T10:00:00.000Z',
    replies: [],
  };

  it('is the starter until someone replies, and an open thread waits on the other side', () => {
    expect(lastMessage(thread)).toEqual({ author: 'agent', createdAt: '2026-11-25T10:00:00.000Z' });
    expect(summarizeThread(thread, canvas, () => undefined)).toMatchObject({ lastAuthor: 'agent', waitingOn: 'user' });
    const answered = {
      ...thread,
      replies: [
        { id: 'reply-1', author: 'user' as const, body: 'Yes, the small one.', createdAt: '2026-11-25T11:00:00.000Z' },
      ],
    };
    expect(summarizeThread(answered, canvas, () => undefined)).toMatchObject({
      lastAuthor: 'user',
      lastMessageAt: '2026-11-25T11:00:00.000Z',
      waitingOn: 'agent',
    });
  });

  it('waits on nobody once resolved', () => {
    const resolved = { ...thread, status: 'resolved' as const, resolvedAt: '2026-11-25T12:00:00.000Z' };
    expect(summarizeThread(resolved, canvas, () => undefined)).not.toHaveProperty('waitingOn');
  });
});

describe('storiesFromIndex', () => {
  it('keeps stories and leaves out docs entries, canvases and incomplete entries', () => {
    expect(
      storiesFromIndex({
        'example-button--primary': {
          type: 'story',
          title: 'Example/Button',
          name: 'Primary',
          importPath: './Button.stories.ts',
        },
        'example-button--docs': { type: 'docs', title: 'Example/Button', name: 'Docs', importPath: './Button.mdx' },
        'colab-canvas-review--canvas': {
          type: 'story',
          title: 'Canvases',
          name: 'Review',
          importPath: './.storybook/canvases/review.json',
          tags: ['colab-canvas'],
        },
        'odd--entry': { type: 'story', name: 'No title' },
      }),
    ).toEqual({
      'example-button--primary': { title: 'Example/Button', name: 'Primary', importPath: './Button.stories.ts' },
    });
  });
});
