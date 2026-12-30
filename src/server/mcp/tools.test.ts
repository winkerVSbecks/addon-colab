import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type CollectionFile, parseCollectionFile } from '../../collection-file';
import type { CollectionChangeEvent } from '../../channel';
import { createAgentActivity } from '../agent-activity';
import { type CollectionStore, createCollectionStore } from '../collection-store';
import type { ThreadSummary } from './format';
import { type ColabMcpServerOptions, type StoryIndex, createColabMcpServer } from './tools';

const FIXTURE = join(__dirname, '../../__fixtures__/example-collection.json');
const OLDER_FILE = join(__dirname, '../../__fixtures__/older/v2-0.2.0-pre.json');
const BASE_URL = 'http://localhost:6006';
const COLLECTION_URL = `${BASE_URL}/?path=/story/colab-collection-design-review--collection`;

const stories: StoryIndex = {
  'example-header--logged-out': {
    title: 'Example/Header',
    name: 'Logged Out',
    importPath: './src/stories/Header.stories.ts',
  },
  'example-header--logged-in': {
    title: 'Example/Header',
    name: 'Logged In',
    importPath: './src/stories/Header.stories.ts',
  },
  'example-button--primary': {
    title: 'Example/Button',
    name: 'Primary',
    importPath: './src/stories/Button.stories.ts',
  },
  'example-button--secondary': {
    title: 'Example/Button',
    name: 'Secondary',
    importPath: './src/stories/Button.stories.ts',
  },
  'example-page--logged-in': {
    title: 'Example/Page',
    name: 'Logged In',
    importPath: './src/stories/Page.stories.ts',
  },
};

let dir: string;
let store: CollectionStore;
let client: Client;
const clients: Client[] = [];

async function connect(options: Partial<ColabMcpServerOptions> = {}): Promise<Client> {
  const server = createColabMcpServer({ store, stories: async () => stories, baseUrl: BASE_URL, ...options });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const connected = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), connected.connect(clientTransport)]);
  clients.push(connected);
  return connected;
}

async function readCollection(id: string): Promise<CollectionFile> {
  const result = parseCollectionFile(await readFile(join(dir, `${id}.json`), 'utf8'));
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.collection;
}

async function callOn(target: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await target.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content[0]?.text ?? '' };
}

const call = (name: string, args: Record<string, unknown> = {}) => callOn(client, name, args);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read loosely typed JSON results
async function callJson<T = Record<string, any>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { isError, text } = await call(name, args);
  if (isError) throw new Error(`${name} failed: ${text}`);
  return JSON.parse(text) as T;
}

const fileText = () => readFile(join(dir, 'design-review.json'), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read loosely typed JSON results
const storyIds = (result: Record<string, any>): string[] => result.stories.map((s: { storyId: string }) => s.storyId);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-mcp-'));
  await copyFile(FIXTURE, join(dir, 'design-review.json'));
  store = createCollectionStore({ dir });
  client = await connect();
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('tool list', () => {
  it('registers the collection tools with descriptions and annotations', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'add_stories',
      'create_collection',
      'find_stories',
      'get_collection',
      'list_collections',
      'list_threads',
      'list_uncommented_changes',
      'remove_story',
      'reopen_thread',
      'reorder_stories',
      'reply_to_thread',
      'resolve_thread',
      'set_section',
      'set_story_note',
      'set_story_positions',
      'set_story_viewport',
      'show_presence',
      'start_thread',
      'update_collection',
      'view_thread_images',
      'wait_for_comments',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40);
    }
    const byName = (name: string) => tools.find((tool) => tool.name === name);
    expect(byName('get_collection')?.annotations?.readOnlyHint).toBe(true);
    expect(byName('find_stories')?.annotations?.readOnlyHint).toBe(true);
    expect(byName('start_thread')?.annotations?.readOnlyHint).toBe(false);
    expect(byName('remove_story')?.annotations?.destructiveHint).toBe(true);
  });

  it('describes the build-a-collection flow and does not announce list-changed notifications', () => {
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false);
    const instructions = client.getInstructions() ?? '';
    for (const tool of ['find_stories', 'create_collection', 'add_stories', 'start_thread', 'list_threads']) {
      expect(instructions).toContain(tool);
    }
    expect(instructions).toMatch(/url/);
  });
});

describe('list_collections', () => {
  it('lists collections with links, and invalid files', async () => {
    await store.create({ name: 'Second board' });
    await writeFile(join(dir, 'broken.json'), '{ nope');
    const result = await callJson('list_collections');
    expect(result.collections).toEqual([
      expect.objectContaining({
        collectionId: 'design-review',
        name: 'Design review',
        arrangement: 'grid',
        view: 'grid',
        url: COLLECTION_URL,
        storyCount: 3,
        threadCount: 3,
        openThreadCount: 2,
      }),
      expect.objectContaining({ collectionId: 'second-board', storyCount: 0, threadCount: 0 }),
    ]);
    expect(result.invalid).toEqual([expect.objectContaining({ id: 'broken', file: 'broken.json' })]);
  });

  it('omits "invalid" when every file is valid', async () => {
    expect(await callJson('list_collections')).not.toHaveProperty('invalid');
  });

  it('gives relative links when the Storybook origin is not known', async () => {
    const bare = await connect({ baseUrl: undefined });
    const { collections } = JSON.parse((await callOn(bare, 'list_collections')).text);
    expect(collections[0].url).toBe('/?path=/story/colab-collection-design-review--collection');
  });
});

describe('get_collection', () => {
  it('returns the stories in order with notes, and threads with who spoke last', async () => {
    const result = await callJson('get_collection', { collectionId: 'design-review' });
    expect(result).toMatchObject({
      collectionId: 'design-review',
      name: 'Design review',
      description: 'Header and button polish before the 0.2 release.',
      arrangement: 'grid',
      view: 'grid',
      url: COLLECTION_URL,
      threadCount: 3,
      openThreadCount: 2,
    });
    expect(result.stories).toEqual([
      {
        itemId: 'item-header01',
        storyId: 'example-header--logged-out',
        title: 'Example/Header',
        storyName: 'Logged Out',
        storyFile: './src/stories/Header.stories.ts',
        note: 'Check the Log in button weight.',
      },
      expect.objectContaining({ itemId: 'item-button01', storyId: 'example-button--primary' }),
      {
        itemId: 'item-page01',
        storyId: 'example-page--logged-in',
        title: 'Example/Page',
        storyName: 'Logged In',
        storyFile: './src/stories/Page.stories.ts',
      },
    ]);
    expect(result.threads.map((t: ThreadSummary) => [t.threadId, t.lastAuthor, t.waitingOn])).toEqual([
      ['thread-login01', 'agent', 'user'],
      ['thread-space01', 'agent', undefined],
      ['thread-button01', 'agent', 'user'],
    ]);
    expect(result).not.toHaveProperty('strokes');
    expect(JSON.stringify(result)).not.toMatch(/placement|stroke/);
  });

  it('marks stories that are no longer in the index', async () => {
    const rest = Object.fromEntries(Object.entries(stories).filter(([id]) => id !== 'example-page--logged-in'));
    const later = await connect({ stories: async () => rest });
    const { stories: listed } = JSON.parse(
      (await callOn(later, 'get_collection', { collectionId: 'design-review' })).text,
    );
    expect(listed[2]).toEqual({ itemId: 'item-page01', storyId: 'example-page--logged-in', missing: true });
    expect(listed[0]).not.toHaveProperty('missing');
  });

  it('omits story details it cannot look up, without calling the stories missing', async () => {
    const bare = await connect({ stories: undefined });
    const parsed = JSON.parse((await callOn(bare, 'get_collection', { collectionId: 'design-review' })).text);
    expect(parsed.stories[0]).not.toHaveProperty('storyFile');
    expect(parsed.stories[0]).not.toHaveProperty('missing');
    // Element targets carry their own story file, so they stay complete.
    expect(parsed.threads[0].location.storyFile).toBe('./src/stories/Header.stories.ts');
  });

  it('reports a missing collection as an error the agent can read', async () => {
    const { isError, text } = await call('get_collection', { collectionId: 'nope' });
    expect(isError).toBe(true);
    expect(text).toMatch(/^NOT_FOUND: /);
  });

  it('rejects an id that is not a collection id before touching the disk', async () => {
    const { isError, text } = await call('get_collection', { collectionId: '../secrets' });
    expect(isError).toBe(true);
    expect(text).toMatch(/collection id/);
  });
});

describe('find_stories', () => {
  it('matches every word against id, title, name and file', async () => {
    expect(storyIds(await callJson('find_stories', { query: 'button' }))).toEqual([
      'example-button--primary',
      'example-button--secondary',
    ]);
    const loggedIn = await callJson('find_stories', { query: 'Logged IN header' });
    expect(loggedIn.stories).toEqual([
      {
        storyId: 'example-header--logged-in',
        title: 'Example/Header',
        storyName: 'Logged In',
        storyFile: './src/stories/Header.stories.ts',
      },
    ]);
    expect((await callJson('find_stories', { query: 'Page.stories' })).count).toBe(1);
  });

  it('lists everything for an empty query, up to the limit', async () => {
    const result = await callJson('find_stories', { query: '', limit: 2 });
    expect(result).toMatchObject({ count: 5, truncated: true });
    expect(result.stories).toHaveLength(2);
  });

  it('says so when the index cannot be read', async () => {
    const failing = await connect({
      stories: async () => {
        throw new Error('indexing');
      },
    });
    const { isError, text } = await callOn(failing, 'find_stories', { query: 'button' });
    expect(isError).toBe(true);
    expect(text).toMatch(/story index could not be read/);
  });
});

describe('create_collection', () => {
  it('returns only once Storybook lists the new collection, so its link opens it', async () => {
    const waited: string[] = [];
    let release!: () => void;
    const listed = new Promise<void>((resolve) => (release = resolve));
    const waiting = await connect({
      waitForCollection: async (collectionId) => {
        waited.push(collectionId);
        await listed;
      },
    });
    let done = false;
    const result = callOn(waiting, 'create_collection', { name: 'Waits', stories: ['example-button--primary'] }).then(
      (r) => ((done = true), r),
    );
    await vi.waitFor(() => expect(waited).toEqual(['waits']));
    // The file is written (with its stories) before the wait starts.
    expect((await readCollection('waits')).items).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    release();
    expect(JSON.parse((await result).text)).toMatchObject({ collectionId: 'waits', stories: [expect.anything()] });
  });

  it('creates a collection from stories with notes, in order, and returns its link', async () => {
    const events: CollectionChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson('create_collection', {
      name: 'Button states',
      description: 'Every Button variant side by side.',
      view: 'rows',
      stories: [
        'example-button--secondary',
        { storyId: 'example-button--primary', note: 'Compare the hover colour with Secondary.' },
      ],
    });
    expect(result).toMatchObject({
      collectionId: 'button-states',
      name: 'Button states',
      description: 'Every Button variant side by side.',
      arrangement: 'rows',
      url: `${BASE_URL}/?path=/story/colab-collection-button-states--collection`,
      threadCount: 0,
    });
    expect(result.stories).toEqual([
      expect.objectContaining({ storyId: 'example-button--secondary', storyName: 'Secondary' }),
      expect.objectContaining({
        storyId: 'example-button--primary',
        note: 'Compare the hover colour with Secondary.',
      }),
    ]);
    expect(result.stories[0]).not.toHaveProperty('note');

    const onDisk = await readCollection('button-states');
    expect(onDisk).toMatchObject({ schemaVersion: 3, view: 'rows' });
    expect(onDisk.items.map((item) => item.id)).toEqual(result.stories.map((s: { itemId: string }) => s.itemId));
    expect(events.every((event) => event.source === 'store' && event.id === 'button-states')).toBe(true);
  });

  it('defaults to the grid arrangement, an empty collection, and a free id', async () => {
    const result = await callJson('create_collection', { name: 'Design review' });
    expect(result).toMatchObject({ collectionId: 'design-review-2', arrangement: 'grid', stories: [] });
  });

  it('creates a collection arranged in columns', async () => {
    const result = await callJson('create_collection', { name: 'Side by side', view: 'columns' });
    expect(result).toMatchObject({ collectionId: 'side-by-side', arrangement: 'columns' });
    expect(await readCollection('side-by-side')).toMatchObject({ view: 'columns' });
  });

  it('uses a given id and refuses one that is taken', async () => {
    expect((await callJson('create_collection', { name: 'Anything', id: 'my-board' })).collectionId).toBe('my-board');
    const { isError, text } = await call('create_collection', { name: 'Again', id: 'my-board' });
    expect(isError).toBe(true);
    expect(text).toMatch(/^ALREADY_EXISTS: /);
  });

  it('names unknown story ids, suggests stories of the same component and creates nothing', async () => {
    const { isError, text } = await call('create_collection', {
      name: 'Broken',
      stories: ['example-button--primary', 'example-button--tertiary', 'nothing--here', 'example-button--tertiary'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_INPUT: not in Storybook's index: "example-button--tertiary", "nothing--here"\./);
    expect(text).toContain('example-button--primary, example-button--secondary');
    expect(text).toContain('find_stories');
    expect((await store.list()).collections.map((c) => c.id)).toEqual(['design-review']);
  });

  it('refuses to add stories it cannot check, but can still create an empty collection', async () => {
    const bare = await connect({ stories: undefined });
    const refused = await callOn(bare, 'create_collection', {
      name: 'Unchecked',
      stories: ['example-button--primary'],
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/story index could not be read/);
    expect((await store.list()).collections).toHaveLength(1);
    expect((await callOn(bare, 'create_collection', { name: 'Empty' })).isError).toBe(false);
  });

  it('validates notes before creating anything', async () => {
    const { isError } = await call('create_collection', {
      name: 'Long note',
      stories: [{ storyId: 'example-button--primary', note: 'x'.repeat(501) }],
    });
    expect(isError).toBe(true);
    expect((await store.list()).collections).toHaveLength(1);
  });
});

describe('add_stories', () => {
  it('adds at the end, returning the new item ids and stories already in the collection', async () => {
    const result = await callJson('add_stories', {
      collectionId: 'design-review',
      stories: ['example-button--secondary', { storyId: 'example-button--primary', note: 'Again, for contrast.' }],
    });
    expect(storyIds(result)).toEqual([
      'example-header--logged-out',
      'example-button--primary',
      'example-page--logged-in',
      'example-button--secondary',
      'example-button--primary',
    ]);
    expect(result.addedItemIds).toEqual(result.stories.slice(3).map((s: { itemId: string }) => s.itemId));
    expect(result.alreadyInCollection).toEqual(['example-button--primary']);
    expect(result.url).toBe(COLLECTION_URL);
    expect((await readCollection('design-review')).items.at(-1)).toMatchObject({ note: 'Again, for contrast.' });
  });

  it('inserts at an index', async () => {
    const result = await callJson('add_stories', {
      collectionId: 'design-review',
      stories: ['example-header--logged-in'],
      index: 0,
    });
    expect(storyIds(result)[0]).toBe('example-header--logged-in');
    expect(result).not.toHaveProperty('alreadyInCollection');
  });

  it('names unknown story ids and changes nothing', async () => {
    const before = await fileText();
    const { isError, text } = await call('add_stories', {
      collectionId: 'design-review',
      stories: ['example-button--secondary', 'example-card--default'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/"example-card--default"/);
    expect(text).not.toMatch(/"example-button--secondary"/);
    expect(await fileText()).toBe(before);
  });

  it('reports a missing collection', async () => {
    const { text } = await call('add_stories', { collectionId: 'nope', stories: ['example-button--primary'] });
    expect(text).toMatch(/^NOT_FOUND: /);
  });
});

describe('remove_story, set_story_note, reorder_stories, update_collection', () => {
  it('removes a story and lists the threads that were about it', async () => {
    const result = await callJson('remove_story', { collectionId: 'design-review', itemId: 'item-button01' });
    expect(storyIds(result)).toEqual(['example-header--logged-out', 'example-page--logged-in']);
    expect(result.removed).toEqual({ itemId: 'item-button01', storyId: 'example-button--primary' });
    expect(result.threadsAboutRemovedStory).toEqual(['thread-button01']);
    const { threads } = await callJson('list_threads', { collectionId: 'design-review' });
    expect(threads[2].location).toMatchObject({ type: 'story', itemId: 'item-button01', inCollection: false });
  });

  it('reports an unknown item', async () => {
    const { text } = await call('remove_story', { collectionId: 'design-review', itemId: 'item-nope' });
    expect(text).toMatch(/^NOT_FOUND: .*item-nope/);
  });

  it('gives agents the name a story has on the canvas, with the story and its threads', async () => {
    await store.setItemName({ collectionId: 'design-review', itemId: 'item-button01', name: 'Primary action' });
    const { stories } = await callJson('get_collection', { collectionId: 'design-review' });
    const names = stories.map((story: { canvasName?: string }) => story.canvasName);
    expect(names).toEqual([undefined, 'Primary action', undefined]);
    const { threads } = await callJson('list_threads', { collectionId: 'design-review' });
    expect(threads[2].location).toMatchObject({ itemId: 'item-button01', canvasName: 'Primary action' });
  });

  it('sets and removes a note', async () => {
    const noted = await callJson('set_story_note', {
      collectionId: 'design-review',
      itemId: 'item-page01',
      note: 'The avatar overlaps the title here.',
    });
    expect(noted.stories[2].note).toBe('The avatar overlaps the title here.');
    const cleared = await callJson('set_story_note', {
      collectionId: 'design-review',
      itemId: 'item-header01',
      note: null,
    });
    expect(cleared.stories[0]).not.toHaveProperty('note');
    expect((await readCollection('design-review')).items[0]).not.toHaveProperty('note');
    const tooLong = await call('set_story_note', {
      collectionId: 'design-review',
      itemId: 'item-page01',
      note: 'x'.repeat(501),
    });
    expect(tooLong.isError).toBe(true);
  });

  it('reorders: listed stories first, the rest after in their order', async () => {
    const events: CollectionChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson('reorder_stories', {
      collectionId: 'design-review',
      itemIds: ['item-page01', 'item-button01'],
    });
    expect(result.stories.map((s: { itemId: string }) => s.itemId)).toEqual([
      'item-page01',
      'item-button01',
      'item-header01',
    ]);
    expect((await readCollection('design-review')).items.map((item) => item.id)).toEqual([
      'item-page01',
      'item-button01',
      'item-header01',
    ]);
    // One write for the whole reorder, so an open page updates once.
    expect(events.filter((event) => event.type === 'changed')).toHaveLength(1);
  });

  it('does not write when the order is already right, and names unknown items', async () => {
    const before = await fileText();
    await callJson('reorder_stories', { collectionId: 'design-review', itemIds: ['item-header01', 'item-button01'] });
    expect(await fileText()).toBe(before);
    const { isError, text } = await call('reorder_stories', {
      collectionId: 'design-review',
      itemIds: ['item-page01', 'item-ghost'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/no item "item-ghost".*item-header01 \(example-header--logged-out\)/);
    expect(await fileText()).toBe(before);
  });

  it('arranges, renames and describes', async () => {
    const result = await callJson('update_collection', {
      collectionId: 'design-review',
      view: 'rows',
      name: 'Header review',
      description: null,
    });
    expect(result).toMatchObject({ arrangement: 'rows', view: 'rows', name: 'Header review', url: COLLECTION_URL });
    expect(result).not.toHaveProperty('description');
    expect(await readCollection('design-review')).toMatchObject({ view: 'rows', name: 'Header review' });
    expect((await call('update_collection', { collectionId: 'design-review' })).text).toMatch(/at least one/);
    expect((await call('update_collection', { collectionId: 'design-review', view: 'list' })).isError).toBe(true);
    // An unknown view is refused, naming the views there are.
    const refused = await call('update_collection', { collectionId: 'design-review', view: 'board' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/"grid".*"rows".*"columns".*"canvas"/);
    expect((await readCollection('design-review')).view).toBe('rows');
    // "canvas" is still accepted and reported as the grid it lays out as.
    // The deprecated `view` result repeats the arrangement, so it is never "canvas".
    expect(await callJson('update_collection', { collectionId: 'design-review', view: 'canvas' })).toMatchObject({
      arrangement: 'grid',
      view: 'grid',
    });
    expect(await readCollection('design-review')).toMatchObject({ view: 'canvas' });
    expect(await callJson('update_collection', { collectionId: 'design-review', view: 'columns' })).toMatchObject({
      arrangement: 'columns',
    });
    expect(await readCollection('design-review')).toMatchObject({ view: 'columns' });
  });

  it('removes every position when it arranges, in the same write as the arrangement', async () => {
    await callJson('set_story_positions', {
      collectionId: 'design-review',
      positions: [
        { itemId: 'item-button01', position: { x: 0, y: 0 } },
        { itemId: 'item-header01', position: { x: 560, y: -40 } },
      ],
    });
    const events: CollectionChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const arranged = await callJson('update_collection', { collectionId: 'design-review', view: 'grid' });
    expect(arranged.arrangement).toBe('grid');
    for (const story of arranged.stories) expect(story).not.toHaveProperty('position');
    expect((await readCollection('design-review')).items.every((item) => item.position === undefined)).toBe(true);
    expect(events).toHaveLength(1);
  });

  it('keeps the reading order when it arranges: placed stories first, then the others in list order', async () => {
    // List order is header, button, page. On the canvas, page reads first, then button on its right.
    await callJson('set_story_positions', {
      collectionId: 'design-review',
      positions: [
        { itemId: 'item-button01', position: { x: 600, y: 20 } },
        { itemId: 'item-page01', position: { x: 0, y: 0 } },
      ],
    });
    const arranged = await callJson('update_collection', { collectionId: 'design-review', view: 'rows' });
    const order = ['item-page01', 'item-button01', 'item-header01'];
    expect(arranged.stories.map((story: { itemId: string }) => story.itemId)).toEqual(order);
    expect((await readCollection('design-review')).items.map((item) => item.id)).toEqual(order);
  });
});

describe('set_story_positions and positions in other tools', () => {
  it('places several stories in one write, unplaces one with null, and shows positions in results', async () => {
    const placed = await callJson('set_story_positions', {
      collectionId: 'design-review',
      positions: [
        { itemId: 'item-button01', position: { x: 0, y: 0 } },
        { itemId: 'item-header01', position: { x: 560, y: -40 } },
      ],
    });
    // Stories are header, button, page.
    expect(placed.stories[0].position).toEqual({ x: 560, y: -40 });
    expect(placed.stories[1].position).toEqual({ x: 0, y: 0 });
    expect(placed.stories[2]).not.toHaveProperty('position');
    expect((await readCollection('design-review')).items[0]!.position).toEqual({ x: 560, y: -40 });
    const got = await callJson('get_collection', { collectionId: 'design-review' });
    expect(got.stories[0].position).toEqual({ x: 560, y: -40 });

    const cleared = await callJson('set_story_positions', {
      collectionId: 'design-review',
      positions: [{ itemId: 'item-header01', position: null }],
    });
    expect(cleared.stories[0]).not.toHaveProperty('position');
    expect((await readCollection('design-review')).items[0]).not.toHaveProperty('position');
  });

  it('names unknown items and refuses fractional positions, writing nothing', async () => {
    const before = await readCollection('design-review');
    const unknown = await call('set_story_positions', {
      collectionId: 'design-review',
      positions: [
        { itemId: 'item-button01', position: { x: 1, y: 1 } },
        { itemId: 'item-nope', position: { x: 1, y: 1 } },
      ],
    });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toMatch(/item-nope/);
    const fractional = await call('set_story_positions', {
      collectionId: 'design-review',
      positions: [{ itemId: 'item-button01', position: { x: 1.5, y: 1 } }],
    });
    expect(fractional.isError).toBe(true);
    expect(await readCollection('design-review')).toEqual(before);
  });

  it('takes a position with each story in create_collection and add_stories', async () => {
    const created = await callJson('create_collection', {
      name: 'Laid out',
      view: 'canvas',
      stories: [{ storyId: 'example-button--primary', position: { x: 10, y: 20 } }, 'example-header--logged-out'],
    });
    expect(created.arrangement).toBe('grid');
    expect(created.stories[0].position).toEqual({ x: 10, y: 20 });
    expect(created.stories[1]).not.toHaveProperty('position');
    const added = await callJson('add_stories', {
      collectionId: created.collectionId,
      stories: [{ storyId: 'example-page--logged-in', position: { x: -300, y: 0 } }],
    });
    expect(added.stories[2].position).toEqual({ x: -300, y: 0 });
  });
});

describe('viewports', () => {
  const PROJECT = [
    { key: 'phone', name: 'Phone', width: 375, height: 667, type: 'mobile' },
    { key: 'laptop', name: 'Laptop', width: 1366, height: 768, type: 'desktop' },
  ];

  it('sets the collection viewport by name or width, and null removes it', async () => {
    const named = await callJson('update_collection', { collectionId: 'design-review', viewport: 'mobile1' });
    expect(named.viewport).toBe('mobile1');
    expect((await readCollection('design-review')).viewport).toEqual({ name: 'mobile1' });
    expect((await callJson('update_collection', { collectionId: 'design-review', viewport: 1024 })).viewport).toBe(
      1024,
    );
    expect((await readCollection('design-review')).viewport).toEqual({ width: 1024 });
    expect((await callJson('update_collection', { collectionId: 'design-review', viewport: '800px' })).viewport).toBe(
      800,
    );
    const auto = await callJson('update_collection', { collectionId: 'design-review', viewport: null });
    expect(auto).not.toHaveProperty('viewport');
    expect(await fileText()).not.toContain('viewport');
  });

  it('rejects an unknown viewport name, naming the valid ones, and writes nothing (not even the other changes)', async () => {
    const before = await fileText();
    const { isError, text } = await call('update_collection', {
      collectionId: 'design-review',
      name: 'Renamed',
      viewport: 'iphone99',
    });
    expect(isError).toBe(true);
    expect(text).toContain(
      'INVALID_INPUT: unknown viewport "iphone99"; valid viewports: "mobile1" (Small mobile, 320 × 568)',
    );
    expect(text).toContain('"desktop" (Desktop, 1280 × 1024), or a width in pixels');
    expect(text).toContain("Checked against Storybook's default viewports");
    expect((await call('update_collection', { collectionId: 'design-review', viewport: 12 })).text).toMatch(
      /from 40 to 4000/,
    );
    expect(await fileText()).toBe(before);
  });

  it("checks names against the project's list once a page has reported it", async () => {
    await store.reportViewportOptions({ options: PROJECT });
    const { text } = await call('update_collection', { collectionId: 'design-review', viewport: 'mobile1' });
    expect(text).toBe(
      'INVALID_INPUT: unknown viewport "mobile1"; valid viewports: "phone" (Phone, 375 × 667), "laptop" (Laptop, 1366 × 768), or a width in pixels',
    );
    expect((await callJson('update_collection', { collectionId: 'design-review', viewport: 'Phone' })).viewport).toBe(
      'phone',
    );
    // A new server (one per request) describes the project's list in its tool inputs.
    const { tools } = await (await connect()).listTools();
    const input = tools.find((tool) => tool.name === 'set_story_viewport')?.inputSchema as unknown as {
      properties: { viewport: { description?: string } };
    };
    expect(input.properties.viewport.description).toContain('"phone" (Phone, 375 × 667)');
    expect(input.properties.viewport.description).toContain("This is the project's Storybook viewport list");
  });

  it("lists Storybook's defaults in every viewport input, and says so, until a page reports the project's list", async () => {
    const { tools } = await client.listTools();
    const viewportOf = (name: string) =>
      (
        tools.find((tool) => tool.name === name)?.inputSchema as unknown as {
          properties: { viewport: { description?: string } };
        }
      ).properties.viewport.description ?? '';
    for (const name of ['create_collection', 'update_collection', 'set_story_viewport']) {
      const description = viewportOf(name);
      expect(description, name).toContain(
        '"mobile1" (Small mobile, 320 × 568), "mobile2" (Large mobile, 414 × 896), "tablet" (Tablet, 834 × 1112), "desktop" (Desktop, 1280 × 1024), or a width in pixels (40–4000)',
      );
      expect(description, name).toContain("This is Storybook's default list");
    }
  });

  it('update_collection { viewport } leaves per-story viewports alone; applyToAll clears them in the same write', async () => {
    await callJson('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: 'tablet',
    });
    await callJson('set_story_viewport', { collectionId: 'design-review', itemId: 'item-header01', viewport: 390 });
    const kept = await callJson('update_collection', { collectionId: 'design-review', viewport: 'mobile1' });
    expect(kept.stories[1].viewport).toBe('tablet');
    expect(kept.stories[0].viewport).toBe(390);
    const all = await callJson('update_collection', {
      collectionId: 'design-review',
      viewport: 'desktop',
      applyToAll: true,
    });
    expect(all.viewport).toBe('desktop');
    for (const story of all.stories) expect(story).not.toHaveProperty('viewport');
    const onDisk = await readCollection('design-review');
    expect(onDisk.viewport).toEqual({ name: 'desktop' });
    expect(onDisk.items.every((item) => item.viewport === undefined)).toBe(true);
    // Without a viewport, applyToAll keeps the collection's and only clears the stories'.
    await callJson('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: 'tablet',
    });
    const only = await callJson('update_collection', { collectionId: 'design-review', applyToAll: true });
    expect(only.viewport).toBe('desktop');
    expect(only.stories[1]).not.toHaveProperty('viewport');
    // applyToAll: false is the same as leaving it out.
    expect((await call('update_collection', { collectionId: 'design-review', applyToAll: false })).text).toMatch(
      /at least one/,
    );
    expect((await call('update_collection', { collectionId: 'design-review', applyToAll: 'yes' })).isError).toBe(true);
  });

  it("sets and resets one story's viewport", async () => {
    const set = await callJson('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: 'tablet',
    });
    expect(set.stories[1]).toMatchObject({ itemId: 'item-button01', viewport: 'tablet' });
    expect(set.stories[0]).not.toHaveProperty('viewport');
    expect((await readCollection('design-review')).items[1]?.viewport).toEqual({ name: 'tablet' });
    const width = await callJson('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: 390,
    });
    expect(width.stories[1].viewport).toBe(390);
    const reset = await callJson('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: null,
    });
    expect(reset.stories[1]).not.toHaveProperty('viewport');
    expect(await fileText()).not.toContain('viewport');
    const bad = await call('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-button01',
      viewport: 'watch',
    });
    expect(bad.text).toMatch(/unknown viewport "watch"; valid viewports: "mobile1"/);
    const unknownItem = await call('set_story_viewport', {
      collectionId: 'design-review',
      itemId: 'item-x',
      viewport: 390,
    });
    expect(unknownItem.text).toMatch(/^NOT_FOUND/);
  });

  it('creates a collection with a viewport and stories with their own, checking every name first', async () => {
    const created = await callJson('create_collection', {
      name: 'Phones',
      viewport: 'mobile2',
      stories: ['example-button--primary', { storyId: 'example-button--secondary', viewport: 1280 }],
    });
    expect(created.viewport).toBe('mobile2');
    expect(created.stories.map((story: { viewport?: unknown }) => story.viewport)).toEqual([undefined, 1280]);
    expect(await readCollection('phones')).toMatchObject({ viewport: { name: 'mobile2' } });
    const bad = await call('create_collection', {
      name: 'Nope',
      stories: [{ storyId: 'example-button--primary', viewport: 'pixel' }],
    });
    expect(bad.text).toMatch(/unknown viewport "pixel"/);
    expect((await callJson('list_collections')).collections.map((c: { id: string }) => c.id)).not.toContain('nope');
    const added = await callJson('add_stories', {
      collectionId: 'phones',
      stories: [{ storyId: 'example-page--logged-in', viewport: 'tablet' }],
    });
    expect(added.stories[2]).toMatchObject({ storyId: 'example-page--logged-in', viewport: 'tablet' });
  });
});

describe('list_threads', () => {
  beforeEach(async () => {
    await store.addThread({
      collectionId: 'design-review',
      thread: {
        author: 'user',
        body: 'The page header wraps on narrow screens.',
        anchor: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in' },
      },
    });
  });

  it('returns each element thread with its full target and who spoke last', async () => {
    const { threads } = await callJson<{ threads: ThreadSummary[] }>('list_threads', { collectionId: 'design-review' });
    expect(threads.map((t) => t.threadId).slice(0, 3)).toEqual(['thread-login01', 'thread-space01', 'thread-button01']);
    expect(threads[0]).toEqual({
      collectionId: 'design-review',
      threadId: 'thread-login01',
      status: 'open',
      author: 'user',
      body: 'Make the Log in button secondary.',
      createdAt: '2026-11-25T15:10:00.000Z',
      lastAuthor: 'agent',
      lastMessageAt: '2026-11-25T15:20:00.000Z',
      waitingOn: 'user',
      url: COLLECTION_URL,
      location: {
        type: 'element',
        itemId: 'item-header01',
        inCollection: true,
        storyId: 'example-header--logged-out',
        title: 'Example/Header',
        storyFile: './src/stories/Header.stories.ts',
        selector: 'header > div > div:nth-of-type(2) > button:nth-of-type(1)',
        role: 'button',
        name: 'Log in',
        text: 'Log in',
        html: '<button type="button" class="storybook-button storybook-button--small storybook-button--secondary">Log in</button>',
        match: { state: 'unchecked' },
      },
      replies: [
        {
          replyId: 'reply-agent01',
          author: 'agent',
          body: 'Done: Header now passes primary={false} to the Log in button.',
          createdAt: '2026-11-25T15:20:00.000Z',
        },
      ],
    });
    expect(threads[1]!.location).toEqual({ type: 'collection' });
    expect(threads[2]!.location).toEqual({
      type: 'story',
      itemId: 'item-button01',
      inCollection: true,
      storyId: 'example-button--primary',
      title: 'Example/Button',
      storyFile: './src/stories/Button.stories.ts',
      offset: { x: 24, y: 12 },
    });
  });

  it('finds the threads waiting on the agent and those waiting on the user', async () => {
    const mine = await callJson('list_threads', { waitingOn: 'agent' });
    expect(mine.threads.map((t: ThreadSummary) => t.body)).toEqual(['The page header wraps on narrow screens.']);
    const theirs = await callJson('list_threads', { waitingOn: 'user' });
    expect(theirs.threads.map((t: ThreadSummary) => t.threadId)).toEqual(['thread-login01', 'thread-button01']);
    // A user reply puts a thread back on the agent.
    await store.addReply({
      collectionId: 'design-review',
      threadId: 'thread-button01',
      reply: { author: 'user', body: 'Yes please.' },
    });
    const after = await callJson('list_threads', { waitingOn: 'agent' });
    expect(after.threads.map((t: ThreadSummary) => t.threadId)).toContain('thread-button01');
  });

  it('filters by status and by who started the thread', async () => {
    const open = await callJson('list_threads', { status: 'open' });
    expect(open.count).toBe(3);
    const byUser = await callJson('list_threads', { author: 'user' });
    expect(byUser.count).toBe(2);
    const resolvedAgent = await callJson('list_threads', { status: 'resolved', author: 'agent' });
    expect(resolvedAgent.threads.map((t: ThreadSummary) => t.threadId)).toEqual(['thread-space01']);
  });

  it('lists threads across all collections, oldest first', async () => {
    await store.create({ name: 'Other' });
    await store.addThread({
      collectionId: 'other',
      thread: { author: 'user', body: 'Newest.', anchor: { type: 'collection' } },
    });
    const result = await callJson('list_threads');
    expect(result.count).toBe(5);
    expect(result.threads.at(-1)).toMatchObject({
      collectionId: 'other',
      url: expect.stringContaining('colab-collection-other--collection'),
    });
  });

  it("lists one story's threads from every collection, with collectionId to narrow it", async () => {
    await store.create({ name: 'Other' });
    await store.addItems({ collectionId: 'other', items: [{ storyId: 'example-page--logged-in' }] });
    const [other] = (await store.get({ id: 'other' })).items;
    await store.addThread({
      collectionId: 'other',
      thread: {
        author: 'user',
        body: 'Spacing on the page.',
        anchor: { type: 'story', itemId: other!.id, storyId: 'example-page--logged-in' },
      },
    });
    await store.addThread({
      collectionId: 'other',
      thread: { author: 'user', body: 'Not about a story.', anchor: { type: 'collection' } },
    });
    const all = await callJson('list_threads', { storyId: 'example-page--logged-in' });
    expect(all.threads.map((t: ThreadSummary) => [t.collectionId, t.body])).toEqual([
      ['design-review', 'The page header wraps on narrow screens.'],
      ['other', 'Spacing on the page.'],
    ]);
    const one = await callJson('list_threads', { storyId: 'example-page--logged-in', collectionId: 'other' });
    expect(one.threads.map((t: ThreadSummary) => t.body)).toEqual(['Spacing on the page.']);
    // Element threads count by their target's story, and filters combine.
    const header = await callJson('list_threads', { storyId: 'example-header--logged-out', status: 'open' });
    expect(header.threads.map((t: ThreadSummary) => t.threadId)).toEqual(['thread-login01']);
    expect((await callJson('list_threads', { storyId: 'example-button--secondary' })).count).toBe(0);
  });

  it("keeps a story's threads after the story is taken out of the collection", async () => {
    await store.removeItem({ collectionId: 'design-review', itemId: 'item-page01' });
    const { threads } = await callJson('list_threads', { storyId: 'example-page--logged-in' });
    expect(threads).toEqual([
      expect.objectContaining({
        body: 'The page header wraps on narrow screens.',
        location: expect.objectContaining({ storyId: 'example-page--logged-in', inCollection: false }),
      }),
    ]);
  });
});

describe('start_thread', () => {
  it('asks the user about a whole story, written to the file and broadcast', async () => {
    const events: CollectionChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson<ThreadSummary & { url: string }>('start_thread', {
      collectionId: 'design-review',
      body: 'Should the logged-in page show the avatar on mobile?',
      anchor: { type: 'story', itemId: 'item-page01' },
    });
    expect(result).toMatchObject({
      author: 'agent',
      status: 'open',
      lastAuthor: 'agent',
      waitingOn: 'user',
      url: COLLECTION_URL,
      location: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in', inCollection: true },
    });
    const stored = (await readCollection('design-review')).threads.at(-1);
    expect(stored).toMatchObject({
      id: result.threadId,
      author: 'agent',
      anchor: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in' },
    });
    expect(events).toEqual([expect.objectContaining({ type: 'changed', id: 'design-review', source: 'store' })]);
  });

  it('asks about an element from a selector, filling in the story details from the index', async () => {
    const result = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Is this the right label for signing up?',
      anchor: {
        type: 'element',
        itemId: 'item-header01',
        target: { selector: 'header button:nth-of-type(2)', text: 'Sign up', role: 'button', name: 'Sign up' },
      },
    });
    expect(result.location).toMatchObject({
      type: 'element',
      storyId: 'example-header--logged-out',
      title: 'Example/Header',
      storyFile: './src/stories/Header.stories.ts',
      selector: 'header button:nth-of-type(2)',
      html: '',
    });
    expect((await readCollection('design-review')).threads.at(-1)?.anchor).toEqual({
      type: 'element',
      itemId: 'item-header01',
      target: {
        storyId: 'example-header--logged-out',
        title: 'Example/Header',
        importPath: './src/stories/Header.stories.ts',
        selector: 'header button:nth-of-type(2)',
        html: '',
        text: 'Sign up',
        role: 'button',
        name: 'Sign up',
      },
    });
  });

  it("says whether the collection page found a selector's element: unchecked, then what the page reported", async () => {
    const started = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Which of these buttons is the main action?',
      anchor: { type: 'element', itemId: 'item-header01', target: { selector: 'button' } },
    });
    expect(started.location.match).toEqual({ state: 'unchecked' });
    const listed = async () =>
      (await callJson<{ threads: ThreadSummary[] }>('list_threads', { collectionId: 'design-review' })).threads.find(
        (thread) => thread.threadId === started.threadId,
      )!.location;
    await store.reportThreadMatch({
      collectionId: 'design-review',
      threadId: started.threadId,
      match: { state: 'ambiguous', matches: 2 },
    });
    expect(await listed()).toMatchObject({ selector: 'button', match: { state: 'ambiguous', matches: 2 } });
    const collection = await callJson<{ threads: ThreadSummary[] }>('get_collection', {
      collectionId: 'design-review',
    });
    expect(collection.threads.find((thread) => thread.threadId === started.threadId)!.location).toMatchObject({
      match: { state: 'ambiguous', matches: 2 },
    });
    await store.reportThreadMatch({
      collectionId: 'design-review',
      threadId: started.threadId,
      match: { state: 'missing' },
    });
    expect(await listed()).toMatchObject({ match: { state: 'missing' } });
    // Story and collection threads have no element to match.
    const whole = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Anything missing?',
      anchor: { type: 'collection' },
    });
    expect(whole.location).toEqual({ type: 'collection' });
  });

  it('tells the agent to check the match and re-anchor with a more specific selector', async () => {
    const { tools } = await client.listTools();
    const startThread = tools.find((tool) => tool.name === 'start_thread')!;
    expect(startThread.description).toMatch(/location\.match/);
    expect(startThread.description).toMatch(/more specific selector/);
    expect(JSON.stringify(startThread.inputSchema)).toMatch(/ambiguous/);
    expect(tools.find((tool) => tool.name === 'list_threads')!.description).toMatch(/ambiguous/);
  });

  it('pins to an element copied from an existing thread location', async () => {
    const [existing] = (await callJson('list_threads', { collectionId: 'design-review' })).threads;
    const { location } = existing;
    const result = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'This button also needs an aria-label.',
      anchor: {
        type: 'element',
        itemId: location.itemId,
        target: { ...location, importPath: location.storyFile },
      },
    });
    expect(result.location.selector).toBe(location.selector);
    const onDisk = await readCollection('design-review');
    expect(onDisk.threads.at(-1)?.anchor).toEqual(onDisk.threads[0]!.anchor);
  });

  it('anchors to a story offset, the collection as a whole, or the same place as another thread', async () => {
    const offset = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Cramped here.',
      anchor: { type: 'story', itemId: 'item-header01', x: 10, y: 4 },
    });
    expect(offset.location.offset).toEqual({ x: 10, y: 4 });
    const whole = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Is a disabled state missing from this collection?',
      anchor: { type: 'collection' },
    });
    expect(whole.location).toEqual({ type: 'collection' });
    const same = await callJson('start_thread', {
      collectionId: 'design-review',
      body: 'Same button, another point.',
      anchor: { type: 'sameAs', threadId: 'thread-login01' },
    });
    expect(same.location.selector).toBe('header > div > div:nth-of-type(2) > button:nth-of-type(1)');
  });

  it.each([
    [{ type: 'story', itemId: 'item-missing' }, /no item "item-missing".*item-header01 \(example-header--logged-out\)/],
    [{ type: 'story', itemId: 'item-header01', x: 3 }, /x and anchor.y must be given together/],
    [{ type: 'sameAs', threadId: 'thread-nope' }, /no thread "thread-nope"/],
    [
      { type: 'element', itemId: 'item-button01', target: { storyId: 'example-header--logged-out', selector: 'b' } },
      /does not match item "item-button01"/,
    ],
  ])('rejects a bad anchor %#', async (anchor, message) => {
    const before = await fileText();
    const { isError, text } = await call('start_thread', { collectionId: 'design-review', body: 'x', anchor });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_INPUT: /);
    expect(text).toMatch(message);
    expect(await fileText()).toBe(before);
  });

  it('needs title and story file for an element whose story the index does not know', async () => {
    const bare = await connect({ stories: undefined });
    const anchor = { type: 'element', itemId: 'item-page01', target: { selector: 'h1' } };
    const missing = await callOn(bare, 'start_thread', { collectionId: 'design-review', body: 'x', anchor });
    expect(missing.text).toMatch(/give anchor.target.title and anchor.target.importPath/);
    const given = await callOn(bare, 'start_thread', {
      collectionId: 'design-review',
      body: 'x',
      anchor: { ...anchor, target: { selector: 'h1', title: 'Example/Page', importPath: './Page.stories.ts' } },
    });
    expect(given.isError).toBe(false);
  });

  it('refuses a position anchor (the free-layout view is gone), naming the anchor types there are', async () => {
    const before = await fileText();
    const { isError, text } = await call('start_thread', {
      collectionId: 'design-review',
      body: 'Empty space here.',
      anchor: { type: 'position', x: 1000, y: 1000 },
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/['"]element['"].*['"]story['"].*['"]collection['"].*['"]sameAs['"]/);
    expect(await fileText()).toBe(before);
  });

  it('validates input and always writes as the agent', async () => {
    const empty = await call('start_thread', {
      collectionId: 'design-review',
      body: '   ',
      anchor: { type: 'collection' },
    });
    expect(empty.isError).toBe(true);
    expect(
      (await call('start_thread', { collectionId: 'design-review', body: 'x', anchor: { type: 'circle' } })).isError,
    ).toBe(true);
    const author = await call('start_thread', {
      collectionId: 'design-review',
      body: 'x',
      author: 'user',
      anchor: { type: 'collection' },
    });
    // Extra keys are ignored; the agent can never write as the user.
    expect(JSON.parse(author.text).author).toBe('agent');
  });
});

describe('start_thread from a story id', () => {
  const inboxExists = () =>
    readFile(join(dir, 'inbox.json'), 'utf8').then(
      () => true,
      () => false,
    );

  it("goes on the story's item in the one collection that contains it", async () => {
    const result = await callJson('start_thread', {
      body: 'Should the avatar show on mobile?',
      anchor: { type: 'story', storyId: 'example-page--logged-in' },
    });
    expect(result).toMatchObject({
      collectionId: 'design-review',
      author: 'agent',
      url: COLLECTION_URL,
      location: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in' },
    });
    expect((await readCollection('design-review')).threads.at(-1)?.anchor).toEqual({
      type: 'story',
      itemId: 'item-page01',
      storyId: 'example-page--logged-in',
    });
    expect(await inboxExists()).toBe(false);
  });

  it.each([
    ['anchor.storyId', { storyId: 'example-header--logged-out', target: { selector: 'h1' } }],
    ['anchor.target.storyId', { target: { storyId: 'example-header--logged-out', selector: 'h1' } }],
  ])('pins to an element of a story named by %s, filling in its details from the index', async (_, anchor) => {
    const result = await callJson('start_thread', { body: 'Too big?', anchor: { type: 'element', ...anchor } });
    expect(result).toMatchObject({ collectionId: 'design-review' });
    expect((await readCollection('design-review')).threads.at(-1)?.anchor).toEqual({
      type: 'element',
      itemId: 'item-header01',
      target: {
        storyId: 'example-header--logged-out',
        title: 'Example/Header',
        importPath: './src/stories/Header.stories.ts',
        selector: 'h1',
        html: '',
        text: '',
      },
    });
  });

  it('goes to the Inbox, creating it and adding the story, when no collection contains the story', async () => {
    const events: CollectionChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const before = await fileText();
    const first = await callJson('start_thread', {
      body: 'Is the secondary button too light?',
      anchor: { type: 'story', storyId: 'example-button--secondary', x: 4, y: 2 },
    });
    expect(first).toMatchObject({
      collectionId: 'inbox',
      author: 'agent',
      waitingOn: 'user',
      url: `${BASE_URL}/?path=/story/colab-collection-inbox--collection`,
      location: { type: 'story', storyId: 'example-button--secondary', inCollection: true, offset: { x: 4, y: 2 } },
    });
    const inbox = await readCollection('inbox');
    expect(inbox.name).toBe('Inbox');
    expect(inbox.items.map((item) => item.storyId)).toEqual(['example-button--secondary']);
    expect(inbox.threads[0]!.anchor).toEqual({
      type: 'story',
      itemId: inbox.items[0]!.id,
      storyId: 'example-button--secondary',
      x: 4,
      y: 2,
    });
    expect(events).toEqual([expect.objectContaining({ type: 'changed', id: 'inbox', source: 'store' })]);
    expect(await fileText()).toBe(before);

    // An element of another story in no collection joins the same Inbox; the story is added once.
    const element = await callJson('start_thread', {
      body: 'Wrong label?',
      anchor: { type: 'element', storyId: 'example-header--logged-in', target: { selector: 'button' } },
    });
    expect(element).toMatchObject({
      collectionId: 'inbox',
      location: { type: 'element', storyId: 'example-header--logged-in', storyFile: './src/stories/Header.stories.ts' },
    });
    // The Inbox now contains the button story, so the next thread on it goes there without the Inbox rule.
    await callJson('start_thread', {
      body: 'Another one.',
      anchor: { type: 'story', storyId: 'example-button--secondary' },
    });
    const after = await readCollection('inbox');
    expect(after.items.map((item) => item.storyId)).toEqual(['example-button--secondary', 'example-header--logged-in']);
    expect(after.threads).toHaveLength(3);
    const listed = await callJson('list_threads', { storyId: 'example-button--secondary' });
    expect(listed.threads.map((t: ThreadSummary) => t.body)).toEqual([
      'Is the secondary button too light?',
      'Another one.',
    ]);
  });

  it('needs collectionId for a story in several collections, and then uses that one', async () => {
    await store.create({ name: 'Other' });
    await store.addItems({ collectionId: 'other', items: [{ storyId: 'example-page--logged-in' }] });
    const before = await fileText();
    const refused = await call('start_thread', {
      body: 'Which one?',
      anchor: { type: 'story', storyId: 'example-page--logged-in' },
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/^INVALID_INPUT: /);
    expect(refused.text).toMatch(/in 2 collections: design-review \(.*\), other \(Other\); give collectionId/);
    expect(await fileText()).toBe(before);
    expect((await readCollection('other')).threads).toEqual([]);

    const chosen = await callJson('start_thread', {
      collectionId: 'other',
      body: 'This one.',
      anchor: { type: 'story', storyId: 'example-page--logged-in' },
    });
    const other = await readCollection('other');
    expect(chosen).toMatchObject({ collectionId: 'other', location: { itemId: other.items[0]!.id } });
    expect(other.threads.map((thread) => thread.body)).toEqual(['This one.']);
  });

  it.each([
    [
      'a story not in the named collection',
      { collectionId: 'design-review', anchor: { type: 'story', storyId: 'example-button--secondary' } },
      /story "example-button--secondary" is not in collection "design-review"; add it with add_stories/,
    ],
    [
      'an itemId with another story id',
      {
        collectionId: 'design-review',
        anchor: { type: 'story', itemId: 'item-page01', storyId: 'example-button--primary' },
      },
      /anchor.storyId "example-button--primary" does not match item "item-page01"/,
    ],
    [
      'storyId and target.storyId that disagree',
      {
        anchor: {
          type: 'element',
          storyId: 'example-page--logged-in',
          target: { storyId: 'example-header--logged-out', selector: 'h1' },
        },
      },
      /does not match anchor.storyId/,
    ],
    ['neither itemId nor storyId', { collectionId: 'design-review', anchor: { type: 'story' } }, /give anchor.itemId/],
    [
      'an itemId without collectionId',
      { anchor: { type: 'story', itemId: 'item-page01' } },
      /give collectionId with anchor.itemId, or give anchor.storyId/,
    ],
    [
      'a collection anchor without collectionId',
      { anchor: { type: 'collection' } },
      /give collectionId: a "collection"/,
    ],
    [
      'a story in no collection and not in the index',
      { anchor: { type: 'story', storyId: 'example-nope--missing' } },
      /not in Storybook's index.*find_stories/,
    ],
  ])('refuses %s, writing nothing', async (_, args, message) => {
    const before = await fileText();
    const { isError, text } = await call('start_thread', { body: 'x', ...args });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_INPUT: /);
    expect(text).toMatch(message);
    expect(await fileText()).toBe(before);
    expect(await inboxExists()).toBe(false);
  });

  it("refuses to start an Inbox thread when Storybook's index can't be read", async () => {
    const bare = await connect({ stories: undefined });
    const { isError, text } = await callOn(bare, 'start_thread', {
      body: 'x',
      anchor: { type: 'story', storyId: 'example-button--secondary' },
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/story index could not be read/);
    expect(await inboxExists()).toBe(false);
    // A story already in a collection needs no index.
    const placed = await callOn(bare, 'start_thread', {
      body: 'x',
      anchor: { type: 'story', storyId: 'example-page--logged-in' },
    });
    expect(placed.isError).toBe(false);
  });

  it('tells the agent how to comment on any story', async () => {
    const { tools } = await client.listTools();
    const startThread = tools.find((tool) => tool.name === 'start_thread')!;
    expect(startThread.description).toMatch(/Inbox/);
    expect(startThread.inputSchema.required ?? []).not.toContain('collectionId');
    expect(JSON.stringify(tools.find((tool) => tool.name === 'list_threads')!.inputSchema)).toMatch(/storyId/);
  });
});

describe('reply, resolve and reopen', () => {
  it('replies as the agent', async () => {
    const result = await callJson('reply_to_thread', {
      collectionId: 'design-review',
      threadId: 'thread-button01',
      body: 'Added a Disabled story.',
    });
    expect(result.replies).toEqual([expect.objectContaining({ author: 'agent', body: 'Added a Disabled story.' })]);
    expect(result).toMatchObject({ lastAuthor: 'agent', waitingOn: 'user', url: COLLECTION_URL });
    const stored = (await readCollection('design-review')).threads.find((t) => t.id === 'thread-button01');
    expect(stored?.replies).toEqual([expect.objectContaining({ author: 'agent', body: 'Added a Disabled story.' })]);
  });

  it('resolves and reopens', async () => {
    const resolved = await callJson('resolve_thread', { collectionId: 'design-review', threadId: 'thread-login01' });
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedAt).toMatch(/Z$/);
    expect(resolved).not.toHaveProperty('waitingOn');
    expect((await readCollection('design-review')).threads[0]).toMatchObject({ status: 'resolved' });

    const reopened = await callJson('reopen_thread', { collectionId: 'design-review', threadId: 'thread-login01' });
    expect(reopened.status).toBe('open');
    expect(reopened).not.toHaveProperty('resolvedAt');
    const stored = (await readCollection('design-review')).threads[0];
    expect(stored?.status).toBe('open');
    expect(stored?.resolvedAt).toBeUndefined();
  });

  it('refuses a message over 10,000 characters with an error that says the limit, writing nothing', async () => {
    const before = await fileText();
    const tooLong = 'a'.repeat(10_001);
    const attempts = [
      call('start_thread', { collectionId: 'design-review', body: tooLong, anchor: { type: 'collection' } }),
      call('reply_to_thread', { collectionId: 'design-review', threadId: 'thread-button01', body: tooLong }),
    ];
    for (const { isError, text } of await Promise.all(attempts)) {
      expect(isError).toBe(true);
      expect(text).toContain('must be at most 10,000 characters; this one has 10,001');
    }
    expect(await fileText()).toBe(before);
    const longest = await callJson('reply_to_thread', {
      collectionId: 'design-review',
      threadId: 'thread-button01',
      body: 'a'.repeat(10_000),
    });
    expect(longest.replies.at(-1).body).toHaveLength(10_000);
  });

  it('reports an unknown thread', async () => {
    for (const name of ['reply_to_thread', 'resolve_thread', 'reopen_thread']) {
      const { isError, text } = await call(name, { collectionId: 'design-review', threadId: 'thread-nope', body: 'x' });
      expect(isError).toBe(true);
      expect(text).toMatch(/^NOT_FOUND: /);
    }
  });
});

describe('files from older versions of the addon', () => {
  beforeEach(async () => {
    await copyFile(OLDER_FILE, join(dir, 'design-review.json'));
  });

  it('are not opened: reading names the file and says it is from an older version', async () => {
    const before = await fileText();
    const { isError, text } = await call('get_collection', { collectionId: 'design-review' });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_FILE: .*design-review\.json/);
    expect(text).toMatch(/written by an older version of the addon .*CHANGELOG/);
    expect(await fileText()).toBe(before);
  });

  it('are never written: every change is refused and the file stays as it was', async () => {
    const before = await fileText();
    const changes: [string, Record<string, unknown>][] = [
      ['add_stories', { stories: [{ storyId: 'example-page--logged-in' }] }],
      ['update_collection', { name: 'Renamed' }],
      ['start_thread', { body: 'Hello', anchor: { type: 'collection' } }],
      ['reply_to_thread', { threadId: 'thread-button01', body: 'Done.' }],
      ['resolve_thread', { threadId: 'thread-button01' }],
    ];
    for (const [name, args] of changes) {
      const { isError, text } = await call(name, { collectionId: 'design-review', ...args });
      expect(isError, name).toBe(true);
      expect(text, name).toMatch(/^INVALID_FILE: /);
    }
    expect(await fileText()).toBe(before);
  });

  it('do not break listing: other tools still work and the list leaves the file out', async () => {
    const { isError } = await call('list_collections', {});
    expect(isError).toBe(false);
    const { threads } = await callJson('list_threads', {});
    expect(threads).toEqual([]);
  });
});

describe("the agent's own work", () => {
  const BUTTON = {
    storyFile: './src/stories/Button.stories.ts',
    storyIds: ['example-button--primary', 'example-button--secondary'],
  };

  it('show_presence tells the page where the agent is, and rejects unknown stories', async () => {
    const activity = createAgentActivity();
    const agent = await connect({ activity });
    await callOn(agent, 'show_presence', {
      storyIds: ['example-button--primary'],
      state: 'working',
      message: 'Restyling',
    });
    expect(activity.presence()).toEqual([{ storyId: 'example-button--primary', state: 'working', label: 'Restyling' }]);
    await callOn(agent, 'show_presence', { storyIds: ['example-button--primary'], state: 'done' });
    expect(activity.presence()).toEqual([{ storyId: 'example-button--primary', state: 'done', label: 'Done' }]);
    const unknown = await callOn(agent, 'show_presence', { storyIds: ['nope--nope'], state: 'working' });
    expect(unknown).toEqual({ isError: true, text: expect.stringContaining('nope--nope') });
  });

  it('says which element the agent is at: the one it names, or the one its comment is on', async () => {
    const activity = createAgentActivity();
    const agent = await connect({ activity });
    const selector = '.storybook-button';
    const storyIds = ['example-button--primary'];
    await callOn(agent, 'show_presence', { storyIds, state: 'working', selector });
    expect(activity.presence()).toEqual([
      { storyId: 'example-button--primary', state: 'working', label: 'Working', selector },
    ]);
    await callOn(agent, 'start_thread', {
      body: 'Rounder now.',
      anchor: { type: 'element', storyId: 'example-button--secondary', target: { selector: 'button' } },
    });
    expect(activity.presence()).toContainEqual({
      storyId: 'example-button--secondary',
      state: 'working',
      label: 'Commenting',
      selector: 'button',
    });
  });

  it('lists a changed story until the agent comments on it', async () => {
    const activity = createAgentActivity();
    const agent = await connect({ activity });
    const { id } = await store.create({ name: 'Buttons' });
    await store.addItems({ collectionId: id, items: [{ storyId: 'example-button--primary' }] });
    activity.edited('src/stories/Button.tsx', [BUTTON]);
    const list = async () => JSON.parse((await callOn(agent, 'list_uncommented_changes')).text);
    expect(await list()).toMatchObject({
      count: 1,
      changes: [{ storyFile: BUTTON.storyFile, changedFiles: ['src/stories/Button.tsx'] }],
    });
    const started = await callOn(agent, 'start_thread', {
      collectionId: id,
      body: 'The button has rounder corners.',
      anchor: { type: 'story', storyId: 'example-button--primary' },
    });
    expect(started.isError).toBe(false);
    expect(await list()).toEqual({ count: 0, changes: [] });
  });

  it('takes a comment on the whole collection for every story in it', async () => {
    const activity = createAgentActivity();
    const agent = await connect({ activity });
    const { id } = await store.create({ name: 'Buttons' });
    await store.addItems({ collectionId: id, items: [{ storyId: 'example-button--primary' }] });
    activity.edited('src/stories/Button.tsx', [BUTTON]);
    await callOn(agent, 'start_thread', { collectionId: id, body: 'New radius.', anchor: { type: 'collection' } });
    expect(await activity.uncommented(store)).toEqual([]);
  });
});

describe('sections', () => {
  it('groups stories by section name in create_collection and add_stories', async () => {
    const created = await callJson('create_collection', {
      name: 'States',
      stories: [
        { storyId: 'example-button--primary', section: 'Loading states' },
        { storyId: 'example-header--logged-out', section: 'Errors' },
        { storyId: 'example-header--logged-in', section: 'Loading states' },
      ],
    });
    const [first, second, third] = created.stories.map((story: { itemId: string }) => story.itemId);
    expect(created.sections).toEqual([
      { sectionId: expect.any(String), name: 'Loading states', itemIds: [first, third] },
      { sectionId: expect.any(String), name: 'Errors', itemIds: [second] },
    ]);
    const added = await callJson('add_stories', {
      collectionId: created.collectionId,
      stories: [{ storyId: 'example-button--primary', section: 'Errors' }],
    });
    expect(added.sections).toHaveLength(2);
    expect(added.sections[1].itemIds).toEqual([second, added.addedItemIds[0]]);
  });

  it('a failed membership write may already have cleared positions, so a guide must reread before continuing', async () => {
    const collectionId = 'design-review';
    const itemId = 'item-header01';
    await callJson('set_story_positions', { collectionId, positions: [{ itemId, position: { x: 90, y: 100 } }] });
    const before = await readCollection(collectionId);
    vi.spyOn(store, 'setSections').mockRejectedValueOnce(Error('concurrent edit'));
    const result = await call('set_section', { collectionId, name: 'Review', itemIds: [itemId] });
    expect(result.isError).toBe(true);
    const after = await readCollection(collectionId);
    expect(after.items.find((i) => i.id === itemId)).not.toHaveProperty('position');
    expect(after.sections).toEqual(before.sections);
    expect(after.threads).toEqual(before.threads);
  });

  it('creates, refills, renames and removes a section with set_section', async () => {
    const collectionId = 'design-review';
    await callJson('set_story_positions', {
      collectionId,
      positions: [
        { itemId: 'item-header01', position: { x: 0, y: 0 } },
        { itemId: 'item-page01', position: { x: 900, y: 0 } },
      ],
    });
    const made = await callJson('set_section', { collectionId, name: 'Loading states', itemIds: ['item-header01'] });
    const { sectionId } = made;
    expect(made.sections).toEqual([{ sectionId, name: 'Loading states', itemIds: ['item-header01'] }]);
    // Laid out with its section; the other story stays where it was put.
    expect(made.stories[0]).not.toHaveProperty('position');
    expect(made.stories[2].position).toEqual({ x: 900, y: 0 });

    const changed = await callJson('set_section', {
      collectionId,
      sectionId,
      name: 'Spinners',
      itemIds: ['item-button01', 'item-page01'],
    });
    expect(changed.sections).toEqual([{ sectionId, name: 'Spinners', itemIds: ['item-button01', 'item-page01'] }]);

    const removed = await callJson('set_section', { collectionId, sectionId, itemIds: [] });
    expect(removed).not.toHaveProperty('sections');
    expect(removed.removedSectionId).toBe(sectionId);
    expect(removed.stories).toHaveLength(3);
  });

  it('names what is wrong and changes nothing', async () => {
    const before = await fileText();
    const collectionId = 'design-review';
    for (const [args, message] of [
      [{ name: 'Empty' }, /itemIds/],
      [{ name: 'Bad', itemIds: ['item-nope'] }, /item-nope/],
      [{ sectionId: 'nope', name: 'Bad' }, /no section "nope"/],
    ] as const) {
      const result = await call('set_section', { collectionId, ...args });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(message);
    }
    expect(await fileText()).toBe(before);
  });
});
