import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type CanvasFile, parseCanvasFile } from '../../canvas-file';
import type { CanvasChangeEvent } from '../../channel';
import { type CanvasStore, createCanvasStore } from '../canvas-store';
import type { ThreadSummary } from './format';
import { type ColabMcpServerOptions, type StoryIndex, createColabMcpServer } from './tools';

const FIXTURE = join(__dirname, '../../__fixtures__/example-canvas.json');
const FIXTURE_V1 = join(__dirname, '../../__fixtures__/v1/example-canvas.json');
const BASE_URL = 'http://localhost:6006';
const CANVAS_URL = `${BASE_URL}/?path=/story/colab-canvas-design-review--canvas`;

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
let store: CanvasStore;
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

async function readCanvas(id: string): Promise<CanvasFile> {
  const result = parseCanvasFile(await readFile(join(dir, `${id}.json`), 'utf8'));
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.canvas;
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
  store = createCanvasStore({ dir });
  client = await connect();
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('tool list', () => {
  it('registers the canvas tools with descriptions and annotations', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'add_stories',
      'create_canvas',
      'find_stories',
      'get_canvas',
      'list_canvases',
      'list_threads',
      'remove_story',
      'reopen_thread',
      'reorder_stories',
      'reply_to_thread',
      'resolve_thread',
      'set_story_note',
      'set_story_viewport',
      'start_thread',
      'update_canvas',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(40);
    }
    const byName = (name: string) => tools.find((tool) => tool.name === name);
    expect(byName('get_canvas')?.annotations?.readOnlyHint).toBe(true);
    expect(byName('find_stories')?.annotations?.readOnlyHint).toBe(true);
    expect(byName('start_thread')?.annotations?.readOnlyHint).toBe(false);
    expect(byName('remove_story')?.annotations?.destructiveHint).toBe(true);
  });

  it('describes the build-a-canvas flow and does not announce list-changed notifications', () => {
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false);
    const instructions = client.getInstructions() ?? '';
    for (const tool of ['find_stories', 'create_canvas', 'add_stories', 'start_thread', 'list_threads']) {
      expect(instructions).toContain(tool);
    }
    expect(instructions).toMatch(/url/);
  });
});

describe('list_canvases', () => {
  it('lists canvases with links, and invalid files', async () => {
    await store.create({ name: 'Second board' });
    await writeFile(join(dir, 'broken.json'), '{ nope');
    const result = await callJson('list_canvases');
    expect(result.canvases).toEqual([
      expect.objectContaining({
        canvasId: 'design-review',
        name: 'Design review',
        view: 'grid',
        url: CANVAS_URL,
        storyCount: 3,
        threadCount: 3,
        openThreadCount: 2,
      }),
      expect.objectContaining({ canvasId: 'second-board', storyCount: 0, threadCount: 0 }),
    ]);
    expect(result.invalid).toEqual([expect.objectContaining({ id: 'broken', file: 'broken.json' })]);
  });

  it('omits "invalid" when every file is valid', async () => {
    expect(await callJson('list_canvases')).not.toHaveProperty('invalid');
  });

  it('gives relative links when the Storybook origin is not known', async () => {
    const bare = await connect({ baseUrl: undefined });
    const { canvases } = JSON.parse((await callOn(bare, 'list_canvases')).text);
    expect(canvases[0].url).toBe('/?path=/story/colab-canvas-design-review--canvas');
  });
});

describe('get_canvas', () => {
  it('returns the stories in order with notes, and threads with who spoke last', async () => {
    const result = await callJson('get_canvas', { canvasId: 'design-review' });
    expect(result).toMatchObject({
      canvasId: 'design-review',
      name: 'Design review',
      description: 'Header and button polish before the 0.2 release.',
      view: 'grid',
      url: CANVAS_URL,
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
    const { stories: listed } = JSON.parse((await callOn(later, 'get_canvas', { canvasId: 'design-review' })).text);
    expect(listed[2]).toEqual({ itemId: 'item-page01', storyId: 'example-page--logged-in', missing: true });
    expect(listed[0]).not.toHaveProperty('missing');
  });

  it('omits story details it cannot look up, without calling the stories missing', async () => {
    const bare = await connect({ stories: undefined });
    const parsed = JSON.parse((await callOn(bare, 'get_canvas', { canvasId: 'design-review' })).text);
    expect(parsed.stories[0]).not.toHaveProperty('storyFile');
    expect(parsed.stories[0]).not.toHaveProperty('missing');
    // Element targets carry their own story file, so they stay complete.
    expect(parsed.threads[0].location.storyFile).toBe('./src/stories/Header.stories.ts');
  });

  it('reports a missing canvas as an error the agent can read', async () => {
    const { isError, text } = await call('get_canvas', { canvasId: 'nope' });
    expect(isError).toBe(true);
    expect(text).toMatch(/^NOT_FOUND: /);
  });

  it('rejects an id that is not a canvas id before touching the disk', async () => {
    const { isError, text } = await call('get_canvas', { canvasId: '../secrets' });
    expect(isError).toBe(true);
    expect(text).toMatch(/canvas id/);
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

describe('create_canvas', () => {
  it('returns only once Storybook lists the new canvas, so its link opens it', async () => {
    const waited: string[] = [];
    let release!: () => void;
    const listed = new Promise<void>((resolve) => (release = resolve));
    const waiting = await connect({
      waitForCanvas: async (canvasId) => {
        waited.push(canvasId);
        await listed;
      },
    });
    let done = false;
    const result = callOn(waiting, 'create_canvas', { name: 'Waits', stories: ['example-button--primary'] }).then(
      (r) => ((done = true), r),
    );
    await vi.waitFor(() => expect(waited).toEqual(['waits']));
    // The file is written (with its stories) before the wait starts.
    expect((await readCanvas('waits')).items).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    release();
    expect(JSON.parse((await result).text)).toMatchObject({ canvasId: 'waits', stories: [expect.anything()] });
  });

  it('creates a canvas from stories with notes, in order, and returns its link', async () => {
    const events: CanvasChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson('create_canvas', {
      name: 'Button states',
      description: 'Every Button variant side by side.',
      view: 'rows',
      stories: [
        'example-button--secondary',
        { storyId: 'example-button--primary', note: 'Compare the hover colour with Secondary.' },
      ],
    });
    expect(result).toMatchObject({
      canvasId: 'button-states',
      name: 'Button states',
      description: 'Every Button variant side by side.',
      view: 'rows',
      url: `${BASE_URL}/?path=/story/colab-canvas-button-states--canvas`,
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

    const onDisk = await readCanvas('button-states');
    expect(onDisk).toMatchObject({ schemaVersion: 2, view: 'rows' });
    expect(onDisk.items.map((item) => item.id)).toEqual(result.stories.map((s: { itemId: string }) => s.itemId));
    expect(events.every((event) => event.source === 'store' && event.id === 'button-states')).toBe(true);
  });

  it('defaults to the grid view, an empty collection, and a free id', async () => {
    const result = await callJson('create_canvas', { name: 'Design review' });
    expect(result).toMatchObject({ canvasId: 'design-review-2', view: 'grid', stories: [] });
  });

  it('creates a canvas in the columns view', async () => {
    const result = await callJson('create_canvas', { name: 'Side by side', view: 'columns' });
    expect(result).toMatchObject({ canvasId: 'side-by-side', view: 'columns' });
    expect(await readCanvas('side-by-side')).toMatchObject({ view: 'columns' });
  });

  it('uses a given id and refuses one that is taken', async () => {
    expect((await callJson('create_canvas', { name: 'Anything', id: 'my-board' })).canvasId).toBe('my-board');
    const { isError, text } = await call('create_canvas', { name: 'Again', id: 'my-board' });
    expect(isError).toBe(true);
    expect(text).toMatch(/^ALREADY_EXISTS: /);
  });

  it('names unknown story ids, suggests stories of the same component and creates nothing', async () => {
    const { isError, text } = await call('create_canvas', {
      name: 'Broken',
      stories: ['example-button--primary', 'example-button--tertiary', 'nothing--here', 'example-button--tertiary'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_INPUT: not in Storybook's index: "example-button--tertiary", "nothing--here"\./);
    expect(text).toContain('example-button--primary, example-button--secondary');
    expect(text).toContain('find_stories');
    expect((await store.list()).canvases.map((c) => c.id)).toEqual(['design-review']);
  });

  it('refuses to add stories it cannot check, but can still create an empty canvas', async () => {
    const bare = await connect({ stories: undefined });
    const refused = await callOn(bare, 'create_canvas', { name: 'Unchecked', stories: ['example-button--primary'] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/story index could not be read/);
    expect((await store.list()).canvases).toHaveLength(1);
    expect((await callOn(bare, 'create_canvas', { name: 'Empty' })).isError).toBe(false);
  });

  it('validates notes before creating anything', async () => {
    const { isError } = await call('create_canvas', {
      name: 'Long note',
      stories: [{ storyId: 'example-button--primary', note: 'x'.repeat(501) }],
    });
    expect(isError).toBe(true);
    expect((await store.list()).canvases).toHaveLength(1);
  });
});

describe('add_stories', () => {
  it('adds at the end, returning the new item ids and stories already on the canvas', async () => {
    const result = await callJson('add_stories', {
      canvasId: 'design-review',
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
    expect(result.alreadyOnCanvas).toEqual(['example-button--primary']);
    expect(result.url).toBe(CANVAS_URL);
    expect((await readCanvas('design-review')).items.at(-1)).toMatchObject({ note: 'Again, for contrast.' });
  });

  it('inserts at an index', async () => {
    const result = await callJson('add_stories', {
      canvasId: 'design-review',
      stories: ['example-header--logged-in'],
      index: 0,
    });
    expect(storyIds(result)[0]).toBe('example-header--logged-in');
    expect(result).not.toHaveProperty('alreadyOnCanvas');
  });

  it('names unknown story ids and changes nothing', async () => {
    const before = await fileText();
    const { isError, text } = await call('add_stories', {
      canvasId: 'design-review',
      stories: ['example-button--secondary', 'example-card--default'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/"example-card--default"/);
    expect(text).not.toMatch(/"example-button--secondary"/);
    expect(await fileText()).toBe(before);
  });

  it('reports a missing canvas', async () => {
    const { text } = await call('add_stories', { canvasId: 'nope', stories: ['example-button--primary'] });
    expect(text).toMatch(/^NOT_FOUND: /);
  });
});

describe('remove_story, set_story_note, reorder_stories, update_canvas', () => {
  it('removes a story and lists the threads that were about it', async () => {
    const result = await callJson('remove_story', { canvasId: 'design-review', itemId: 'item-button01' });
    expect(storyIds(result)).toEqual(['example-header--logged-out', 'example-page--logged-in']);
    expect(result.removed).toEqual({ itemId: 'item-button01', storyId: 'example-button--primary' });
    expect(result.threadsAboutRemovedStory).toEqual(['thread-button01']);
    const { threads } = await callJson('list_threads', { canvasId: 'design-review' });
    expect(threads[2].location).toMatchObject({ type: 'story', itemId: 'item-button01', onCanvas: false });
  });

  it('reports an unknown item', async () => {
    const { text } = await call('remove_story', { canvasId: 'design-review', itemId: 'item-nope' });
    expect(text).toMatch(/^NOT_FOUND: .*item-nope/);
  });

  it('sets and removes a note', async () => {
    const noted = await callJson('set_story_note', {
      canvasId: 'design-review',
      itemId: 'item-page01',
      note: 'The avatar overlaps the title here.',
    });
    expect(noted.stories[2].note).toBe('The avatar overlaps the title here.');
    const cleared = await callJson('set_story_note', {
      canvasId: 'design-review',
      itemId: 'item-header01',
      note: null,
    });
    expect(cleared.stories[0]).not.toHaveProperty('note');
    expect((await readCanvas('design-review')).items[0]).not.toHaveProperty('note');
    const tooLong = await call('set_story_note', {
      canvasId: 'design-review',
      itemId: 'item-page01',
      note: 'x'.repeat(501),
    });
    expect(tooLong.isError).toBe(true);
  });

  it('reorders: listed stories first, the rest after in their order', async () => {
    const events: CanvasChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson('reorder_stories', {
      canvasId: 'design-review',
      itemIds: ['item-page01', 'item-button01'],
    });
    expect(result.stories.map((s: { itemId: string }) => s.itemId)).toEqual([
      'item-page01',
      'item-button01',
      'item-header01',
    ]);
    expect((await readCanvas('design-review')).items.map((item) => item.id)).toEqual([
      'item-page01',
      'item-button01',
      'item-header01',
    ]);
    // One write for the whole reorder, so an open page updates once.
    expect(events.filter((event) => event.type === 'changed')).toHaveLength(1);
  });

  it('does not write when the order is already right, and names unknown items', async () => {
    const before = await fileText();
    await callJson('reorder_stories', { canvasId: 'design-review', itemIds: ['item-header01', 'item-button01'] });
    expect(await fileText()).toBe(before);
    const { isError, text } = await call('reorder_stories', {
      canvasId: 'design-review',
      itemIds: ['item-page01', 'item-ghost'],
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/no item "item-ghost".*item-header01 \(example-header--logged-out\)/);
    expect(await fileText()).toBe(before);
  });

  it('sets the view, renames and describes', async () => {
    const result = await callJson('update_canvas', {
      canvasId: 'design-review',
      view: 'rows',
      name: 'Header review',
      description: null,
    });
    expect(result).toMatchObject({ view: 'rows', name: 'Header review', url: CANVAS_URL });
    expect(result).not.toHaveProperty('description');
    expect(await readCanvas('design-review')).toMatchObject({ view: 'rows', name: 'Header review' });
    expect((await call('update_canvas', { canvasId: 'design-review' })).text).toMatch(/at least one/);
    expect((await call('update_canvas', { canvasId: 'design-review', view: 'list' })).isError).toBe(true);
    // The canvas view is gone: refused, naming the views there are.
    const removed = await call('update_canvas', { canvasId: 'design-review', view: 'canvas' });
    expect(removed.isError).toBe(true);
    expect(removed.text).toMatch(/"grid".*"rows".*"columns"/);
    expect((await readCanvas('design-review')).view).toBe('rows');
    expect(await callJson('update_canvas', { canvasId: 'design-review', view: 'columns' })).toMatchObject({
      view: 'columns',
    });
    expect(await readCanvas('design-review')).toMatchObject({ view: 'columns' });
  });
});

describe('viewports', () => {
  const PROJECT = [
    { key: 'phone', name: 'Phone', width: 375, height: 667, type: 'mobile' },
    { key: 'laptop', name: 'Laptop', width: 1366, height: 768, type: 'desktop' },
  ];

  it('sets the canvas viewport by name or width, and null removes it', async () => {
    const named = await callJson('update_canvas', { canvasId: 'design-review', viewport: 'mobile1' });
    expect(named.viewport).toBe('mobile1');
    expect((await readCanvas('design-review')).viewport).toEqual({ name: 'mobile1' });
    expect((await callJson('update_canvas', { canvasId: 'design-review', viewport: 1024 })).viewport).toBe(1024);
    expect((await readCanvas('design-review')).viewport).toEqual({ width: 1024 });
    expect((await callJson('update_canvas', { canvasId: 'design-review', viewport: '800px' })).viewport).toBe(800);
    const auto = await callJson('update_canvas', { canvasId: 'design-review', viewport: null });
    expect(auto).not.toHaveProperty('viewport');
    expect(await fileText()).not.toContain('viewport');
  });

  it('rejects an unknown viewport name, naming the valid ones, and writes nothing (not even the other changes)', async () => {
    const before = await fileText();
    const { isError, text } = await call('update_canvas', {
      canvasId: 'design-review',
      name: 'Renamed',
      viewport: 'iphone99',
    });
    expect(isError).toBe(true);
    expect(text).toContain(
      'INVALID_INPUT: unknown viewport "iphone99"; valid viewports: "mobile1" (Small mobile, 320 × 568)',
    );
    expect(text).toContain('"desktop" (Desktop, 1280 × 1024), or a width in pixels');
    expect(text).toContain("Checked against Storybook's default viewports");
    expect((await call('update_canvas', { canvasId: 'design-review', viewport: 12 })).text).toMatch(/from 40 to 4000/);
    expect(await fileText()).toBe(before);
  });

  it("checks names against the project's list once a page has reported it", async () => {
    await store.reportViewportOptions({ options: PROJECT });
    const { text } = await call('update_canvas', { canvasId: 'design-review', viewport: 'mobile1' });
    expect(text).toBe(
      'INVALID_INPUT: unknown viewport "mobile1"; valid viewports: "phone" (Phone, 375 × 667), "laptop" (Laptop, 1366 × 768), or a width in pixels',
    );
    expect((await callJson('update_canvas', { canvasId: 'design-review', viewport: 'Phone' })).viewport).toBe('phone');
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
    for (const name of ['create_canvas', 'update_canvas', 'set_story_viewport']) {
      const description = viewportOf(name);
      expect(description, name).toContain(
        '"mobile1" (Small mobile, 320 × 568), "mobile2" (Large mobile, 414 × 896), "tablet" (Tablet, 834 × 1112), "desktop" (Desktop, 1280 × 1024), or a width in pixels (40–4000)',
      );
      expect(description, name).toContain("This is Storybook's default list");
    }
  });

  it("sets and resets one story's viewport", async () => {
    const set = await callJson('set_story_viewport', {
      canvasId: 'design-review',
      itemId: 'item-button01',
      viewport: 'tablet',
    });
    expect(set.stories[1]).toMatchObject({ itemId: 'item-button01', viewport: 'tablet' });
    expect(set.stories[0]).not.toHaveProperty('viewport');
    expect((await readCanvas('design-review')).items[1]?.viewport).toEqual({ name: 'tablet' });
    const width = await callJson('set_story_viewport', {
      canvasId: 'design-review',
      itemId: 'item-button01',
      viewport: 390,
    });
    expect(width.stories[1].viewport).toBe(390);
    const reset = await callJson('set_story_viewport', {
      canvasId: 'design-review',
      itemId: 'item-button01',
      viewport: null,
    });
    expect(reset.stories[1]).not.toHaveProperty('viewport');
    expect(await fileText()).not.toContain('viewport');
    const bad = await call('set_story_viewport', {
      canvasId: 'design-review',
      itemId: 'item-button01',
      viewport: 'watch',
    });
    expect(bad.text).toMatch(/unknown viewport "watch"; valid viewports: "mobile1"/);
    const unknownItem = await call('set_story_viewport', {
      canvasId: 'design-review',
      itemId: 'item-x',
      viewport: 390,
    });
    expect(unknownItem.text).toMatch(/^NOT_FOUND/);
  });

  it('creates a canvas with a viewport and stories with their own, checking every name first', async () => {
    const created = await callJson('create_canvas', {
      name: 'Phones',
      viewport: 'mobile2',
      stories: ['example-button--primary', { storyId: 'example-button--secondary', viewport: 1280 }],
    });
    expect(created.viewport).toBe('mobile2');
    expect(created.stories.map((story: { viewport?: unknown }) => story.viewport)).toEqual([undefined, 1280]);
    expect(await readCanvas('phones')).toMatchObject({ viewport: { name: 'mobile2' } });
    const bad = await call('create_canvas', {
      name: 'Nope',
      stories: [{ storyId: 'example-button--primary', viewport: 'pixel' }],
    });
    expect(bad.text).toMatch(/unknown viewport "pixel"/);
    expect((await callJson('list_canvases')).canvases.map((c: { id: string }) => c.id)).not.toContain('nope');
    const added = await callJson('add_stories', {
      canvasId: 'phones',
      stories: [{ storyId: 'example-page--logged-in', viewport: 'tablet' }],
    });
    expect(added.stories[2]).toMatchObject({ storyId: 'example-page--logged-in', viewport: 'tablet' });
  });
});

describe('list_threads', () => {
  beforeEach(async () => {
    await store.addThread({
      canvasId: 'design-review',
      thread: {
        author: 'user',
        body: 'The page header wraps on narrow screens.',
        anchor: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in' },
      },
    });
  });

  it('returns each element thread with its full target and who spoke last', async () => {
    const { threads } = await callJson<{ threads: ThreadSummary[] }>('list_threads', { canvasId: 'design-review' });
    expect(threads.map((t) => t.threadId).slice(0, 3)).toEqual(['thread-login01', 'thread-space01', 'thread-button01']);
    expect(threads[0]).toEqual({
      canvasId: 'design-review',
      threadId: 'thread-login01',
      status: 'open',
      author: 'user',
      body: 'Make the Log in button secondary.',
      createdAt: '2026-11-25T15:10:00.000Z',
      lastAuthor: 'agent',
      lastMessageAt: '2026-11-25T15:20:00.000Z',
      waitingOn: 'user',
      url: CANVAS_URL,
      location: {
        type: 'element',
        itemId: 'item-header01',
        onCanvas: true,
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
    expect(threads[1]!.location).toEqual({ type: 'canvas' });
    expect(threads[2]!.location).toEqual({
      type: 'story',
      itemId: 'item-button01',
      onCanvas: true,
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
      canvasId: 'design-review',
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

  it('lists threads across all canvases, oldest first', async () => {
    await store.create({ name: 'Other' });
    await store.addThread({
      canvasId: 'other',
      thread: { author: 'user', body: 'Newest.', anchor: { type: 'canvas' } },
    });
    const result = await callJson('list_threads');
    expect(result.count).toBe(5);
    expect(result.threads.at(-1)).toMatchObject({
      canvasId: 'other',
      url: expect.stringContaining('colab-canvas-other--canvas'),
    });
  });
});

describe('start_thread', () => {
  it('asks the user about a whole story, written to the file and broadcast', async () => {
    const events: CanvasChangeEvent[] = [];
    store.subscribe((event) => events.push(event));
    const result = await callJson<ThreadSummary & { url: string }>('start_thread', {
      canvasId: 'design-review',
      body: 'Should the logged-in page show the avatar on mobile?',
      anchor: { type: 'story', itemId: 'item-page01' },
    });
    expect(result).toMatchObject({
      author: 'agent',
      status: 'open',
      lastAuthor: 'agent',
      waitingOn: 'user',
      url: CANVAS_URL,
      location: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in', onCanvas: true },
    });
    const stored = (await readCanvas('design-review')).threads.at(-1);
    expect(stored).toMatchObject({
      id: result.threadId,
      author: 'agent',
      anchor: { type: 'story', itemId: 'item-page01', storyId: 'example-page--logged-in' },
    });
    expect(events).toEqual([expect.objectContaining({ type: 'changed', id: 'design-review', source: 'store' })]);
  });

  it('asks about an element from a selector, filling in the story details from the index', async () => {
    const result = await callJson('start_thread', {
      canvasId: 'design-review',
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
    expect((await readCanvas('design-review')).threads.at(-1)?.anchor).toEqual({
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

  it("says whether the canvas page found a selector's element: unchecked, then what the page reported", async () => {
    const started = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'Which of these buttons is the main action?',
      anchor: { type: 'element', itemId: 'item-header01', target: { selector: 'button' } },
    });
    expect(started.location.match).toEqual({ state: 'unchecked' });
    const listed = async () =>
      (await callJson<{ threads: ThreadSummary[] }>('list_threads', { canvasId: 'design-review' })).threads.find(
        (thread) => thread.threadId === started.threadId,
      )!.location;
    await store.reportThreadMatch({
      canvasId: 'design-review',
      threadId: started.threadId,
      match: { state: 'ambiguous', matches: 2 },
    });
    expect(await listed()).toMatchObject({ selector: 'button', match: { state: 'ambiguous', matches: 2 } });
    const canvas = await callJson<{ threads: ThreadSummary[] }>('get_canvas', { canvasId: 'design-review' });
    expect(canvas.threads.find((thread) => thread.threadId === started.threadId)!.location).toMatchObject({
      match: { state: 'ambiguous', matches: 2 },
    });
    await store.reportThreadMatch({
      canvasId: 'design-review',
      threadId: started.threadId,
      match: { state: 'missing' },
    });
    expect(await listed()).toMatchObject({ match: { state: 'missing' } });
    // Story and canvas threads have no element to match.
    const whole = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'Anything missing?',
      anchor: { type: 'canvas' },
    });
    expect(whole.location).toEqual({ type: 'canvas' });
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
    const [existing] = (await callJson('list_threads', { canvasId: 'design-review' })).threads;
    const { location } = existing;
    const result = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'This button also needs an aria-label.',
      anchor: {
        type: 'element',
        itemId: location.itemId,
        target: { ...location, importPath: location.storyFile },
      },
    });
    expect(result.location.selector).toBe(location.selector);
    const onDisk = await readCanvas('design-review');
    expect(onDisk.threads.at(-1)?.anchor).toEqual(onDisk.threads[0]!.anchor);
  });

  it('anchors to a story offset, the canvas as a whole, or the same place as another thread', async () => {
    const offset = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'Cramped here.',
      anchor: { type: 'story', itemId: 'item-header01', x: 10, y: 4 },
    });
    expect(offset.location.offset).toEqual({ x: 10, y: 4 });
    const whole = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'Is a disabled state missing from this collection?',
      anchor: { type: 'canvas' },
    });
    expect(whole.location).toEqual({ type: 'canvas' });
    const same = await callJson('start_thread', {
      canvasId: 'design-review',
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
    const { isError, text } = await call('start_thread', { canvasId: 'design-review', body: 'x', anchor });
    expect(isError).toBe(true);
    expect(text).toMatch(/^INVALID_INPUT: /);
    expect(text).toMatch(message);
    expect(await fileText()).toBe(before);
  });

  it('needs title and story file for an element whose story the index does not know', async () => {
    const bare = await connect({ stories: undefined });
    const anchor = { type: 'element', itemId: 'item-page01', target: { selector: 'h1' } };
    const missing = await callOn(bare, 'start_thread', { canvasId: 'design-review', body: 'x', anchor });
    expect(missing.text).toMatch(/give anchor.target.title and anchor.target.importPath/);
    const given = await callOn(bare, 'start_thread', {
      canvasId: 'design-review',
      body: 'x',
      anchor: { ...anchor, target: { selector: 'h1', title: 'Example/Page', importPath: './Page.stories.ts' } },
    });
    expect(given.isError).toBe(false);
  });

  it('refuses a position anchor (the canvas view is gone), naming the anchor types there are', async () => {
    const before = await fileText();
    const { isError, text } = await call('start_thread', {
      canvasId: 'design-review',
      body: 'Empty space here.',
      anchor: { type: 'position', x: 1000, y: 1000 },
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/['"]element['"].*['"]story['"].*['"]canvas['"].*['"]sameAs['"]/);
    expect(await fileText()).toBe(before);
  });

  it('validates input and always writes as the agent', async () => {
    const empty = await call('start_thread', {
      canvasId: 'design-review',
      body: '   ',
      anchor: { type: 'canvas' },
    });
    expect(empty.isError).toBe(true);
    expect(
      (await call('start_thread', { canvasId: 'design-review', body: 'x', anchor: { type: 'circle' } })).isError,
    ).toBe(true);
    const author = await call('start_thread', {
      canvasId: 'design-review',
      body: 'x',
      author: 'user',
      anchor: { type: 'canvas' },
    });
    // Extra keys are ignored; the agent can never write as the user.
    expect(JSON.parse(author.text).author).toBe('agent');
  });
});

describe('reply, resolve and reopen', () => {
  it('replies as the agent', async () => {
    const result = await callJson('reply_to_thread', {
      canvasId: 'design-review',
      threadId: 'thread-button01',
      body: 'Added a Disabled story.',
    });
    expect(result.replies).toEqual([expect.objectContaining({ author: 'agent', body: 'Added a Disabled story.' })]);
    expect(result).toMatchObject({ lastAuthor: 'agent', waitingOn: 'user', url: CANVAS_URL });
    const stored = (await readCanvas('design-review')).threads.find((t) => t.id === 'thread-button01');
    expect(stored?.replies).toEqual([expect.objectContaining({ author: 'agent', body: 'Added a Disabled story.' })]);
  });

  it('resolves and reopens', async () => {
    const resolved = await callJson('resolve_thread', { canvasId: 'design-review', threadId: 'thread-login01' });
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedAt).toMatch(/Z$/);
    expect(resolved).not.toHaveProperty('waitingOn');
    expect((await readCanvas('design-review')).threads[0]).toMatchObject({ status: 'resolved' });

    const reopened = await callJson('reopen_thread', { canvasId: 'design-review', threadId: 'thread-login01' });
    expect(reopened.status).toBe('open');
    expect(reopened).not.toHaveProperty('resolvedAt');
    const stored = (await readCanvas('design-review')).threads[0];
    expect(stored?.status).toBe('open');
    expect(stored?.resolvedAt).toBeUndefined();
  });

  it('refuses a message over 10,000 characters with an error that says the limit, writing nothing', async () => {
    const before = await fileText();
    const tooLong = 'a'.repeat(10_001);
    const attempts = [
      call('start_thread', { canvasId: 'design-review', body: tooLong, anchor: { type: 'canvas' } }),
      call('reply_to_thread', { canvasId: 'design-review', threadId: 'thread-button01', body: tooLong }),
    ];
    for (const { isError, text } of await Promise.all(attempts)) {
      expect(isError).toBe(true);
      expect(text).toContain('must be at most 10,000 characters; this one has 10,001');
    }
    expect(await fileText()).toBe(before);
    const longest = await callJson('reply_to_thread', {
      canvasId: 'design-review',
      threadId: 'thread-button01',
      body: 'a'.repeat(10_000),
    });
    expect(longest.replies.at(-1).body).toHaveLength(10_000);
  });

  it('reports an unknown thread', async () => {
    for (const name of ['reply_to_thread', 'resolve_thread', 'reopen_thread']) {
      const { isError, text } = await call(name, { canvasId: 'design-review', threadId: 'thread-nope', body: 'x' });
      expect(isError).toBe(true);
      expect(text).toMatch(/^NOT_FOUND: /);
    }
  });
});

describe('version 1 files', () => {
  beforeEach(async () => {
    await copyFile(FIXTURE_V1, join(dir, 'design-review.json'));
  });

  it('reads frames as stories in Grid and comments as threads, without rewriting the file', async () => {
    const before = await fileText();
    const result = await callJson('get_canvas', { canvasId: 'design-review' });
    expect(result.view).toBe('grid');
    expect(result.stories.map((s: { itemId: string }) => s.itemId)).toEqual(['frame-header01', 'frame-button01']);
    expect(result.stories[0]).not.toHaveProperty('placement');
    expect(result.threads.map((t: ThreadSummary) => t.threadId)).toEqual([
      'comment-login01',
      'comment-space01',
      'comment-button01',
    ]);
    expect(result.threads[2].location).toMatchObject({ type: 'story', itemId: 'frame-button01', onCanvas: true });
    const { threads } = await callJson('list_threads', { waitingOn: 'user' });
    expect(threads.map((t: ThreadSummary) => t.threadId)).toEqual(['comment-login01', 'comment-button01']);
    expect(await fileText()).toBe(before);
  });

  it('writes version 2 on the first change, keeping frame ids as item ids', async () => {
    await callJson('add_stories', {
      canvasId: 'design-review',
      stories: [{ storyId: 'example-page--logged-in', note: 'New in 0.2.' }],
    });
    const raw = JSON.parse(await fileText());
    expect(raw.schemaVersion).toBe(2);
    expect(raw.items.map((item: { id: string }) => item.id).slice(0, 2)).toEqual(['frame-header01', 'frame-button01']);
    expect(raw.items[2]).toMatchObject({ storyId: 'example-page--logged-in', note: 'New in 0.2.' });

    const reply = await callJson('start_thread', {
      canvasId: 'design-review',
      body: 'Is the header spacing final?',
      anchor: { type: 'story', itemId: 'frame-header01' },
    });
    expect(reply.location).toMatchObject({ type: 'story', itemId: 'frame-header01' });
    expect((await readCanvas('design-review')).threads.at(-1)?.anchor).toEqual({
      type: 'story',
      itemId: 'frame-header01',
      storyId: 'example-header--logged-out',
    });
  });

  it('replies in and resolves a 0.1.0 comment', async () => {
    await callJson('reply_to_thread', { canvasId: 'design-review', threadId: 'comment-button01', body: 'Done.' });
    const resolved = await callJson('resolve_thread', { canvasId: 'design-review', threadId: 'comment-button01' });
    expect(resolved).toMatchObject({ status: 'resolved', lastAuthor: 'agent' });
    expect(JSON.parse(await fileText()).schemaVersion).toBe(2);
  });
});
