/**
 * The MCP server a coding agent talks to. With it the agent builds and edits collections (ordered lists
 * of stories the user asked for, each with an optional note), starts discussions with the user and
 * works through the user's threads: reply, resolve, reopen. Every tool goes through the shared
 * collection store, so writes take the store's per-collection locks and reach an open collection page
 * through its change events. Threads and replies the agent writes are always authored `agent`.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import {
  type Anchor,
  COLLECTION_ID_PATTERN,
  type CollectionFile,
  MAX_MESSAGE_LENGTH,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_WIDTH,
  type Position,
  type ViewportChoice,
  authorSchema,
  collectionDescriptionSchema,
  collectionNameSchema,
  collectionViewSchema,
  elementTargetSchema,
  type ItemModes,
  itemModesSchema,
  itemNoteSchema,
  messageBodySchema,
  modeNameSchema,
  positionSchema,
  threadStatusSchema,
} from '../../collection-file';
import { collectionStoryId } from '../../collection-entry';
import { parseViewportInput, viewportSize } from '../../viewports';
import { readingOrder } from '../../collection-page/canvas/canvas-geometry';
import { CollectionStoreError, type CollectionStore } from '../collection-store';
import {
  arrangementOf,
  type FormatContext,
  type StoryInfo,
  type StoryLookup,
  lastMessage,
  modesOf,
  summarizeCollection,
  summarizeOverview,
  summarizeThread,
} from './format';

const MCP_SERVER_NAME = 'storybook-addon-colab';
/** The name people read (MCP clients show `title` in place of `name` when they have one). */
const MCP_SERVER_TITLE = 'CoLab';

/** The stories in Storybook's index (not docs entries or collections), by story id. */
export type StoryIndex = Readonly<Record<string, StoryInfo>>;

/** Reads the current story index. Called at most once per tool call. */
export type StoryIndexSource = () => Promise<StoryIndex>;

export interface ColabMcpServerOptions {
  store: CollectionStore;
  /**
   * The story index. Adds title and story file to results, and is how new stories are checked.
   * Without it (or when it fails) those fields are left out and tools that add stories refuse.
   */
  stories?: StoryIndexSource;
  /** Origin of the Storybook the agent reached, e.g. `http://localhost:6006`, for collection links. */
  baseUrl?: string;
  /**
   * Resolves once Storybook's index lists the collection (or a short timeout passes), so the link
   * `create_collection` returns opens the new collection straight away. Without it, `create_collection` returns
   * as soon as the file is written.
   */
  waitForCollection?: (collectionId: string) => Promise<unknown>;
  version?: string;
}

const INSTRUCTIONS = `This server is CoLab (storybook-addon-colab). It builds and edits the story collections of a running Storybook and carries the discussion threads on them.
A collection is a named, ordered list of stories, each with an optional note. The collection page shows every story full size on a canvas the user pans and zooms. Each story sits at its own position, or, without one, is laid out in the collection's arrangement ("grid", "rows" or "columns", in list order; the "view" input and the "arrangement" result, also reported as "view", which is deprecated). People and agents discuss the stories in threads pinned to a DOM element, a whole story or the collection as a whole.

Build a collection when the user asks to see stories together ("put every Button state in a collection", "show me the checkout flow"):
1. find_stories to get story ids (search by component, story name or file); every id you add must be in Storybook's index.
2. create_collection with a name, an optional description, the stories in the order to show them, and a short note on any story that needs one (what to look at). Or add_stories to an existing collection.
3. Give the user the "url" from the result: that link opens the collection in Storybook.
Edit with add_stories, remove_story, set_story_note, reorder_stories and update_collection (name, description, view, viewport).

Layout: update_collection { view: "grid" | "rows" | "columns" } arranges the stories, as the page's Arrange menu does: it puts the list in reading order (placed stories top to bottom, then left to right, then the others in list order), removes every story's position, so all of them are laid out in that arrangement in that order (to choose the order yourself, clear the positions with set_story_positions and use reorder_stories first). set_story_positions places stories on the canvas ({ itemId, position: { x, y } }: the top-left corner of the story's frame, in pixels at 100% zoom; null lets the page place it). Stories without a position are laid out in the arrangement below the placed ones. Each story is full size at its viewport's width (480px wide when no viewport applies) and its own height, so leave room between them.

Viewports: stories render at their own Storybook viewport when they set one. update_collection { viewport } sets one for every other story (a viewport name from the project's Storybook viewport list, or a width in pixels; null = the default, 480px wide), and set_story_viewport sets one for a single story, ahead of its own. update_collection { viewport, applyToAll: true } also clears every story's set_story_viewport choice in the same write, so the viewport reaches every story except those whose story file sets one (this is what the collection toolbar's viewport menu does). Use them when the user wants stories at a device size or a breakpoint.

Modes: a story with Chromatic modes (parameters.chromatic.modes, named sets of globals such as a theme or a viewport) is shown once per mode, each frame labelled with the mode's name, side by side as one unit on the canvas at the story's position (arrangements and positions treat the group as one story). find_stories and get_collection list a story's mode names under "modes" once a collection page has shown the story (the server cannot read story parameters, so open the collection first; absent means not known yet, [] means none). set_story_modes narrows which modes a collection shows for a story (a list of names, false for the story once without modes, null for all); add_stories and create_collection take the same "modes" per story. Collection files only name modes; define them in the story files.

Ask the user something about a story or an element: start_thread anchored to the story ({ type: "story", itemId }) or an element ({ type: "element", itemId, target: { selector, ... } }). The user answers in the thread on the collection page. An element thread is pinned only to the one element its selector matches: check location.match with list_threads once the collection is open (matched, ambiguous with the number of matches, missing, or unchecked), and if it is not "matched", start a new thread with a more specific selector. For a story with modes, give the anchor a "mode" to pin the thread to that mode's frame; a thread's location.mode says which frame a user's thread is on (look at the code in that mode's globals).

Work through feedback: list_threads with waitingOn "agent" (open threads whose last message is from the user) → find the code from each thread's location (storyFile, storyId, selector, html, text, role/name, context) → fix it → reply_to_thread to say what changed → resolve_thread when done. waitingOn "user" lists the threads where you are waiting for an answer.

Item ids (itemId) identify a story in one collection; the same story can be in several collections. What you write is marked as written by the agent and appears on an open collection page immediately.`;

const collectionId = z
  .string()
  .regex(COLLECTION_ID_PATTERN, 'must be a collection id (lowercase slug) as returned by list_collections')
  .describe('Collection id from list_collections or create_collection, e.g. "design-review".');
const shortId = z.string().min(1).max(100);
const itemIdInput = shortId.describe('Item id of a story in this collection (stories[].itemId from get_collection).');
const threadIdInput = shortId.describe('Thread id from list_threads or get_collection.');
const body = messageBodySchema;
const viewportInput = z
  .union([z.string().min(1).max(100), z.number()])
  .describe(
    `A viewport from the project's Storybook viewport list, by key or name (e.g. "mobile1" or "Small mobile"), or a custom width in pixels (${MIN_VIEWPORT_WIDTH}–${MAX_VIEWPORT_WIDTH}). Unknown names are rejected with the valid ones.`,
  );
const MAX_STORIES_PER_CALL = 200;
const positionInput = positionSchema.describe(
  'Where the story sits on the canvas: the top-left corner of its frame, { x, y } in whole pixels at 100% zoom (may be negative). Omit to let the page lay it out in the arrangement, below the placed stories.',
);

const modesInput = itemModesSchema.describe(
  'Which of the story\'s Chromatic modes to show: a list of mode names (from the story\'s "modes" in find_stories or get_collection) for only those, or false for the story once without modes. Omit for every mode the story has.',
);
const modeInput = modeNameSchema.describe(
  'The mode whose frame the thread is on, by name (from the story\'s "modes"). Omit for the story\'s frame without a mode, or for a story without modes.',
);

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
    position: positionInput.optional(),
    modes: modesInput.optional(),
  }),
]);
const storiesInput = z
  .array(storyInput)
  .max(MAX_STORIES_PER_CALL)
  .describe(
    'Stories in the order to show them: story ids, or { storyId, note, viewport, position, modes } to set more.',
  );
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
        'The element: a CSS selector relative to the story root that matches exactly it, plus what you know of its html, text, role and accessible name. A selector alone is enough when it matches exactly one element: the collection page pins the thread there and fills in the rest. With several matches (or none) the thread is pinned to no element and shows on its story. The collection page cannot be checked from here: once the collection is open, check the thread\'s location.match with list_threads or get_collection, and if it is "ambiguous" (location.match.matches elements) or "missing", start a new thread with a selector that matches only the element you mean (add a class, attribute, :nth-child or a parent). Copy the whole location of an existing element thread to pin to the same element. storyId, title and importPath default to the item\'s story.',
      ),
    mode: modeInput.optional(),
  })
  .describe('Pin to one DOM element inside a story (in one of its modes, with mode).');
const storyAnchorInput = z
  .object({
    type: z.literal('story'),
    itemId: itemIdInput,
    x: z.number().nonnegative().optional().describe("Offset from the story's left edge; give with y."),
    y: z.number().nonnegative().optional().describe("Offset from the story's top edge; give with x."),
    mode: modeInput.optional(),
  })
  .describe(
    'Pin to a whole story (a question or remark about the story, not one element), in one of its modes with mode.',
  );
const collectionAnchorInput = z
  .object({ type: z.literal('collection') })
  .describe('About the collection as a whole, not one story (e.g. what the collection is missing).');
const sameAsAnchorInput = z
  .object({ type: z.literal('sameAs'), threadId: threadIdInput.describe('An existing thread in this collection.') })
  .describe('Pin to the same place as an existing thread (same element, story or the collection as a whole).');

const anchorInput = z.discriminatedUnion('type', [
  elementAnchorInput,
  storyAnchorInput,
  collectionAnchorInput,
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

/** Creates an MCP server with every collection tool registered. One server per HTTP request (stateless). */
export function createColabMcpServer({
  store,
  stories,
  baseUrl,
  waitForCollection,
  version = '0.0.0',
}: ColabMcpServerOptions): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, title: MCP_SERVER_TITLE, version },
    { instructions: INSTRUCTIONS },
  );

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
  const collectionUrl = (id: string) => `${(baseUrl ?? '').replace(/\/+$/, '')}/?path=/story/${collectionStoryId(id)}`;
  const matchOf = (collectionId: string, threadId: string) => store.threadMatch(collectionId, threadId);
  const storyModesOf = (storyId: string) => store.storyModes(storyId);
  /** Checks mode names against the story's modes, when a collection page has reported them. */
  const checkModes = (storyId: string, names: readonly string[], field: string) => {
    const known = store.storyModes(storyId);
    if (!known) return;
    const unknown = names.filter((name) => !known.includes(name));
    if (!unknown.length) return;
    throw new ToolInputError(
      `${field}: story "${storyId}" has no mode ${unknown.map((name) => `"${name}"`).join(', ')}; ${
        known.length ? `its modes: ${known.map((name) => `"${name}"`).join(', ')}` : 'it has no modes'
      }`,
    );
  };
  const contextFor = (index: IndexSnapshot): FormatContext => ({
    lookup: index.lookup,
    indexAvailable: index.available,
    collectionUrl,
    matchOf,
    modesOf: storyModesOf,
  });
  const overview = async (collection: CollectionFile, index?: IndexSnapshot) =>
    summarizeOverview(collection, contextFor(index ?? (await readIndex())));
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
          : `${message}. (Checked against Storybook's default viewports: no collection page has reported this project's own list since Storybook started. If the project configures its own viewports, open any collection in Storybook and try again.)`,
      );
    }
  };
  /**
   * The viewports a tool input accepts, as of when the agent lists the tools (one server per
   * request): the list a collection page last reported, else Storybook's defaults, which it says.
   */
  const viewportChoices = () => {
    const { options, known } = store.viewportOptions();
    const list = options.map((option) => `"${option.key}" (${option.name}, ${viewportSize(option)})`).join(', ');
    return `Viewports: ${list}, or a width in pixels (${MIN_VIEWPORT_WIDTH}–${MAX_VIEWPORT_WIDTH}). ${
      known
        ? "This is the project's Storybook viewport list; viewports without a pixel width (such as 100%) are left out."
        : "This is Storybook's default list: no collection page has reported this project's own list since Storybook started (open any collection to report it)."
    }`;
  };
  const threadResult = async (thread: CollectionFile['threads'][number], collection: CollectionFile) => ({
    ...summarizeThread(thread, collection, (await readIndex()).lookup, matchOf),
    url: collectionUrl(collection.id),
  });

  // ---------------------------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'list_collections',
    {
      title: 'List collections',
      description:
        'Lists every collection in this Storybook: id, name, arrangement (also as view, deprecated), link (url), story count and open/total thread counts. Files in the collection directory that are not valid collections are listed under "invalid" with the reasons.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      run(async () => {
        const listing = await store.list();
        return {
          collections: listing.collections.map(
            ({ id, name, view, createdAt, updatedAt, itemCount, threadCount, openThreadCount }) => ({
              collectionId: id,
              name,
              arrangement: arrangementOf(view),
              view: arrangementOf(view),
              url: collectionUrl(id),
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
    'get_collection',
    {
      title: 'Get a collection',
      description:
        "Returns one collection: name, description, arrangement (also as view, deprecated), viewport, link (url), its stories in order (item id, story id, title, story file, note, viewport, position, modes: the story's Chromatic mode names once a collection page has shown it, shownModes: the ones set_story_modes narrowed it to), and every thread with its location, replies and who spoke last. An element thread's location.match says whether the collection page found its element (matched, ambiguous with the number of matches, missing, or unchecked), as for list_threads.",
      inputSchema: { collectionId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ collectionId: id }) =>
      run(async () => {
        const collection = await store.get({ id });
        return summarizeCollection(collection, contextFor(await readIndex()));
      }),
  );

  server.registerTool(
    'find_stories',
    {
      title: 'Find stories',
      description:
        "Searches Storybook's story index for stories to put in a collection. Every word of the query must appear in the story id, component title, story name or story file (case-insensitive). Returns story ids with title, story name and story file, in index order, and modes: the story's Chromatic mode names ([] for none) once a collection page has shown the story (absent until then: the index has no parameters).",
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
            ...modesOf(storyId, storyModesOf),
          })),
        };
      }),
  );

  // ---------------------------------------------------------------------------------------------
  // Building collections
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'create_collection',
    {
      title: 'Create a collection',
      description:
        'Creates a collection from the stories the user asked for, in order, each with an optional note. Every story id must be in Storybook\'s index (find_stories); unknown ids are named and nothing is created. The id is made from the name (with "-2", "-3"… if taken) unless given. Returns the collection with its link (url): give it to the user.',
      inputSchema: {
        name: collectionNameSchema.describe('Display name, e.g. "Checkout flow".'),
        description: collectionDescriptionSchema
          .optional()
          .describe('What the collection is for, shown at the top of the page. Max 2000 characters.'),
        view: collectionViewSchema
          .optional()
          .describe(
            'How stories without a position are laid out on the canvas, in list order: "grid" (default: wrapping rows), "rows" (one story per row, left edges aligned) or "columns" (side by side in one row, tops aligned, for comparing). "canvas" is still accepted and lays out as "grid".',
          ),
        id: collectionId.optional().describe('Collection id (lowercase slug). Omit to derive it from the name.'),
        viewport: viewportInput
          .optional()
          .describe(
            `The viewport for every story that does not set its own. Omit for the default (480px wide). ${viewportChoices()}`,
          ),
        stories: storiesInput.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ name, description, view, id, viewport, stories: input = [] }) =>
      run(async () => {
        const index = await readIndex();
        const items = checkStories(input, index, toViewport, checkModes);
        const collectionViewport = viewport === undefined ? undefined : toViewport(viewport);
        let collection = await store.create({ name, description, view, id, viewport: collectionViewport });
        if (items.length) collection = (await store.addItems({ collectionId: collection.id, items })).collection;
        await waitForCollection?.(collection.id);
        return overview(collection, index);
      }),
  );

  server.registerTool(
    'add_stories',
    {
      title: 'Add stories to a collection',
      description:
        "Adds stories to a collection, at the end or at index (0 = first), in the given order, each with an optional note. Every story id must be in Storybook's index; unknown ids are named and nothing is added. A story can be in a collection more than once; stories already there are listed under alreadyInCollection. Returns the collection with the new item ids under addedItemIds.",
      inputSchema: {
        collectionId,
        stories: storiesInput.min(1),
        index: z.number().int().min(0).optional().describe('Position to insert at. Omit to add at the end.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, stories: input, index: at }) =>
      run(async () => {
        const index = await readIndex();
        const items = checkStories(input, index, toViewport, checkModes);
        const existing = new Set((await store.get({ id })).items.map((item) => item.storyId));
        const { collection: collection, items: added } = await store.addItems({ collectionId: id, items, index: at });
        const already = [...new Set(items.map((item) => item.storyId).filter((storyId) => existing.has(storyId)))];
        return {
          ...(await overview(collection, index)),
          addedItemIds: added.map((item) => item.id),
          ...(already.length ? { alreadyInCollection: already } : {}),
        };
      }),
  );

  server.registerTool(
    'remove_story',
    {
      title: 'Remove a story from a collection',
      description:
        'Removes one story (by item id) from a collection. Threads about it are kept; their locations still name the story and say it is no longer in the collection. Returns the collection.',
      inputSchema: { collectionId, itemId: itemIdInput },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, itemId }) =>
      run(async () => {
        const { collection: collection, item } = await store.removeItem({ collectionId: id, itemId });
        const threads = collection.threads.filter((t) => t.anchor.type !== 'collection' && t.anchor.itemId === itemId);
        return {
          ...(await overview(collection)),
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
        'Sets the note shown with one story in a collection (what to look at, why it is there), or removes it with null or an empty string. Max 500 characters. Returns the collection.',
      inputSchema: {
        collectionId,
        itemId: itemIdInput,
        note: z.string().max(500).nullable().describe('The note, or null to remove it.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, itemId, note }) =>
      run(async () => overview((await store.setItemNote({ collectionId: id, itemId, note })).collection)),
  );

  server.registerTool(
    'set_story_viewport',
    {
      title: "Set a story's viewport",
      description:
        "Sets the viewport one story in a collection renders at, ahead of the story's own viewport and the collection's: a viewport name from the project's Storybook viewport list or a width in pixels. null resets it to its default (its own viewport, else the collection's, else 480px wide). Unknown names are rejected with the valid ones. Returns the collection.",
      inputSchema: {
        collectionId,
        itemId: itemIdInput,
        viewport: viewportInput.nullable().describe(`${viewportChoices()} null resets the story to its default.`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, itemId, viewport }) =>
      run(async () => {
        const choice = viewport === null ? null : toViewport(viewport);
        return overview((await store.setItemViewport({ collectionId: id, itemId, viewport: choice })).collection);
      }),
  );

  server.registerTool(
    'set_story_modes',
    {
      title: "Choose a story's modes",
      description:
        "Chooses which of a story's Chromatic modes (parameters.chromatic.modes) a collection shows. By default the collection page shows one frame per mode. A list of mode names shows only those (in the story's own order); false shows the story once, without modes; null goes back to every mode. Names are checked against the story's modes once a collection page has shown the story (see \"modes\" in get_collection); before that they are stored unchecked, and names the story does not have are ignored by the page. Returns the collection.",
      inputSchema: {
        collectionId,
        itemId: itemIdInput,
        modes: itemModesSchema
          .nullable()
          .describe('Mode names to show, false for the story without modes, or null for every mode.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, itemId, modes }) =>
      run(async () => {
        const item = findItem(await store.get({ id }), itemId);
        if (modes) checkModes(item.storyId, modes, 'modes');
        return overview((await store.setItemModes({ collectionId: id, itemId, modes })).collection);
      }),
  );

  server.registerTool(
    'set_story_positions',
    {
      title: 'Place stories on the canvas',
      description:
        "Sets where stories sit on a collection's canvas, in one change: each entry gives an item id and a position (the top-left corner of the story's frame, { x, y } in whole pixels at 100% zoom; x grows right, y grows down, negatives allowed), or null to let the page lay the story out in the collection's arrangement. Each story is shown full size: as wide as its viewport (480px when none applies) and as tall as it renders, with a title bar above it, so leave room between stories (e.g. 40px or more). update_collection { view } removes every position (it arranges the stories), so place stories after arranging them. Unknown item ids are named and nothing changes. Returns the collection.",
      inputSchema: {
        collectionId,
        positions: z
          .array(z.object({ itemId: itemIdInput, position: positionInput.nullable() }))
          .min(1)
          .max(1000)
          .describe('One entry per story to place (or, with position null, to unplace).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, positions }) =>
      run(async () => {
        const current = await store.get({ id });
        const known = new Set(current.items.map((item) => item.id));
        const unknown = [...new Set(positions.map((entry) => entry.itemId).filter((itemId) => !known.has(itemId)))];
        if (unknown.length) {
          throw new ToolInputError(
            `no item ${unknown.map((u) => `"${u}"`).join(', ')} in collection "${id}"; items: ${describeItems(current)}`,
          );
        }
        return overview((await store.setItemPositions({ collectionId: id, positions })).collection);
      }),
  );

  server.registerTool(
    'reorder_stories',
    {
      title: 'Reorder the stories in a collection',
      description:
        'Puts the stories of a collection in the order of itemIds. Stories not listed keep their order after the listed ones, so listing a few moves them to the front. Unknown item ids are named and nothing moves. Returns the collection.',
      inputSchema: {
        collectionId,
        itemIds: z.array(shortId).min(1).max(1000).describe('Item ids in the new order.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, itemIds }) =>
      run(async () => {
        const order = [...new Set(itemIds)];
        const current = await store.get({ id });
        const known = new Set(current.items.map((item) => item.id));
        const unknown = order.filter((itemId) => !known.has(itemId));
        if (unknown.length) {
          throw new ToolInputError(
            `no item ${unknown.map((u) => `"${u}"`).join(', ')} in collection "${id}"; items: ${describeItems(current)}`,
          );
        }
        // One write (none when the order is already right), so an open page updates once.
        return overview((await store.reorderItems({ collectionId: id, itemIds: order })).collection);
      }),
  );

  server.registerTool(
    'update_collection',
    {
      title: 'Rename, describe, arrange or change the viewport of a collection',
      description:
        'Changes a collection\'s name, description (null removes it) or viewport (the viewport every story without its own renders at; null = the default, 480px wide), or arranges its stories: view ("grid", "rows" or "columns") puts the list in reading order (placed stories top to bottom, then left to right, then the others in list order), saves the arrangement and removes every story\'s position in the same write, so the page lays them all out in it, as the page\'s Arrange menu does. Results report the arrangement as "arrangement" and as "view" (deprecated: read "arrangement"). With applyToAll: true, every story\'s own viewport in the collection (set_story_viewport) is cleared in the same write, so the viewport reaches every story except those whose story file sets one; without viewport, it keeps the collection\'s viewport and only clears those. Give only what changes. Returns the collection.',
      inputSchema: {
        collectionId,
        name: collectionNameSchema.optional(),
        description: z.string().max(2000).nullable().optional().describe('New description, or null to remove it.'),
        view: collectionViewSchema
          .optional()
          .describe(
            'Arrange the stories: "grid" (wrapping rows), "rows" (one story per row) or "columns" (side by side), in reading order (placed stories top to bottom, then left to right, then the others in list order). Removes every position set with set_story_positions. "canvas" is still accepted and arranges as "grid".',
          ),
        viewport: viewportInput
          .nullable()
          .optional()
          .describe(
            `The viewport for every story that sets none of its own, or null for the default (480px wide). ${viewportChoices()}`,
          ),
        applyToAll: z
          .boolean()
          .optional()
          .describe(
            "true: also clear every story's own viewport in this collection (set_story_viewport), in the same write, so the collection viewport reaches every story (a viewport set in a story file still wins). Omitted or false: stories with their own viewport keep it.",
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, name, description, view, viewport, applyToAll }) =>
      run(async () => {
        if (
          name === undefined &&
          description === undefined &&
          view === undefined &&
          viewport === undefined &&
          !applyToAll
        ) {
          throw new ToolInputError('give at least one of name, description, view, viewport or applyToAll');
        }
        // Checked before anything is written, so a bad viewport changes nothing.
        const choice = viewport === undefined || viewport === null ? viewport : toViewport(viewport);
        let collection = await store.get({ id });
        if (name !== undefined) collection = await store.rename({ id, name });
        if (description !== undefined) collection = await store.setDescription({ id, description });
        if (view !== undefined) {
          collection = await store.setView({ id, view, arrange: true, order: arrangeOrder(collection) });
        }
        if (applyToAll) {
          const target = choice === undefined ? (collection.viewport ?? null) : choice;
          collection = await store.setViewport({ id, viewport: target, applyToAll: true });
        } else if (choice !== undefined) {
          collection = await store.setViewport({ id, viewport: choice });
        }
        return overview(collection);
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
        'Lists discussion threads, oldest first, in one collection or in all collections. Each thread says who started it, who spoke last (lastAuthor) and, when open, who is expected to answer (waitingOn: the other side). Its location says what it is about: for an element, the story id, story file (storyFile), CSS selector relative to the story root, HTML snippet, text, role/name and, for an element in a repeated row or list, context (the text of its row), which is enough to find the code, plus match: whether the collection page found its element (matched; ambiguous with matches = how many elements the selector matches, so the pin is on none of them; missing = no element matches, its role differs or it is gone; unchecked = no collection page has shown the pin since Storybook started); for a story, the story id and story file; type "collection" for a thread about the collection as a whole. On a story with modes, location.mode names the mode whose frame the thread is on (absent: the frame without a mode). Replies are included.',
      inputSchema: {
        collectionId: collectionId.optional().describe('Only this collection. Omit for all collections.'),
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
    ({ collectionId: id, status, author, waitingOn }) =>
      run(async () => {
        const ids = id ? [id] : (await store.list()).collections.map((collection) => collection.id);
        const { lookup } = await readIndex();
        const threads = [];
        for (const collectionIdToRead of ids) {
          let collection: CollectionFile;
          try {
            collection = await store.get({ id: collectionIdToRead });
          } catch (error) {
            // A collection deleted between list and get is skipped when listing all collections.
            if (!id && error instanceof CollectionStoreError && error.code === 'NOT_FOUND') continue;
            throw error;
          }
          for (const thread of collection.threads) {
            if (status && thread.status !== status) continue;
            if (author && thread.author !== author) continue;
            if (waitingOn && (thread.status !== 'open' || lastMessage(thread).author === waitingOn)) continue;
            threads.push({
              ...summarizeThread(thread, collection, lookup, matchOf),
              url: collectionUrl(collection.id),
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
        'Starts an open thread, written by the agent, in a collection: a question for the user or a remark. It appears on an open collection page immediately and waits on the user. Anchor it to a whole story ({ type: "story", itemId, optional x/y offset }), an element inside a story ({ type: "element", itemId, target: { selector, html, text, role, name } }), the collection as a whole ({ type: "collection" }) or the same place as an existing thread ({ type: "sameAs", threadId }). Story and element anchors take an optional mode: the name of the story\'s mode whose frame to pin to (it must be one the collection shows for the story). Returns the thread and the collection link (url). An element thread pins only to the one element its selector matches, never to one of several: its location.match is "unchecked" until a collection page shows the story, then "matched", "ambiguous" (with matches) or "missing"; check it with list_threads and re-anchor with a more specific selector if it is not "matched".',
      inputSchema: {
        collectionId,
        body: body.describe(
          `The message, e.g. a question for the user. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`,
        ),
        anchor: anchorInput,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, body: text, anchor }) =>
      run(async () => {
        const collection = await store.get({ id });
        const { thread, collection: updated } = await store.addThread({
          collectionId: id,
          thread: {
            author: 'agent',
            body: text,
            anchor: resolveAnchor(anchor, collection, (await readIndex()).lookup, checkModes),
          },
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
        collectionId,
        threadId: threadIdInput,
        body: body.describe(`The reply text. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, threadId, body: text }) =>
      run(async () => {
        const { thread, collection: collection } = await store.addReply({
          collectionId: id,
          threadId,
          reply: { author: 'agent', body: text },
        });
        return threadResult(thread, collection);
      }),
  );

  server.registerTool(
    'resolve_thread',
    {
      title: 'Resolve a thread',
      description:
        'Marks a thread resolved (for example after fixing what it asked for). Resolving an already resolved thread changes nothing and keeps its original resolvedAt time. Returns the thread.',
      inputSchema: { collectionId, threadId: threadIdInput },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, threadId }) =>
      run(async () => {
        const { thread, collection: collection } = await store.resolveThread({ collectionId: id, threadId });
        return threadResult(thread, collection);
      }),
  );

  server.registerTool(
    'reopen_thread',
    {
      title: 'Reopen a thread',
      description: 'Marks a resolved thread open again. Returns the thread.',
      inputSchema: { collectionId, threadId: threadIdInput },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ collectionId: id, threadId }) =>
      run(async () => {
        const { thread, collection: collection } = await store.reopenThread({ collectionId: id, threadId });
        return threadResult(thread, collection);
      }),
  );

  // Nothing here changes the tool list at runtime, and the HTTP endpoint answers GET with 405, so
  // tell clients not to wait for list-changed notifications.
  server.server.registerCapabilities({ tools: { listChanged: false } });

  return server;
}

/**
 * The order Arrange keeps, as on the page: the placed stories in reading order, then the stories
 * without a position in list order (the page lays those out below the placed ones).
 */
function arrangeOrder(collection: CollectionFile): string[] {
  const placed = collection.items.flatMap((item) => (item.position ? [{ id: item.id, ...item.position }] : []));
  const unplaced = collection.items.filter((item) => !item.position).map((item) => item.id);
  return [...readingOrder(placed), ...unplaced];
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
  checkModes: (storyId: string, names: readonly string[], field: string) => void,
): { storyId: string; note?: string; viewport?: ViewportChoice; position?: Position; modes?: ItemModes }[] {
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
  for (const item of items) {
    if ('modes' in item && item.modes) checkModes(item.storyId, item.modes, 'modes');
  }
  return items.map(({ storyId, note, viewport, position, modes }) => ({
    storyId,
    ...(note ? { note } : {}),
    ...(viewport !== undefined ? { viewport: toViewport(viewport) } : {}),
    ...(position ? { position } : {}),
    ...(modes !== undefined ? { modes } : {}),
  }));
}

/** Turns the agent's anchor input into a stored anchor, checking it against the collection. */
function resolveAnchor(
  input: AnchorInput,
  collection: CollectionFile,
  lookup: StoryLookup,
  checkModes: (storyId: string, names: readonly string[], field: string) => void,
): Anchor {
  switch (input.type) {
    case 'element': {
      const item = findItem(collection, input.itemId);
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
      checkAnchorMode(item, input.mode, checkModes);
      return {
        type: 'element',
        itemId: item.id,
        target: { storyId, title: fullTitle, importPath: fullPath, html, text, ...rest },
        ...(input.mode ? { mode: input.mode } : {}),
      };
    }
    case 'story': {
      const item = findItem(collection, input.itemId);
      if ((input.x === undefined) !== (input.y === undefined)) {
        throw new ToolInputError('anchor.x and anchor.y must be given together');
      }
      checkAnchorMode(item, input.mode, checkModes);
      return {
        type: 'story',
        itemId: item.id,
        storyId: item.storyId,
        ...(input.x !== undefined && input.y !== undefined ? { x: input.x, y: input.y } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
      };
    }
    case 'collection':
      return { type: 'collection' };
    case 'sameAs': {
      const existing = collection.threads.find((thread) => thread.id === input.threadId);
      if (!existing) {
        throw new ToolInputError(`no thread "${input.threadId}" in collection "${collection.id}"`);
      }
      return existing.anchor;
    }
  }
}

/** A thread's mode must be one the story has (when known) and one the collection shows for the item. */
function checkAnchorMode(
  item: CollectionFile['items'][number],
  mode: string | undefined,
  checkModes: (storyId: string, names: readonly string[], field: string) => void,
) {
  if (mode === undefined) return;
  if (item.modes === false) {
    throw new ToolInputError(
      `anchor.mode: item "${item.id}" is shown without modes (set_story_modes false); omit mode, or show its modes first`,
    );
  }
  if (item.modes && !item.modes.includes(mode)) {
    throw new ToolInputError(
      `anchor.mode: item "${item.id}" shows only ${item.modes.map((name) => `"${name}"`).join(', ')}; pick one of those or change them with set_story_modes`,
    );
  }
  checkModes(item.storyId, [mode], 'anchor.mode');
}

function describeItems(collection: CollectionFile): string {
  return collection.items.map((item) => `${item.id} (${item.storyId})`).join(', ') || 'none';
}

function findItem(collection: CollectionFile, itemId: string) {
  const item = collection.items.find((candidate) => candidate.id === itemId);
  if (!item) {
    throw new ToolInputError(
      `no item "${itemId}" in collection "${collection.id}"; items: ${describeItems(collection)}`,
    );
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
    if (error instanceof CollectionStoreError) {
      text = `${error.code}: ${error.message}`;
    } else if (error instanceof ToolInputError) {
      text = `INVALID_INPUT: ${error.message}`;
    } else {
      text = `INTERNAL: ${error instanceof Error ? error.message : String(error)}`;
    }
    return { isError: true, content: [{ type: 'text', text }] };
  }
}
