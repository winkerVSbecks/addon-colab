import { describe, expect, it } from 'vitest';

import { createCollectionFile } from '../../collection-file';
import { describeAnchor, lastMessage, storiesFromIndex, summarizeCollection, summarizeThread } from './format';

const context = {
  lookup: () => undefined,
  indexAvailable: false,
  collectionUrl: (id: string) => `/?path=/story/colab-collection-${id}--collection`,
};

describe('describeAnchor', () => {
  const collection = createCollectionFile({ id: 'rows', name: 'Rows', now: new Date('2026-11-25T00:00:00.000Z') });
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
      collection,
      () => undefined,
    );
    expect(location).toMatchObject({ type: 'element', name: 'Delete', context: 'Row C Delete' });
    // The look-alike count is for the page's pin matching only.
    expect(location).not.toHaveProperty('lookAlikes');
  });

  it('leaves context out when the target has none', () => {
    const location = describeAnchor({ type: 'element', itemId: 'frame-a', target }, collection, () => undefined);
    expect(location).not.toHaveProperty('context');
  });

  it('describes a thread about the collection as a whole', () => {
    expect(describeAnchor({ type: 'collection' }, collection, () => undefined)).toEqual({ type: 'collection' });
  });
});

describe('summarizeCollection', () => {
  const base = createCollectionFile({ id: 'stories', name: 'Stories', now: new Date('2026-11-25T00:00:00.000Z') });
  const collection = {
    ...base,
    items: [
      { id: 'item-button', storyId: 'example-button--primary', viewport: { name: 'mobile1' } },
      { id: 'item-header', storyId: 'example-header--logged-in', note: 'Spacing' },
    ],
  };

  it('lists the stories in order with their notes and viewports, and nothing about positions or drawings', () => {
    const details = summarizeCollection(collection, context);
    expect(details.stories).toEqual([
      { itemId: 'item-button', storyId: 'example-button--primary', viewport: 'mobile1' },
      { itemId: 'item-header', storyId: 'example-header--logged-in', note: 'Spacing' },
    ]);
    expect(details).not.toHaveProperty('strokes');
    expect(details).not.toHaveProperty('note');
  });
});

describe('who spoke last', () => {
  const collection = createCollectionFile({ id: 'talk', name: 'Talk', now: new Date('2026-11-25T00:00:00.000Z') });
  const thread = {
    id: 'thread-1',
    author: 'agent' as const,
    body: 'Should the empty state show an illustration?',
    status: 'open' as const,
    anchor: { type: 'collection' as const },
    createdAt: '2026-11-25T10:00:00.000Z',
    replies: [],
  };

  it('is the starter until someone replies, and an open thread waits on the other side', () => {
    expect(lastMessage(thread)).toEqual({ author: 'agent', createdAt: '2026-11-25T10:00:00.000Z' });
    expect(summarizeThread(thread, collection, () => undefined)).toMatchObject({
      lastAuthor: 'agent',
      waitingOn: 'user',
    });
    const answered = {
      ...thread,
      replies: [
        { id: 'reply-1', author: 'user' as const, body: 'Yes, the small one.', createdAt: '2026-11-25T11:00:00.000Z' },
      ],
    };
    expect(summarizeThread(answered, collection, () => undefined)).toMatchObject({
      lastAuthor: 'user',
      lastMessageAt: '2026-11-25T11:00:00.000Z',
      waitingOn: 'agent',
    });
  });

  it('waits on nobody once resolved', () => {
    const resolved = { ...thread, status: 'resolved' as const, resolvedAt: '2026-11-25T12:00:00.000Z' };
    expect(summarizeThread(resolved, collection, () => undefined)).not.toHaveProperty('waitingOn');
  });
});

describe('storiesFromIndex', () => {
  it('keeps stories and leaves out docs entries, collections and incomplete entries', () => {
    expect(
      storiesFromIndex({
        'example-button--primary': {
          type: 'story',
          title: 'Example/Button',
          name: 'Primary',
          importPath: './Button.stories.ts',
        },
        'example-button--docs': { type: 'docs', title: 'Example/Button', name: 'Docs', importPath: './Button.mdx' },
        'colab-collection-review--collection': {
          type: 'story',
          title: 'Collections',
          name: 'Review',
          importPath: './.storybook/collections/review.json',
          tags: ['colab-collection'],
        },
        'odd--entry': { type: 'story', name: 'No title' },
      }),
    ).toEqual({
      'example-button--primary': { title: 'Example/Button', name: 'Primary', importPath: './Button.stories.ts' },
    });
  });
});
