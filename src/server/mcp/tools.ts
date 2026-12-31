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
  type Author,
  COLLECTION_ID_PATTERN,
  type CollectionFile,
  MAX_MESSAGE_LENGTH,
  MAX_VIEWPORT_WIDTH,
  MIN_VIEWPORT_WIDTH,
  type Position,
  type StorySection,
  type Thread,
  type ViewportChoice,
  anchoredStoryId,
  authorSchema,
  collectionDescriptionSchema,
  collectionNameSchema,
  collectionViewSchema,
  createId,
  elementTargetSchema,
  itemNoteSchema,
  isLocalItem,
  localStoryIds,
  messageBodySchema,
  positionSchema,
  sectionNameSchema,
  threadStatusSchema,
} from '../../collection-file';
import { collectionStoryId } from '../../collection-entry';
import { type CommentImage, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, MAX_IMAGES } from '../../comment-images';
import type { UnplacedAnchor } from '../../channel';
import { parseViewportInput, viewportSize } from '../../viewports';
import { readingOrder } from '../../collection-page/canvas/canvas-geometry';
import type { AgentActivity } from '../agent-activity';
import type { ServerAgentInbox } from '../agent-inbox';
import { ImageFileError, imagePath, readImageFile } from '../comment-images';
import { CollectionStoreError, type CollectionStore } from '../collection-store';
import {
  arrangementOf,
  type FormatContext,
  type StoryInfo,
  type StoryLookup,
  lastMessage,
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
  /** Where the agent is and what it changed. Without it, the presence tools do nothing and list nothing. */
  activity?: AgentActivity;
  /** The user's comments on their way to the agent. Without it, `wait_for_comments` finds none. */
  inbox?: ServerAgentInbox;
  /**
   * The caller runs on this computer, so it may name image files to attach. Otherwise anyone who reaches the dev
   * server could read them.
   */
  localCaller?: boolean;
  /** Aborted when the caller has gone. */
  signal?: AbortSignal;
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
Edit with add_stories, remove_story, set_story_note, reorder_stories, set_section and update_collection (name, description, view, viewport).

Layout: update_collection { view: "grid" | "rows" | "columns" } arranges the stories, as the page's Arrange menu does: it puts the list in reading order (placed stories top to bottom, then left to right, then the others in list order), removes every story's position, so all of them are laid out in that arrangement in that order (to choose the order yourself, clear the positions with set_story_positions and use reorder_stories first). set_story_positions places stories on the canvas ({ itemId, position: { x, y } }: the top-left corner of the story's frame, in pixels at 100% zoom; null lets the page place it). Stories without a position are laid out in the arrangement below the placed ones. Each story is full size at its viewport's width (480px wide when no viewport applies) and its own height, so leave room between them.

Sections: a section is a named group of stories on the canvas ("Loading states", "Errors"), drawn as a box around them with its name. When the user asks for groups, or a collection has clear ones, give each story a "section" name in create_collection or add_stories: stories with the same name go in one section, which is created as needed. set_section makes, renames, refills or removes one in an existing collection. The page keeps each section's stories together when it lays them out or arranges them.

Viewports: stories render at their own Storybook viewport when they set one. update_collection { viewport } sets one for every other story (a viewport name from the project's Storybook viewport list, or a width in pixels; null = the default, 480px wide), and set_story_viewport sets one for a single story, ahead of its own. update_collection { viewport, applyToAll: true } also clears every story's set_story_viewport choice in the same write, so the viewport reaches every story except those whose story file sets one (this is what the collection toolbar's viewport menu does). Use them when the user wants stories at a device size or a breakpoint.

Ask the user something about a story or an element: start_thread anchored to the story ({ type: "story", itemId }) or an element ({ type: "element", itemId, target: { selector, ... } }). The user answers in the thread on the collection page. An element thread is pinned only to the one element its selector matches: check location.match with list_threads once the collection is open (matched, ambiguous with the number of matches, missing, or unchecked), and if it is not "matched", start a new thread with a more specific selector.
Comment on any story, in a collection or not: give the anchor a storyId in place of itemId ({ type: "story", storyId } or { type: "element", storyId, target: { selector } }). Without collectionId the thread goes to the one collection that contains the story, or to the Inbox collection (id "inbox") when none does; a story in several collections needs collectionId. list_threads { storyId } lists one story's threads from every collection.

Work through feedback: list_threads with waitingOn "agent" (open threads whose last message is from the user) → find the code from each thread's location (storyFile, storyId, selector, html, text, role/name, context) → fix it → reply_to_thread to say what changed → resolve_thread when done. waitingOn "user" lists the threads where you are waiting for an answer.
A message can link to something in this Storybook by its URL: a collection's "url" with &thread=<threadId>, &frame=<itemId> or &section=<sectionId> added. Look it up by that id. To point the user to another thread, story or section, write such a URL in your message: the page shows it by name.
Images: a message can carry images (a screenshot, a mockup, a sketch), listed under its "images". They are part of what the user asked for, often the design to build, so look at them before you change code. list_threads shows the first few; view_thread_images shows a thread's. You can add images too: give start_thread or reply_to_thread the paths of image files, such as a screenshot you took. Do it when the user asks what something looks like, or when a picture says it better.
Formatting: \`code\`, a code block between lines of three backticks, and lines that start with "> " for a quote are shown formatted. Other Markdown is shown as typed.

Comments as the user sends them: when the user asks you to listen, watch or wait for comments, call wait_for_comments. It returns as soon as the user sends one, with the threads to work through as above; when done, call it again. When it returns no threads, call it again straight away, without a message to the user, and stay in the turn; stop when the user asks you to. Do not start it on your own when the user has not asked for it.

While you change code: call show_presence with the stories you are about to work on (state "working", and a short message such as "Restyling the header"), and again with state "done" when finished. When the work is on one element, give its selector too (a thread's location has one): the user sees you at that element, which matters on a long page, and otherwise at the story's frame. Call it again when you move to another element.
After you change code that a story in a collection renders, always say what changed, without being asked: the user may not have been watching. Before you finish, call list_uncommented_changes; for each entry leave one short comment, with reply_to_thread when an open thread asked for the change and otherwise with start_thread on the story or element that changed. Say what looks or behaves differently and why, not which lines you edited. Skip changes that are not yours or cannot be seen.

A story can have its own name on the canvas (canvasName, in stories and in thread locations): the user sees that name in place of the Storybook one and may refer to the story by it.

Item ids (itemId) identify a story in one collection; the same story can be in several collections. What you write is marked as written by the agent and appears on an open collection page immediately.`;

const collectionId = z
  .string()
  .regex(COLLECTION_ID_PATTERN, 'must be a collection id (lowercase slug) as returned by list_collections')
  .describe('Collection id from list_collections or create_collection, e.g. "design-review".');
const shortId = z.string().min(1).max(100);
const itemIdInput = shortId.describe('Item id of a story in this collection (stories[].itemId from get_collection).');
const anchorStoryIdInput = z
  .string()
  .min(1)
  .max(500)
  .describe(
    'Story id, e.g. "example-button--primary" (from find_stories), in place of itemId: comment on any story, in a collection or not. With collectionId, the thread goes on the story\'s first item there. Without it, the thread goes to the one collection that contains the story, or, when none does, to the Inbox collection (id "inbox"), which is created and given the story as needed. A story in several collections needs collectionId.',
  );
const threadIdInput = shortId.describe('Thread id from list_threads or get_collection.');
const body = messageBodySchema;
const imagesInput = z
  .array(
    z.strictObject({
      path: z.string().min(1).max(4096).describe('Absolute path of the file on the computer Storybook runs on.'),
      name: z.string().trim().min(1).max(200).optional().describe('What it shows, e.g. "Header in production".'),
    }),
  )
  .max(MAX_IMAGES)
  .optional()
  .describe(
    `Images to show with the message, e.g. a screenshot you took: up to ${MAX_IMAGES} PNG, JPEG, GIF or WebP files of at most ${MAX_IMAGE_BYTES / 1_000_000} MB each, in the project folder or the temp folder. Copies are saved as they are beside the collection, where they are usually committed and published with it, so attach nothing private.`,
  );
const viewportInput = z
  .union([z.string().min(1).max(100), z.number()])
  .describe(
    `A viewport from the project's Storybook viewport list, by key or name (e.g. "mobile1" or "Small mobile"), or a custom width in pixels (${MIN_VIEWPORT_WIDTH}–${MAX_VIEWPORT_WIDTH}). Unknown names are rejected with the valid ones.`,
  );
const MAX_STORIES_PER_CALL = 200;
const positionInput = positionSchema.describe(
  'Where the story sits on the canvas: the top-left corner of its frame, { x, y } in whole pixels at 100% zoom (may be negative). Omit to let the page lay it out in the arrangement, below the placed stories.',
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
    section: sectionNameSchema
      .optional()
      .describe(
        'Name of the section to put the story in, e.g. "Loading states": the collection\'s section with that name, created if there is none. Max 100 characters.',
      ),
  }),
]);
const storiesInput = z
  .array(storyInput)
  .max(MAX_STORIES_PER_CALL)
  .describe(
    'Stories in the order to show them: story ids, or { storyId, note, section } to add a note or put them in named sections.',
  );
type StoryInput = z.infer<typeof storyInput>;

const elementAnchorInput = z
  .object({
    type: z.literal('element'),
    itemId: itemIdInput.optional(),
    storyId: anchorStoryIdInput.optional(),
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
  })
  .describe('Pin to one DOM element inside a story. Give itemId (with collectionId) or storyId.');
const storyAnchorInput = z
  .object({
    type: z.literal('story'),
    itemId: itemIdInput.optional(),
    storyId: anchorStoryIdInput.optional(),
    x: z.number().nonnegative().optional().describe("Offset from the story's left edge; give with y."),
    y: z.number().nonnegative().optional().describe("Offset from the story's top edge; give with x."),
  })
  .describe(
    'Pin to a whole story (a question or remark about the story, not one element). Give itemId (with collectionId) or storyId.',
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
type StoryAnchorInput = Extract<AnchorInput, { type: 'element' | 'story' }>;
type StoryAnchor = Extract<Anchor, { type: 'element' | 'story' }>;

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
  activity,
  inbox,
  localCaller = false,
  signal,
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
  const pathOf = (collectionId: string, file: string) => imagePath(store.dir, collectionId, file);
  /** Images as the agent sees them, each after a line that says which message it is on. */
  const showImages = async (images: readonly MessageImage[]): Promise<CallToolResult['content']> => {
    const content: CallToolResult['content'] = [];
    for (const { collectionId, threadId, replyId, author, file, name, width, height } of images) {
      const image = await store.image(collectionId, file);
      const large = Math.max(width, height) > MAX_IMAGE_SIDE;
      const where = `${name ? `${JSON.stringify(name)} ` : ''}on thread ${threadId}${replyId ? `, reply ${replyId}` : ''}, from the ${author}`;
      content.push({
        type: 'text',
        text: `Image ${where}${!image ? ` can't be shown: ${pathOf(collectionId, file)} is missing or is not an image.` : large ? ` is too large to show here (${width} × ${height}): ${pathOf(collectionId, file)}` : ':'}`,
      });
      if (image && !large) content.push({ type: 'image', data: image.data.toString('base64'), mimeType: image.type });
    }
    return content;
  };
  /** A list of threads, then the first few of the images on them. */
  const withImages = async (value: unknown, images: readonly MessageImage[]) => {
    const shown = images.slice(0, MAX_LISTED_IMAGES);
    const more = images.length - shown.length;
    return withContent(value, [
      ...(await showImages(shown)),
      ...(more
        ? [
            {
              type: 'text' as const,
              text: `${more} more ${more === 1 ? 'image is' : 'images are'} on these threads. Look at them with view_thread_images before you act on a thread that has some.`,
            },
          ]
        : []),
    ]);
  };
  /** The files the agent named, read to be saved with its message. */
  const attached = async (images: { path: string; name?: string }[] | undefined) => {
    if (!images?.length) return {};
    if (!localCaller)
      throw new ToolInputError('images can only be attached from the computer Storybook runs on; send the text alone');
    return { images: await Promise.all(images.map(({ path, name }) => readImageFile(path, name))) };
  };
  const contextFor = (index: IndexSnapshot): FormatContext => ({
    lookup: index.lookup,
    indexAvailable: index.available,
    collectionUrl,
    matchOf,
    imagePath: pathOf,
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
  /**
   * Which collection a start_thread anchor goes to, with the item it names. An anchor with an itemId
   * stays in `collectionId`. One with only a story id goes on the story's first item in `collectionId`,
   * or without one in the only collection that contains the story; `collectionId: null` is the Inbox,
   * for a story in no collection. A story in several collections needs `collectionId`.
   */
  const placeAnchor = async (
    anchor: AnchorInput,
    id: string | undefined,
  ): Promise<{ collectionId: string; anchor: AnchorInput } | { collectionId: null; storyId: string }> => {
    if ((anchor.type === 'story' || anchor.type === 'element') && anchor.itemId === undefined) {
      const targetStoryId = anchor.type === 'element' ? anchor.target.storyId : undefined;
      const storyId = anchor.storyId ?? targetStoryId;
      if (storyId === undefined) {
        throw new ToolInputError(
          'give anchor.itemId (a story item in collectionId) or anchor.storyId (any story in Storybook)',
        );
      }
      if (targetStoryId !== undefined && targetStoryId !== storyId) {
        throw new ToolInputError(`anchor.target.storyId "${targetStoryId}" does not match anchor.storyId "${storyId}"`);
      }
      if (id !== undefined) {
        const item = (await store.get({ id })).items.find(
          (candidate) => isLocalItem(candidate) && candidate.storyId === storyId,
        );
        if (!item) {
          throw new ToolInputError(
            `story "${storyId}" is not in collection "${id}"; add it with add_stories, or leave out collectionId to use the collection that contains it or the Inbox`,
          );
        }
        return { collectionId: id, anchor: { ...anchor, itemId: item.id } };
      }
      const containing = (await store.findStory({ storyId })).collections.filter(({ itemIds }) => itemIds.length);
      if (containing.length === 0) return { collectionId: null, storyId };
      if (containing.length > 1) {
        throw new ToolInputError(
          `story "${storyId}" is in ${containing.length} collections: ${containing.map(({ id: cid, name }) => `${cid} (${name})`).join(', ')}; give collectionId to choose one`,
        );
      }
      const [only] = containing;
      return { collectionId: only!.id, anchor: { ...anchor, itemId: only!.itemIds[0]! } };
    }
    if (id === undefined) {
      throw new ToolInputError(
        anchor.type === 'story' || anchor.type === 'element'
          ? 'give collectionId with anchor.itemId, or give anchor.storyId in place of anchor.itemId to comment on a story without naming a collection'
          : `give collectionId: a "${anchor.type}" anchor is about a collection; only a story or element anchor with a storyId can go without one`,
      );
    }
    return { collectionId: id, anchor };
  };
  /** The agent wrote in `thread`: it is at the thread's story or element, or has covered the whole collection. */
  const wrote = (thread: CollectionFile['threads'][number], collection: CollectionFile) => {
    const storyId = anchoredStoryId(thread.anchor);
    const selector = thread.anchor.type === 'element' ? thread.anchor.target.selector : undefined;
    if (storyId !== undefined) activity?.flash([storyId], 'Commenting', selector);
    activity?.commented(storyId === undefined ? localStoryIds(collection.items) : [storyId]);
  };
  const threadResult = async (thread: CollectionFile['threads'][number], collection: CollectionFile) => ({
    ...summarizeThread(thread, collection, (await readIndex()).lookup, matchOf, pathOf),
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
        "Returns one collection: name, description, arrangement (also as view, deprecated), viewport, link (url), its stories in order (item id, story id, title, story file, note, viewport, position, section), its sections, and every thread with its location, replies and who spoke last. An element thread's location.match says whether a collection page or story page found its element (matched, ambiguous with the number of matches, missing, or unchecked), as for list_threads.",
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
        "Searches Storybook's story index for stories to put in a collection. Every word of the query must appear in the story id, component title, story name or story file (case-insensitive). Returns story ids with title, story name and story file, in index order.",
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
        const { items, sections } = placeInSections(checkStories(input, index, toViewport));
        const collectionViewport = viewport === undefined ? undefined : toViewport(viewport);
        let collection = await store.create({ name, description, view, id, viewport: collectionViewport });
        if (items.length)
          collection = (await store.addItems({ collectionId: collection.id, items, sections })).collection;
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
        const checked = checkStories(input, index, toViewport);
        const current = await store.get({ id });
        const { items, sections } = placeInSections(checked, current.sections);
        const existing = new Set(localStoryIds(current.items));
        const { collection: collection, items: added } = await store.addItems({
          collectionId: id,
          items,
          index: at,
          sections,
        });
        activity?.flash(
          added.map((item) => item.storyId),
          'Adding',
        );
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
          removed: { itemId: item.id, storyId: item.storyId, ...(item.refId ? { refId: item.refId } : {}) },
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
        checkItemIds(
          positions.map((entry) => entry.itemId),
          await store.get({ id }),
        );
        return overview((await store.setItemPositions({ collectionId: id, positions })).collection);
      }),
  );

  server.registerTool(
    'set_section',
    {
      title: 'Group stories in a named section',
      description:
        "Creates or changes one section of a collection: a named group of stories, drawn on the canvas as a box around them. Without sectionId it creates one (name and itemIds required). With sectionId it renames it (name), sets exactly which stories are in it (itemIds: stories left out leave the section but stay in the collection), or both; itemIds: [] removes the section and keeps its stories. A story is in one section at most, so one listed here leaves its old section, and a section left without stories is removed. Stories that join or leave lose their position, so the page lays them out with the section, or outside it; set_story_positions places them yourself. Unknown ids are named and nothing changes. Returns the collection with its sections, and the section's id under sectionId.",
      inputSchema: {
        collectionId,
        sectionId: shortId
          .optional()
          .describe('Section id (sections[].sectionId from get_collection). Omit to create a section.'),
        name: sectionNameSchema.optional().describe('Name shown above the section, e.g. "Loading states".'),
        itemIds: z
          .array(shortId)
          .max(1000)
          .optional()
          .describe('Item ids of every story in the section (stories[].itemId), not only the ones to add.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, sectionId, name, itemIds }) =>
      run(async () => {
        const current = await store.get({ id });
        const existing = current.sections?.find((section) => section.id === sectionId);
        if (sectionId === undefined && (name === undefined || !itemIds?.length)) {
          throw new ToolInputError(
            'give name and at least one of itemIds to create a section, or sectionId to change one',
          );
        }
        if (sectionId !== undefined && !existing) {
          const known = current.sections?.map((section) => `${section.id} (${section.name})`).join(', ') || 'none';
          throw new ToolInputError(`no section "${sectionId}" in collection "${id}"; sections: ${known}`);
        }
        if (name === undefined && itemIds === undefined) throw new ToolInputError('give name, itemIds or both');
        checkItemIds(itemIds ?? [], current);
        const target = sectionId ?? createId('section');
        const wanted = new Set(itemIds);
        const moves = !itemIds
          ? []
          : current.items.flatMap((item) => {
              const inIt = item.sectionId === target;
              if (wanted.has(item.id) === inIt) return [];
              return [{ itemId: item.id, sectionId: inIt ? null : target }];
            });
        // Positions first: an open page never draws the section's box around where its stories were.
        const placed = moves.filter(({ itemId }) => current.items.some((item) => item.id === itemId && item.position));
        if (placed.length) {
          await store.setItemPositions({
            collectionId: id,
            positions: placed.map(({ itemId }) => ({ itemId, position: null })),
          });
        }
        const { collection } = await store.setSections({
          collectionId: id,
          sections: name === undefined ? [] : [{ id: target, name }],
          items: moves,
        });
        const kept = collection.sections?.some((section) => section.id === target);
        return { ...(await overview(collection)), ...(kept ? { sectionId: target } : { removedSectionId: target }) };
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
        checkItemIds(order, await store.get({ id }));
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
        'Lists discussion threads, oldest first, in one collection or in all collections, optionally only those about one story (storyId). Each thread says who started it, who spoke last (lastAuthor) and, when open, who is expected to answer (waitingOn: the other side). Its location says what it is about: for an element, the story id, story file (storyFile), CSS selector relative to the story root, HTML snippet, text, role/name and, for an element in a repeated row or list, context (the text of its row), which is enough to find the code, plus match: whether a collection page or story page found its element (matched; ambiguous with matches = how many elements the selector matches, so the pin is on none of them; missing = no element matches, its role differs, or it is gone or hidden (takes no space); unchecked = no page has looked for the element since Storybook started); for a story, the story id and story file; type "collection" for a thread about the collection as a whole. A missing or ambiguous match means the pin is detached: its target no longer identifies an element (often because its text changed), so find the element in the code before acting on the selector, and say so in a reply; the user can re-pin the thread from the story page. Replies are included. A message with "images" has pictures from the user, and their files are at each path; the images on open threads are shown after the list, up to four, and view_thread_images shows the rest.',
      inputSchema: {
        collectionId: collectionId.optional().describe('Only this collection. Omit for all collections.'),
        storyId: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe(
            'Only threads about this story or an element in it, e.g. "example-button--primary", in every collection (or in collectionId), including threads whose story was taken out of its collection. Omit for every story; collection-wide threads are left out when given.',
          ),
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
    ({ collectionId: id, storyId, status, author, waitingOn }) =>
      run(async () => {
        const ids = id ? [id] : (await store.list()).collections.map((collection) => collection.id);
        const { lookup } = await readIndex();
        const threads = [];
        const images: MessageImage[] = [];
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
            if (storyId !== undefined && anchoredStoryId(thread.anchor) !== storyId) continue;
            if (status && thread.status !== status) continue;
            if (author && thread.author !== author) continue;
            if (waitingOn && (thread.status !== 'open' || lastMessage(thread).author === waitingOn)) continue;
            // The user is still writing a batch.
            if (waitingOn === 'agent' && inbox?.isHeld(collection.id, thread.id)) continue;
            threads.push({
              ...summarizeThread(thread, collection, lookup, matchOf, pathOf),
              url: collectionUrl(collection.id),
            });
            if (thread.status === 'open') images.push(...userImages(thread, collection.id));
          }
        }
        threads.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        inbox?.seen(threads);
        return withImages({ count: threads.length, threads }, images);
      }),
  );

  server.registerTool(
    'view_thread_images',
    {
      title: 'View the images in a thread',
      description: `Shows the images on a thread's messages (screenshots, mockups, sketches), each with the message it is on. Use it when list_threads or get_collection lists "images" on a message you have not seen. Up to ${MAX_VIEWED_IMAGES} per call; give replyId, or "first" for the message that started the thread, to see one message's images.`,
      inputSchema: {
        collectionId,
        threadId: threadIdInput,
        replyId: shortId.optional().describe('Only the images on this reply (replies[].replyId), or "first".'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ collectionId: id, threadId, replyId }) =>
      run(async () => {
        const thread = (await store.get({ id })).threads.find((candidate) => candidate.id === threadId);
        if (!thread) throw new CollectionStoreError('NOT_FOUND', `No thread "${threadId}" in collection "${id}"`);
        if (replyId !== undefined && replyId !== 'first' && !thread.replies.some((reply) => reply.id === replyId))
          throw new CollectionStoreError('NOT_FOUND', `No reply "${replyId}" in thread "${threadId}"`);
        const images = messageImages(thread, id).filter(
          (image) => replyId === undefined || (image.replyId ?? 'first') === replyId,
        );
        const shown = images.slice(0, MAX_VIEWED_IMAGES);
        const left = images.slice(MAX_VIEWED_IMAGES).map((image) => image.replyId ?? 'first');
        return withContent(
          {
            collectionId: id,
            threadId,
            count: images.length,
            shown: shown.length,
            ...(left.length ? { notShownReplyIds: [...new Set(left)] } : {}),
          },
          await showImages(shown),
        );
      }),
  );

  server.registerTool(
    'wait_for_comments',
    {
      title: 'Wait for comments',
      description:
        'Waits until the user sends a comment from Storybook, then returns the threads to work through, as list_threads does. Returns at once when comments are already there. Each comment is returned once. When nothing comes within "seconds" it returns no threads: call it again to go on waiting. Use it when the user asks you to listen for comments, and call it in the foreground.',
      inputSchema: {
        seconds: z
          .number()
          .int()
          .min(1)
          .max(240)
          .optional()
          .describe(
            'How long to wait. Default 45, as many clients give up on a tool call after 60. Give more only when your client allows it.',
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ seconds = 45 }) =>
      run(async () => {
        // While it waits, an edit is not the agent's.
        activity?.endTurn();
        const result = await inbox?.next(store, { ms: seconds * 1000, signal });
        if (result?.status !== 'comments') {
          return { count: 0, threads: [], next: 'No comments yet. Call wait_for_comments again to go on waiting.' };
        }
        activity?.contact();
        const { lookup } = await readIndex();
        const threads = result.taken.map(({ thread, collection }) => ({
          ...summarizeThread(thread, collection, lookup, matchOf, pathOf),
          url: collectionUrl(collection.id),
        }));
        return withImages(
          {
            count: threads.length,
            threads,
            next: 'Work through these, reply in each thread, then call wait_for_comments again.',
          },
          result.taken.flatMap(({ thread, collection }) => userImages(thread, collection.id)),
        );
      }),
  );

  server.registerTool(
    'start_thread',
    {
      title: 'Start a thread',
      description:
        'Starts an open thread, written by the agent, in a collection: a question for the user or a remark. It appears on an open collection page and the story\'s page immediately and waits on the user. Anchor it to a whole story ({ type: "story", itemId, optional x/y offset }), an element inside a story ({ type: "element", itemId, target: { selector, html, text, role, name } }), the collection as a whole ({ type: "collection" }) or the same place as an existing thread ({ type: "sameAs", threadId }). To comment on any story, in a collection or not, give the story anchor or element anchor a storyId in place of itemId: with collectionId the thread goes on that collection\'s item for the story; without it, it goes to the one collection that contains the story, or to the Inbox collection (id "inbox", created and given the story as needed) when none does; a story in several collections needs collectionId. Returns the thread, its collectionId and the collection link (url). An element thread pins only to the one element its selector matches, never to one of several: its location.match is "unchecked" until a collection page shows the story, then "matched", "ambiguous" (with matches) or "missing"; check it with list_threads and re-anchor with a more specific selector if it is not "matched".',
      inputSchema: {
        collectionId: collectionId
          .optional()
          .describe(
            'Collection id from list_collections or create_collection, e.g. "design-review". Required, except with an anchor that names a storyId (see anchor).',
          ),
        body: body.describe(
          `The message, e.g. a question for the user. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`,
        ),
        anchor: anchorInput,
        images: imagesInput,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, body: text, anchor, images }) =>
      run(async () => {
        const files = await attached(images);
        const index = await readIndex();
        const placed = await placeAnchor(anchor, id);
        if (placed.collectionId === null) {
          const { storyId } = placed;
          if (!index.available) throw indexUnavailable();
          if (!index.lookup(storyId)) {
            throw new ToolInputError(
              `story "${storyId}" is in no collection and not in Storybook's index, so it can't be added to the Inbox; find the story id with find_stories`,
            );
          }
          // The store adds the story to the Inbox and names its item under the collection's lock.
          const unplaced: Partial<StoryAnchor> = anchorOnStory(
            anchor as StoryAnchorInput,
            { id: 'pending', storyId },
            index.lookup,
          );
          delete unplaced.itemId;
          const { thread, collection } = await store.addInboxThread({
            thread: { author: 'agent', body: text, anchor: unplaced as UnplacedAnchor, ...files },
          });
          wrote(thread, collection);
          return threadResult(thread, collection);
        }
        const collection = await store.get({ id: placed.collectionId });
        const { thread, collection: updated } = await store.addThread({
          collectionId: placed.collectionId,
          thread: {
            author: 'agent',
            body: text,
            anchor: resolveAnchor(placed.anchor, collection, index.lookup),
            ...files,
          },
        });
        wrote(thread, updated);
        return threadResult(thread, updated);
      }),
  );

  server.registerTool(
    'reply_to_thread',
    {
      title: 'Reply in a thread',
      description:
        'Adds a reply, written by the agent, to a thread (for example to answer the user or say what was changed), with images if they help. Does not change its status; use resolve_thread for that. Returns the thread with all replies.',
      inputSchema: {
        collectionId,
        threadId: threadIdInput,
        body: body.describe(`The reply text. At most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters.`),
        images: imagesInput,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ collectionId: id, threadId, body: text, images }) =>
      run(async () => {
        const { thread, collection: collection } = await store.addReply({
          collectionId: id,
          threadId,
          reply: { author: 'agent', body: text, ...(await attached(images)) },
        });
        wrote(thread, collection);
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

  // ---------------------------------------------------------------------------------------------
  // The agent's own work
  // ---------------------------------------------------------------------------------------------

  server.registerTool(
    'show_presence',
    {
      title: 'Show where you are working',
      description:
        'Shows the user, on an open collection page, that you are at one or more stories: an agent icon with your message, on the element you name with "selector", else on the element your last edit changed when the page can tell, else on the story\'s frame. Call it with state "working" before you start changing a story\'s code and with state "done" when you finish. "working" goes away by itself after 5 minutes without edits or another call, "done" after a few seconds. Nothing is saved.',
      inputSchema: {
        storyIds: z.array(z.string().min(1).max(500)).min(1).max(50).describe('Story ids, from find_stories.'),
        state: z.enum(['working', 'done']),
        message: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .optional()
          .describe('A few words, e.g. "Restyling the header". Default "Working" or "Done".'),
        selector: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .optional()
          .describe(
            'The element you are working on: a CSS selector relative to the story root that matches exactly one element, as in a thread\'s location. It is looked up in each of the stories; where it matches none or several, it is ignored. "done" stays on the element of the last "working".',
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ storyIds, state, message, selector }) =>
      run(async () => {
        const index = await readIndex();
        const unknown = index.available ? storyIds.filter((storyId) => !index.lookup(storyId)) : [];
        if (unknown.length) {
          throw new ToolInputError(
            `not in Storybook's index: ${unknown.map((id) => `"${id}"`).join(', ')}. Find story ids with find_stories.`,
          );
        }
        activity?.announce(storyIds, state, message ?? (state === 'done' ? 'Done' : 'Working'), selector);
        return { storyIds, state };
      }),
  );

  server.registerTool(
    'list_uncommented_changes',
    {
      title: 'List changes without a comment',
      description:
        "Lists the story files whose stories are in a collection and changed, while you were working, since you last commented on them: the edited files, the stories and the collections they are in. Call it before you finish work on code and leave one comment per entry (reply_to_thread or start_thread) saying what looks or behaves differently and why; a comment on any story of the file, or on a whole collection that contains it, clears the entry. It is worked out from Storybook's hot updates, so it can include a file the user saved meanwhile, and misses edits to widely shared files (a theme) and to stories that were not open in the browser.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      run(async () => {
        const changes = (await activity?.uncommented(store)) ?? [];
        return { count: changes.length, changes };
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

/** A story to add, checked. `section` is a section's name (`placeInSections`). */
interface CheckedStory {
  storyId: string;
  note?: string;
  viewport?: ViewportChoice;
  position?: Position;
  section?: string;
}

/**
 * Turns story input into store items, checking every story id against the index. Unknown ids are
 * named, with stories of the same component suggested, and nothing is written.
 */
function checkStories(
  input: readonly StoryInput[],
  index: IndexSnapshot,
  toViewport: (input: string | number) => ViewportChoice,
): CheckedStory[] {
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
  return items.map(({ storyId, note, viewport, position, section }) => ({
    storyId,
    ...(note ? { note } : {}),
    ...(viewport !== undefined ? { viewport: toViewport(viewport) } : {}),
    ...(position ? { position } : {}),
    ...(section ? { section } : {}),
  }));
}

/** Turns the section names of stories to add into section ids: `existing` ones by name, else new ones. */
function placeInSections(stories: readonly CheckedStory[], existing: readonly StorySection[] = []) {
  const byName = new Map<string, StorySection>();
  for (const section of existing) if (!byName.has(section.name)) byName.set(section.name, section);
  const items = stories.map(({ section: name, ...story }) => {
    if (name === undefined) return story;
    const section = byName.get(name) ?? { id: createId('section'), name };
    byName.set(name, section);
    return { ...story, sectionId: section.id };
  });
  return { items, sections: [...byName.values()] };
}

/** Throws, naming them, when some item ids are not in the collection. */
function checkItemIds(itemIds: readonly string[], collection: CollectionFile): void {
  const known = new Set(collection.items.map((item) => item.id));
  const unknown = [...new Set(itemIds.filter((itemId) => !known.has(itemId)))];
  if (!unknown.length) return;
  throw new ToolInputError(
    `no item ${unknown.map((u) => `"${u}"`).join(', ')} in collection "${collection.id}"; items: ${describeItems(collection)}`,
  );
}

/** Turns the agent's anchor input into a stored anchor, checking it against the collection. */
function resolveAnchor(input: AnchorInput, collection: CollectionFile, lookup: StoryLookup): Anchor {
  switch (input.type) {
    case 'element':
    case 'story': {
      if (input.itemId === undefined) throw new ToolInputError('give anchor.itemId or anchor.storyId');
      return anchorOnStory(input, findItem(collection, input.itemId), lookup);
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

/**
 * A story or element anchor on `item` (a story item, or a stand-in for one before a story is added
 * to the Inbox), checking that any story id it names is the item's and filling in the element's story
 * details from the index.
 */
function anchorOnStory(
  input: StoryAnchorInput,
  item: { id: string; storyId: string; refId?: string },
  lookup: StoryLookup,
): StoryAnchor {
  if (!isLocalItem(item)) throw new ToolInputError('Comments on composed stories are unavailable');
  if (input.storyId !== undefined && input.storyId !== item.storyId) {
    throw new ToolInputError(
      `anchor.storyId "${input.storyId}" does not match item "${item.id}", which shows "${item.storyId}"`,
    );
  }
  switch (input.type) {
    case 'element': {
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
  }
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

/** Images `list_threads` shows itself: enough for a few threads, without filling the agent's context. */
const MAX_LISTED_IMAGES = 4;
const MAX_VIEWED_IMAGES = 8;

interface MessageImage extends CommentImage {
  collectionId: string;
  threadId: string;
  /** Absent for the message that started the thread. */
  replyId?: string;
  author: Author;
}

function messageImages(thread: Thread, collectionId: string): MessageImage[] {
  return [thread, ...thread.replies].flatMap((message) =>
    (message.images ?? []).map((image) => ({
      ...image,
      collectionId,
      threadId: thread.id,
      ...(message === thread ? {} : { replyId: message.id }),
      author: message.author,
    })),
  );
}

/** The ones to show an agent without being asked: it has seen its own. */
const userImages = (thread: Thread, collectionId: string) =>
  messageImages(thread, collectionId).filter(({ author }) => author === 'user');

/** A tool's value with more to show after it. */
class WithContent {
  constructor(
    readonly value: unknown,
    readonly content: CallToolResult['content'],
  ) {}
}
const withContent = (value: unknown, content: CallToolResult['content']) => new WithContent(value, content);

/** Runs a tool body; returns its value as compact JSON, or a readable error the agent can act on. */
async function run(body: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await body();
    if (value instanceof WithContent)
      return { content: [{ type: 'text', text: JSON.stringify(value.value) }, ...value.content] };
    return { content: [{ type: 'text', text: JSON.stringify(value) }] };
  } catch (error) {
    let text: string;
    if (error instanceof CollectionStoreError) {
      text = `${error.code}: ${error.message}`;
    } else if (error instanceof ToolInputError || error instanceof ImageFileError) {
      text = `INVALID_INPUT: ${error.message}`;
    } else {
      text = `INTERNAL: ${error instanceof Error ? error.message : String(error)}`;
    }
    return { isError: true, content: [{ type: 'text', text }] };
  }
}
