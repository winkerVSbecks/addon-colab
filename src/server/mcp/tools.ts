/**
 * The MCP server a coding agent talks to. With it the agent builds and edits canvases (collections
 * of stories the user asked for, each with an optional note), starts discussions with the user and
 * works through the user's threads: reply, resolve, reopen. Every tool goes through the shared
 * canvas store, so writes take the store's per-canvas locks and reach the open canvas through its
 * change events. Threads and replies the agent writes are always authored `agent`.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import {
  type Anchor,
  CANVAS_ID_PATTERN,
  type CanvasFile,
  MAX_MESSAGE_LENGTH,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_WIDTH,
  type ViewportChoice,
  authorSchema,
  canvasDescriptionSchema,
  canvasNameSchema,
  canvasViewSchema,
  elementTargetSchema,
  itemNoteSchema,
  messageBodySchema,
  threadStatusSchema,
} from '../../canvas-file';
import { canvasStoryId } from '../../canvas-entry';
import { parseViewportInput, viewportSize } from '../../viewports';
import { CanvasStoreError, type CanvasStore } from '../canvas-store';
import {
  type FormatContext,
  type StoryInfo,
  type StoryLookup,
  lastMessage,
  summarizeCanvas,
  summarizeOverview,
  summarizeThread,
} from './format';

const MCP_SERVER_NAME = 'storybook-addon-colab';

/** The stories in Storybook's index (not docs entries or canvases), by story id. */
export type StoryIndex = Readonly<Record<string, StoryInfo>>;

/** Reads the current story index. Called at most once per tool call. */
export type StoryIndexSource = () => Promise<StoryIndex>;

export interface ColabMcpServerOptions {
  store: CanvasStore;
  /**
   * The story index. Adds title and story file to results, and is how new stories are checked.
   * Without it (or when it fails) those fields are left out and tools that add stories refuse.
   */
  stories?: StoryIndexSource;
  /** Origin of the Storybook the agent reached, e.g. `http://localhost:6006`, for canvas links. */
  baseUrl?: string;
  /**
   * Resolves once Storybook's index lists the canvas (or a short timeout passes), so the link
   * `create_canvas` returns opens the new canvas straight away. Without it, `create_canvas` returns
   * as soon as the file is written.
   */
  waitForCanvas?: (canvasId: string) => Promise<unknown>;
  version?: string;
}

const INSTRUCTIONS = `This server builds and edits the story canvases of a running Storybook (storybook-addon-colab) and carries the discussion threads on them.
A canvas is a named, ordered collection of stories, each with an optional note, shown as a grid, as full-size rows or as full-size columns side by side (its "view"). People and agents discuss the stories in threads pinned to a DOM element, a whole story or the canvas as a whole.

Build a canvas when the user asks to see stories together ("put every Button state on a canvas", "show me the checkout flow"):
1. find_stories to get story ids (search by component, story name or file); every id you add must be in Storybook's index.
2. create_canvas with a name, an optional description, the stories in the order to show them, and a short note on any story that needs one (what to look at). Or add_stories to an existing canvas.
3. Give the user the "url" from the result: that link opens the canvas in Storybook.
Edit with add_stories, remove_story, set_story_note, reorder_stories and update_canvas (name, description, view, viewport).

Viewports: stories render at their own Storybook viewport when they set one. update_canvas { viewport } sets one for every other story (a viewport name from the project's Storybook viewport list, or a width in pixels; null = each view's default), and set_story_viewport sets one for a single story, ahead of its own. Use them when the user wants stories at a device size or a breakpoint.

Ask the user something about a story or an element: start_thread anchored to the story ({ type: "story", itemId }) or an element ({ type: "element", itemId, target: { selector, ... } }). The user answers in the thread on the canvas. An element thread is pinned only to the one element its selector matches: check location.match with list_threads once the canvas is open (matched, ambiguous with the number of matches, missing, or unchecked), and if it is not "matched", start a new thread with a more specific selector.

Work through feedback: list_threads with waitingOn "agent" (open threads whose last message is from the user) → find the code from each thread's location (storyFile, storyId, selector, html, text, role/name, context) → fix it → reply_to_thread to say what changed → resolve_thread when done. waitingOn "user" lists the threads where you are waiting for an answer.

Item ids (itemId) identify a story on one canvas; the same story can be on several canvases. What you write is marked as written by the agent and appears on an open canvas immediately.`;

const canvasId = z
  .string()
  .regex(CANVAS_ID_PATTERN, 'must be a canvas id (lowercase slug) as returned by list_canvases')
  .describe('Canvas id from list_canvases or create_canvas, e.g. "design-review".');
const shortId = z.string().min(1).max(100);
const itemIdInput = shortId.describe('Item id of a story on this canvas (stories[].itemId from get_canvas).');
const threadIdInput = shortId.describe('Thread id from list_threads or get_canvas.');
const body = messageBodySchema;
const viewportInput = z
  .union([z.string().min(1).max(100), z.number()])
  .describe(
    `A viewport from the project's Storybook viewport list, by key or name (e.g. "mobile1" or "Small mobile"), or a custom width in pixels (${MIN_VIEWPORT_WIDTH}–${MAX_VIEWPORT_WIDTH}). Unknown names are rejected with the valid ones.`,
  );
const MAX_STORIES_PER_CALL = 200;

const storyInput = z.union([
  z.string().min(1).max(500).describe('A story id.'),
  z.object({
    storyId: z.string().min(1).max(500).describe('Story id, e.g. "example-button--primary" (from find_stories).'),
    note: itemNoteSchema
      .optional()
      .describe('Short note shown with the story, e.g. what to look at. Max 500 characters.'),
    viewport: viewportInput
      .optional()
      .describe(
        "This story's viewport, ahead of its own: a viewport key or name, or a width in pixels. The valid names are listed in set_story_viewport's viewport input.",
      ),
  }),
]);
const storiesInput = z
  .array(storyInput)
  .max(MAX_STORIES_PER_CALL)
  .describe('Stories in the order to show them: story ids, or { storyId, note } to add a note.');
type StoryInput = z.infer<typeof storyInput>;

const elementAnchorInput = z
  .object({
    type: z.literal('element'),
    itemId: itemIdInput,
    target: elementTargetSchema
      .extend({
        storyId: z.string().min(1).optional(),
        title: z.string().min(1).optional(),
        importPath: z.string().min(1).optional(),
        html: z.string().max(2000).optional(),
        text: z.string().max(2000).optional(),
      })
      .omit({ lookAlikes: true })
      .describe(
        'The element: a CSS selector relative to the story root that matches exactly it, plus what you know of its html, text, role and accessible name. A selector alone is enough when it matches exactly one element: the canvas pins the thread there and fills in the rest. With several matches (or none) the thread is pinned to no element and shows on its story. The canvas page cannot be checked from here: once the canvas is open, check the thread\'s location.match with list_threads or get_canvas, and if it is "ambiguous" (location.match.matches elements) or "missing", start a new thread with a selector that matches only the element you mean (add a class, attribute, :nth-child or a parent). Copy the whole location of an existing element thread to pin to the same element. storyId, title and importPath default to the item\'s story.',
      ),
  })
  .describe('Pin to one DOM element inside a story.');
const storyAnchorInput = z
  .object({
    type: z.literal('story'),
    itemId: itemIdInput,
    x: z.number().nonnegative().optional().describe("Offset from the story's left edge; give with y."),
    y: z.number().nonnegative().optional().describe("Offset from the story's top edge; give with x."),
  })
  .describe('Pin to a whole story (a question or remark about the story, not one element).');
const canvasAnchorInput = z
  .object({ type: z.literal('collection') })
  .describe('About the canvas as a whole, not one story (e.g. what the collection is missing).');
const sameAsAnchorInput = z
  .object({ type: z.literal('sameAs'), threadId: threadIdInput.describe('An existing thread on this canvas.') })
  .describe('Pin to the same place as an existing thread (same element, story or the canvas as a whole).');

const anchorInput = z.discriminatedUnion('type', [
  elementAnchorInput,
  storyAnchorInput,
  canvasAnchorInput,
  sameAsAnchorInput,
]);
type AnchorInput = z.infer<typeof anchorInput>;

class ToolInputError extends Error {}

/** The story index for one tool call. `available` is false when there is none or it could not be read. */
interface IndexSnapshot {
  lookup: StoryLookup;
  entries: StoryIndex;
  available: boolean;
}

/** Creates an MCP server with every canvas tool registered. One server per HTTP request (stateless). */
export function createColabMcpServer({
  store,
  stories,
  baseUrl,
  waitForCanvas,
  version = '0.0.0',
}: ColabMcpServerOptions): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version }, { instructions: INSTRUCTIONS });

  const readIndex = async (): Promise<IndexSnapshot> => {
    let entries: StoryIndex | undefined;
    try {
      entries = stories ? await stories() : undefined;
    } catch (error) {
      console.error('[addon-colab] MCP: could not read the story index', error);
    }
    const known = entries ?? {};
    return { lookup: (id) => (Object.hasOwn(known, id) ? known[id] : undefined), entries: known, available: !!entries };
  };
  const canvasUrl = (id: string) => `${(baseUrl ?? '').replace(/\/+$/, '')}/?path=/story/${canvasStoryId(id)}`;
  const matchOf = (canvasId: string, threadId: string) => store.threadMatch(canvasId, threadId);
  const contextFor = (index: IndexSnapshot): FormatContext => ({
    lookup: index.lookup,
    indexAvailable: index.available,
    canvasUrl,
    matchOf,
  });
  const overview = async (canvas: CanvasFile, index?: IndexSnapshot) =>
    summarizeOverview(canvas, contextFor(index ?? (await readIndex())));
  /** The agent's viewport input as a stored choice, checked against the project's viewport list. */
  const toViewport = (input: string | number): ViewportChoice => {
    const { options, known } = store.viewportOptions();
    try {
      return parseViewportInput(input, options, { min: MIN_VIEWPORT_WIDTH, max: MAX_VIEWPORT_WIDTH });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolInputError(
        known
          ? message
          : `${message}. (Checked against Storybook's default viewports: no canvas page has reported this project's own list since Storybook started. If the project configures its own viewports, open any canvas in Storybook and try again.)`,
      );
    }
  };
  /**
   * The viewports a tool input accepts, as of when the agent lists the tools (one server per
   * request): the list a canvas page last reported, else Storybook's defaults, which it says.
   */
  const viewportChoices = () => {
    const { options, known } = store.viewportOptions();
    const list = options.map((option) => `"${option.key}" (${option.name}, ${viewportSize(option)})`).join(', ');
    return `Viewports: ${list}, or a width in pixels (${MIN_VIEWPORT_WIDTH}–${MAX_VIEWPORT_WIDTH}). ${
      known
        ? "This is the project's Storybook viewport list; viewports without a pixel width (such as 100%) are left out."
        : "This is Storybook's default list: no canvas page has reported this project's own list since Storybook started (open any canvas to report it)."
    }`;
  };
  const threadResult = async (thread: CanvasFile['threads'][number], canvas: CanvasFile) => ({
    ...summarizeThread(thread, canvas, (await readIndex()).lookup, matchOf),
    url: canvasUrl(canvas.id),
  });

  // ---------------------------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'list_canvases',
    {
      title: 'List canvases',
      description:
        'Lists every canvas in this Storybook: id, name, view, link (url), story count and open/total thread counts. Files in the canvas directory that are not valid canvases are listed under "invalid" with the reasons.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      run(async () => {
        const listing = await store.list();
        return {
          canvases: listing.canvases.map(
            ({ id, name, view, createdAt, updatedAt, itemCount, threadCount, openThreadCount }) => ({
              canvasId: id,
              name,
              view,
              url: canvasUrl(id),
              createdAt,
              updatedAt,
              storyCount: itemCount,
              threadCount,
              openThreadCount,
            }),
          ),
          ...(listing.invalid.length ? { invalid: listing.invalid } : {}),
        };
      }),
  );

  server.registerTool(
    'get_canvas',
    {
      title: 'Get a canvas',
      description:
        "Returns one canvas: name, description, view, viewport, link (url), its stories in order (item id, story id, title, story file, note, viewport), and every thread with its location, replies and who spoke last. An element thread's location.match says whether the canvas page found its element (matched, ambiguous with the number of matches, missing, or unchecked), as for list_threads.",
      inputSchema: { canvasId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ canvasId: id }) =>
      run(async () => {
        const canvas = await store.get({ id });
        return summarizeCanvas(canvas, contextFor(await readIndex()));
      }),
  );

  server.registerTool(
    'find_stories',
    {
      title: 'Find stories',
      description:
        "Searches Storybook's story index for stories to put on a canvas. Every word of the query must appear in the story id, component title, story name or story file (case-insensitive). Returns story ids with title, story name and story file, in index order.",
      inputSchema: {
        query: z
          .string()
          .max(200)
          .describe('Words to match, e.g. "button", "header logged", "src/checkout". Empty lists every story.'),
        limit: z.number().int().min(1).max(500).optional().describe('Most results to return. Default 50.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ query, limit = 50 }) =>
      run(async () => {
        const index = await readIndex();
        if (!index.available) throw indexUnavailable();
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const matches = Object.entries(index.entries).filter(([id, story]) => {
          const haystack = `${id} ${story.title} ${story.name} ${story.importPath}`.toLowerCase();
          return words.every((word) => haystack.includes(word));
        });
        return {
          count: matches.length,
          ...(matches.length > limit ? { truncated: true } : {}),
          stories: matches.slice(0, limit).map(([storyId, story]) => ({
            storyId,
            title: story.title,
            storyName: story.name,
            storyFile: story.importPath,
          })),
        };
      }),
  );

  // ---------------------------------------------------------------------------------------------
  // Building collections
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'create_canvas',
    {
      title: 'Create a canvas',
      description:
        'Creates a canvas from the stories the user asked for, in order, each with an optional note. Every story id must be in Storybook\'s index (find_stories); unknown ids are named and nothing is created. The id is made from the name (with "-2", "-3"… if taken) unless given. Returns the canvas with its link (url): give it to the user.',
      inputSchema: {
        name: canvasNameSchema.describe('Display name, e.g. "Checkout flow".'),
        description: canvasDescriptionSchema
          .optional()
          .describe('What the canvas is for, shown at the top of the page. Max 2000 characters.'),
        view: canvasViewSchema
          .optional()
          .describe(
            '"grid" (default: a grid of stories), "rows" (one full-width story per row) or "columns" (full-size stories side by side in one row that scrolls sideways, for comparing).',
          ),
        id: canvasId.optional().describe('Canvas id (lowercase slug). Omit to derive it from the name.'),
        viewport: viewportInput
          .optional()
          .describe(
            `The viewport for every story that does not set its own. Omit for each view's default. ${viewportChoices()}`,
          ),
        stories: storiesInput.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ name, description, view, id, viewport, stories: input = [] }) =>
      run(async () => {
        const index = await readIndex();
        const items = checkStories(input, index, toViewport);
        const canvasViewport = viewport === undefined ? undefined : toViewport(viewport);
        let canvas = await store.create({ name, description, view, id, viewport: canvasViewport });
        if (items.length) canvas = (await store.addItems({ canvasId: canvas.id, items })).canvas;
        await waitForCanvas?.(canvas.id);
        return overview(canvas, index);
      }),
  );

  server.registerTool(
    'add_stories',
    {
      title: 'Add stories to a canvas',
      description:
        "Adds stories to a canvas, at the end or at index (0 = first), in the given order, each with an optional note. Every story id must be in Storybook's index; unknown ids are named and nothing is added. A story can be on a canvas more than once; stories already there are listed under alreadyOnCanvas. Returns the canvas with the new item ids under addedItemIds.",
      inputSchema: {
        canvasId,
        stories: storiesInput.min(1),
        index: z.number().int().min(0).optional().describe('Position to insert at. Omit to add at the end.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ canvasId: id, stories: input, index: at }) =>
      run(async () => {
        const index = await readIndex();
        const items = checkStories(input, index, toViewport);
        const existing = new Set((await store.get({ id })).items.map((item) => item.storyId));
        const { canvas, items: added } = await store.addItems({ canvasId: id, items, index: at });
        const already = [...new Set(items.map((item) => item.storyId).filter((storyId) => existing.has(storyId)))];
        return {
          ...(await overview(canvas, index)),
          addedItemIds: added.map((item) => item.id),
          ...(already.length ? { alreadyOnCanvas: already } : {}),
        };
      }),
  );

  server.registerTool(
    'remove_story',
    {
      title: 'Remove a story from a canvas',
      description:
        'Removes one story (by item id) from a canvas. Threads about it are kept; their locations still name the story and say it is no longer on the canvas. Returns the canvas.',
      inputSchema: { canvasId, itemId: itemIdInput },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ canvasId: id, itemId }) =>
      run(async () => {
        const { canvas, item } = await store.removeItem({ canvasId: id, itemId });
        const threads = canvas.threads.filter((t) => t.anchor.type !== 'collection' && t.anchor.itemId === itemId);
        return {
          ...(await overview(canvas)),
          removed: { itemId: item.id, storyId: item.storyId },
          ...(threads.length ? { threadsAboutRemovedStory: threads.map((t) => t.id) } : {}),
        };
      }),
  );

  server.registerTool(
    'set_story_note',
    {
      title: "Set a story's note",
      description:
        'Sets the note shown with one story on a canvas (what to look at, why it is there), or removes it with null or an empty string. Max 500 characters. Returns the canvas.',
      inputSchema: {
        canvasId,
        itemId: itemIdInput,
        note: z.string().max(500).nullable().describe('The note, or null to remove it.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, itemId, note }) =>
      run(async () => overview((await store.setItemNote({ canvasId: id, itemId, note })).canvas)),
  );

  server.registerTool(
    'set_story_viewport',
    {
      title: "Set a story's viewport",
      description:
        "Sets the viewport one story on a canvas renders at, ahead of the story's own viewport and the canvas's, in every view: a viewport name from the project's Storybook viewport list or a width in pixels. null resets it to its default (its own viewport, else the canvas's, else the view's). Unknown names are rejected with the valid ones. Returns the canvas.",
      inputSchema: {
        canvasId,
        itemId: itemIdInput,
        viewport: viewportInput.nullable().describe(`${viewportChoices()} null resets the story to its default.`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, itemId, viewport }) =>
      run(async () => {
        const choice = viewport === null ? null : toViewport(viewport);
        return overview((await store.setItemViewport({ canvasId: id, itemId, viewport: choice })).canvas);
      }),
  );

  server.registerTool(
    'reorder_stories',
    {
      title: 'Reorder the stories on a canvas',
      description:
        'Puts the stories of a canvas in the order of itemIds. Stories not listed keep their order after the listed ones, so listing a few moves them to the front. Unknown item ids are named and nothing moves. Returns the canvas.',
      inputSchema: {
        canvasId,
        itemIds: z.array(shortId).min(1).max(1000).describe('Item ids in the new order.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, itemIds }) =>
      run(async () => {
        const order = [...new Set(itemIds)];
        const current = await store.get({ id });
        const known = new Set(current.items.map((item) => item.id));
        const unknown = order.filter((itemId) => !known.has(itemId));
        if (unknown.length) {
          throw new ToolInputError(
            `no item ${unknown.map((u) => `"${u}"`).join(', ')} on canvas "${id}"; items: ${describeItems(current)}`,
          );
        }
        // One write (none when the order is already right), so an open page updates once.
        return overview((await store.reorderItems({ canvasId: id, itemIds: order })).canvas);
      }),
  );

  server.registerTool(
    'update_canvas',
    {
      title: 'Rename, describe or change the view or viewport of a canvas',
      description:
        'Changes a canvas\'s name, description (null removes it), view ("grid", "rows" or "columns") or viewport (the viewport every story without its own renders at; null = each view\'s default). Give only what changes. Returns the canvas.',
      inputSchema: {
        canvasId,
        name: canvasNameSchema.optional(),
        description: z.string().max(2000).nullable().optional().describe('New description, or null to remove it.'),
        view: canvasViewSchema.optional(),
        viewport: viewportInput
          .nullable()
          .optional()
          .describe(
            `The viewport for every story that sets none of its own, or null for each view's default. ${viewportChoices()}`,
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, name, description, view, viewport }) =>
      run(async () => {
        if (name === undefined && description === undefined && view === undefined && viewport === undefined) {
          throw new ToolInputError('give at least one of name, description, view or viewport');
        }
        // Checked before anything is written, so a bad viewport changes nothing.
        const choice = viewport === undefined || viewport === null ? viewport : toViewport(viewport);
        let canvas = await store.get({ id });
        if (name !== undefined) canvas = await store.rename({ id, name });
        if (description !== undefined) canvas = await store.setDescription({ id, description });
        if (view !== undefined) canvas = await store.setView({ id, view });
        if (choice !== undefined) canvas = await store.setViewport({ id, viewport: choice });
        return overview(canvas);
      }),
  );

  // ---------------------------------------------------------------------------------------------
  // Threads
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'list_threads',
    {
      title: 'List threads',
      description:
        'Lists discussion threads, oldest first, on one canvas or on all canvases. Each thread says who started it, who spoke last (lastAuthor) and, when open, who is expected to answer (waitingOn: the other side). Its location says what it is about: for an element, the story id, story file (storyFile), CSS selector relative to the story root, HTML snippet, text, role/name and, for an element in a repeated row or list, context (the text of its row), which is enough to find the code, plus match: whether the canvas page found its element (matched; ambiguous with matches = how many elements the selector matches, so the pin is on none of them; missing = no element matches, its role differs or it is gone; unchecked = no canvas page has shown the pin since Storybook started); for a story, the story id and story file; type "canvas" for a thread about the canvas as a whole. Replies are included.',
      inputSchema: {
        canvasId: canvasId.optional().describe('Only this canvas. Omit for all canvases.'),
        status: threadStatusSchema.optional().describe('"open" or "resolved". Omit for both.'),
        author: authorSchema
          .optional()
          .describe('Who started the thread: "user" (a person) or "agent". Omit for both.'),
        waitingOn: authorSchema
          .optional()
          .describe(
            'Only open threads waiting on this side: "agent" = the user spoke last (your turn), "user" = you spoke last.',
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ canvasId: id, status, author, waitingOn }) =>
      run(async () => {
        const ids = id ? [id] : (await store.list()).canvases.map((canvas) => canvas.id);
        const { lookup } = await readIndex();
        const threads = [];
        for (const canvasIdToRead of ids) {
          let canvas: CanvasFile;
          try {
            canvas = await store.get({ id: canvasIdToRead });
          } catch (error) {
            // A canvas deleted between list and get is skipped when listing all canvases.
            if (!id && error instanceof CanvasStoreError && error.code === 'NOT_FOUND') continue;
            throw error;
          }
          for (const thread of canvas.threads) {
            if (status && thread.status !== status) continue;
            if (author && thread.author !== author) continue;
            if (waitingOn && (thread.status !== 'open' || lastMessage(thread).author === waitingOn)) continue;
            threads.push({
              ...summarizeThread(thread, canvas, lookup, matchOf),
              url: canvasUrl(canvas.id),
            });
          }
        }
        threads.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return { count: threads.length, threads };
      }),
  );

  server.registerTool(
    'start_thread',
    {
      title: 'Start a thread',
      description:
        'Starts an open thread, written by the agent, on a canvas: a question for the user or a remark. It appears on the open canvas immediately and waits on the user. Anchor it to a whole story ({ type: "story", itemId, optional x/y offset }), an element inside a story ({ type: "element", itemId, target: { selector, html, text, role, name } }), the canvas as a whole ({ type: "canvas" }) or the same place as an existing thread ({ type: "sameAs", threadId }). Returns the thread and the canvas link (url). An element thread pins only to the one element its selector matches, never to one of several: its location.match is "unchecked" until a canvas page shows the story, then "matched", "ambiguous" (with matches) or "missing"; check it with list_threads and re-anchor with a more specific selector if it is not "matched".',
      inputSchema: {
        canvasId,
        body: body.describe(
          `The message, e.g. a question for the user. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`,
        ),
        anchor: anchorInput,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ canvasId: id, body: text, anchor }) =>
      run(async () => {
        const canvas = await store.get({ id });
        const { thread, canvas: updated } = await store.addThread({
          canvasId: id,
          thread: { author: 'agent', body: text, anchor: resolveAnchor(anchor, canvas, (await readIndex()).lookup) },
        });
        return threadResult(thread, updated);
      }),
  );

  server.registerTool(
    'reply_to_thread',
    {
      title: 'Reply in a thread',
      description:
        'Adds a reply, written by the agent, to a thread (for example to answer the user or say what was changed). Does not change its status; use resolve_thread for that. Returns the thread with all replies.',
      inputSchema: {
        canvasId,
        threadId: threadIdInput,
        body: body.describe(`The reply text. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ canvasId: id, threadId, body: text }) =>
      run(async () => {
        const { thread, canvas } = await store.addReply({
          canvasId: id,
          threadId,
          reply: { author: 'agent', body: text },
        });
        return threadResult(thread, canvas);
      }),
  );

  server.registerTool(
    'resolve_thread',
    {
      title: 'Resolve a thread',
      description:
        'Marks a thread resolved (for example after fixing what it asked for). Resolving an already resolved thread changes nothing and keeps its original resolvedAt time. Returns the thread.',
      inputSchema: { canvasId, threadId: threadIdInput },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, threadId }) =>
      run(async () => {
        const { thread, canvas } = await store.resolveThread({ canvasId: id, threadId });
        return threadResult(thread, canvas);
      }),
  );

  server.registerTool(
    'reopen_thread',
    {
      title: 'Reopen a thread',
      description: 'Marks a resolved thread open again. Returns the thread.',
      inputSchema: { canvasId, threadId: threadIdInput },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId: id, threadId }) =>
      run(async () => {
        const { thread, canvas } = await store.reopenThread({ canvasId: id, threadId });
        return threadResult(thread, canvas);
      }),
  );

  // Nothing here changes the tool list at runtime, and the HTTP endpoint answers GET with 405, so
  // tell clients not to wait for list-changed notifications.
  server.server.registerCapabilities({ tools: { listChanged: false } });

  return server;
}

function indexUnavailable(): ToolInputError {
  return new ToolInputError(
    "Storybook's story index could not be read, so story ids cannot be checked; make sure Storybook has finished indexing and try again",
  );
}

/**
 * Turns story input into store items, checking every story id against the index. Unknown ids are
 * named, with stories of the same component suggested, and nothing is written.
 */
function checkStories(
  input: readonly StoryInput[],
  index: IndexSnapshot,
  toViewport: (input: string | number) => ViewportChoice,
): { storyId: string; note?: string; viewport?: ViewportChoice }[] {
  const items = input.map((entry) => (typeof entry === 'string' ? { storyId: entry } : entry));
  if (items.length === 0) return [];
  if (!index.available) throw indexUnavailable();
  const unknown = [...new Set(items.map((item) => item.storyId).filter((storyId) => !index.lookup(storyId)))];
  if (unknown.length) {
    const hints = unknown.flatMap((storyId) => {
      const component = storyId.split('--')[0]!;
      const similar = Object.keys(index.entries)
        .filter((id) => id.startsWith(`${component}--`))
        .slice(0, 5);
      return similar.length ? [`stories of "${component}": ${similar.join(', ')}`] : [];
    });
    throw new ToolInputError(
      `not in Storybook's index: ${unknown.map((id) => `"${id}"`).join(', ')}. Nothing was changed. Find story ids with find_stories.${hints.length ? ` Known ${hints.join('; ')}.` : ''}`,
    );
  }
  return items.map(({ storyId, note, viewport }) => ({
    storyId,
    ...(note ? { note } : {}),
    ...(viewport !== undefined ? { viewport: toViewport(viewport) } : {}),
  }));
}

/** Turns the agent's anchor input into a stored anchor, checking it against the canvas. */
function resolveAnchor(input: AnchorInput, canvas: CanvasFile, lookup: StoryLookup): Anchor {
  switch (input.type) {
    case 'element': {
      const item = findItem(canvas, input.itemId);
      const { storyId = item.storyId, title, importPath, html = '', text = '', ...rest } = input.target;
      if (storyId !== item.storyId) {
        throw new ToolInputError(
          `anchor.target.storyId "${storyId}" does not match item "${item.id}", which shows "${item.storyId}"`,
        );
      }
      const story = lookup(storyId);
      const fullTitle = title ?? story?.title;
      const fullPath = importPath ?? story?.importPath;
      if (!fullTitle || !fullPath) {
        throw new ToolInputError(
          `story "${storyId}" is not in Storybook's index; give anchor.target.title and anchor.target.importPath`,
        );
      }
      return {
        type: 'element',
        itemId: item.id,
        target: { storyId, title: fullTitle, importPath: fullPath, html, text, ...rest },
      };
    }
    case 'story': {
      const item = findItem(canvas, input.itemId);
      if ((input.x === undefined) !== (input.y === undefined)) {
        throw new ToolInputError('anchor.x and anchor.y must be given together');
      }
      return {
        type: 'story',
        itemId: item.id,
        storyId: item.storyId,
        ...(input.x !== undefined && input.y !== undefined ? { x: input.x, y: input.y } : {}),
      };
    }
    case 'collection':
      return { type: 'collection' };
    case 'sameAs': {
      const existing = canvas.threads.find((thread) => thread.id === input.threadId);
      if (!existing) {
        throw new ToolInputError(`no thread "${input.threadId}" on canvas "${canvas.id}"`);
      }
      return existing.anchor;
    }
  }
}

function describeItems(canvas: CanvasFile): string {
  return canvas.items.map((item) => `${item.id} (${item.storyId})`).join(', ') || 'none';
}

function findItem(canvas: CanvasFile, itemId: string) {
  const item = canvas.items.find((candidate) => candidate.id === itemId);
  if (!item) {
    throw new ToolInputError(`no item "${itemId}" on canvas "${canvas.id}"; items: ${describeItems(canvas)}`);
  }
  return item;
}

/** Runs a tool body; returns its value as compact JSON, or a readable error the agent can act on. */
async function run(body: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await body();
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
  } catch (error) {
    let text: string;
    if (error instanceof CanvasStoreError) {
      text = `${error.code}: ${error.message}`;
    } else if (error instanceof ToolInputError) {
      text = `INVALID_INPUT: ${error.message}`;
    } else {
      text = `INTERNAL: ${error instanceof Error ? error.message : String(error)}`;
    }
    return { isError: true, content: [{ type: 'text', text }] };
  }
}
