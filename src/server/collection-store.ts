/**
 * Collection storage: one JSON file per collection in a directory (default `.storybook/collections/`).
 * Node only; independent of Storybook, so the preset's server channel and the MCP tools share it.
 *
 * Concurrency model. Writers are the browser (through the server channel), the MCP agent (in
 * process) and anyone editing the files directly (a person, git).
 * - Every change is an operation applied to the file's current contents, never a whole-collection
 *   replace, so concurrent writers merge instead of overwriting each other.
 * - Operations in one collection run one at a time inside this store. Each re-reads the file, applies
 *   the change, and before replacing the file checks that it still holds what was read; if someone
 *   else changed it in between, the operation re-runs on the new contents.
 * - Files are replaced atomically (write a temp file, then rename), so readers never see half a file.
 * - A file that does not validate is reported and never overwritten.
 * - A file from an older version of the addon is one that does not validate: it is listed as
 *   invalid with an error that says so, never opened, upgraded or rewritten.
 * Use `getCollectionStore` so every caller in the process shares one instance (and one lock per collection).
 */
import { type FSWatcher, watch as watchDirectory } from 'node:fs';
import { link, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { z } from 'zod';

import {
  addStoryItems,
  anchoredStoryId,
  anchorSchema,
  authorSchema,
  type CollectionFile,
  CollectionEditError,
  collectionDescriptionSchema,
  collectionIdFromName,
  collectionNameSchema,
  collectionViewSchema,
  createCollectionFile,
  createId,
  fillThreadTarget,
  repinSchema,
  repinThread,
  INBOX_COLLECTION_ID,
  INBOX_COLLECTION_NAME,
  isCollectionId,
  itemNameSchema,
  itemNoteSchema,
  messageBodySchema,
  moveStoryItem,
  parseCollectionFile,
  type Position,
  positionSchema,
  removeStoryItem,
  reopenThread,
  reorderStoryItems,
  resolveThread,
  samePosition,
  sameViewport,
  serializeCollectionFile,
  setCollectionDescription,
  arrangeCollection,
  setCollectionView,
  setCollectionViewport,
  clearStoryItemViewports,
  setStoryItemName,
  setStoryItemNote,
  setStoryItemHeight,
  setStoryItemPositions,
  setStoryItemViewport,
  setStorySections,
  isLocalItem,
  storyInCollection,
  storyItemSchema,
  storySectionSchema,
  targetIdentitySchema,
  type ThreadMatch,
  threadMatchSchema,
  type Author,
  type Reply,
  type Thread,
  threadSchema,
  validateCollectionFile,
  viewportChoiceSchema,
} from '../collection-file';
import { type CommentImage, type ImageInput, imageInputsSchema, type ImageType } from '../comment-images';
import { DEFAULT_VIEWPORT_OPTIONS, type ViewportOption } from '../viewports';
import {
  type DecodedImage,
  decodeImage,
  pruneImages,
  readImage,
  removeImages,
  touchImages,
  writeImages,
} from './comment-images';
import type {
  CollectionChangeEvent,
  CollectionErrorCode,
  CollectionOperation,
  CollectionOperationArgs,
  CollectionOperationResult,
  CollectionSummary,
  InvalidCollection,
} from '../channel';

/** One method per `CollectionOperations` entry, plus change subscription and the file watcher. */
type CollectionStoreOperations = {
  [Op in CollectionOperation]: CollectionOperationArgs<Op> extends void
    ? () => Promise<CollectionOperationResult<Op>>
    : (args: CollectionOperationArgs<Op>) => Promise<CollectionOperationResult<Op>>;
};

export interface CollectionStore extends CollectionStoreOperations {
  /** Absolute path of the collection directory. */
  readonly dir: string;
  /**
   * Calls `listener` after every change: the store's own writes (`source: 'store'`) and, while
   * watching, edits made to the files by anything else (`source: 'external'`). Returns an unsubscribe function.
   */
  subscribe(listener: (event: CollectionChangeEvent) => void): () => void;
  /**
   * Creates the directory if needed and starts watching it for external edits. Resolves once the
   * watcher is reporting events (or after a short limit). Idempotent.
   */
  watch(): Promise<void>;
  /** Stops watching. Operations keep working. */
  close(): Promise<void>;
  /**
   * Puts the listed items first, in the order of `itemIds`; the rest keep their order after them.
   * One write (no write when the order is already right), so a reorder is one change event. Fails
   * with `NOT_FOUND` and writes nothing when an id is not in the collection. Store-only for now (the MCP
   * `reorder_stories` tool uses it); the browser moves one item at a time with `moveItem`.
   */
  reorderItems(args: { collectionId: string; itemIds: string[] }): Promise<{ collection: CollectionFile }>;
  /**
   * The project's viewport list as a collection page last reported it (`reportViewportOptions`), with
   * `known: true`; until a page has, Storybook's default list with `known: false`. In memory only.
   */
  viewportOptions(): { options: readonly ViewportOption[]; known: boolean };
  /**
   * What a collection or story page last reported an element thread's target matched (`reportThreadMatch`), or
   * `undefined` when no page has placed its pin since the dev server started. In memory only.
   */
  threadMatch(collectionId: string, threadId: string): ThreadMatch | undefined;
  /** An image on one of the collection's messages, or `undefined` when its file is missing. */
  image(collectionId: string, file: string): Promise<{ data: Buffer; type: ImageType } | undefined>;
}

interface CollectionStoreOptions {
  /** Collection directory; resolved against the current working directory. */
  dir: string;
  /** Clock for timestamps (tests). */
  now?: () => Date;
  /** How long to wait for a burst of file events to settle before reading the file. Default 30 ms. */
  watchDebounceMs?: number;
  /** @internal Test hook, called after an operation computed its result and before it checks the file and writes. */
  beforeCommit?: (collectionId: string) => Promise<void> | void;
}

/** Thrown by store operations; `code` is what the channel sends to the browser. */
export class CollectionStoreError extends Error {
  readonly code: CollectionErrorCode;
  readonly errors: string[];

  constructor(code: CollectionErrorCode, message: string, errors: string[] = []) {
    super(errors.length ? `${message}\n${errors.join('\n')}` : message);
    this.name = 'CollectionStoreError';
    this.code = code;
    this.errors = errors;
  }
}

const FILE_SUFFIX = '.json';
const MAX_COMMIT_ATTEMPTS = 5;
/** How often `watch()` touches its probe file, and how long it waits for the watcher to report one before giving up. */
const WATCH_PROBE_INTERVAL_MS = 50;
const WATCH_READY_LIMIT_MS = 2000;
/** How long an externally edited file must keep reading as the same invalid text before it is reported invalid. */
const INVALID_SETTLE_MS = 500;
/** Longest description or note text accepted before trimming; the schema checks the trimmed length. */
const MAX_DESCRIPTION_INPUT = 10_000;
const MAX_NOTE_INPUT = 10_000;
/** Thread match reports kept in memory; the oldest are forgotten past this (they read as unchecked). */
const MAX_THREAD_MATCHES = 10_000;
const matchKey = (collectionId: string, threadId: string) => `${collectionId}\u0000${threadId}`;

const stores = new Map<string, CollectionStore>();

/** The shared store for a directory, created on first use. The preset and the MCP tools both use this. */
export function getCollectionStore(options: CollectionStoreOptions): CollectionStore {
  const dir = resolve(options.dir);
  let store = stores.get(dir);
  if (!store) {
    store = createCollectionStore({ ...options, dir });
    stores.set(dir, store);
  }
  return store;
}

const itemInputSchema = storyItemSchema.omit({ id: true }).strict();
/** Items per call; a collection with more stories than this is not realistic. */
const MAX_ITEMS = 1000;
const sectionsSchema = z.array(storySectionSchema).max(MAX_ITEMS).optional();
const viewportOptionsSchema = z
  .array(
    z.strictObject({
      key: z.string().min(1).max(100),
      name: z.string().min(1).max(200),
      width: z.number().int().positive().max(100_000),
      height: z.number().int().positive().max(100_000).optional(),
      type: z.string().max(50).optional(),
    }),
  )
  .max(500);
const threadInputSchema = z.object({
  author: authorSchema,
  body: messageBodySchema,
  anchor: anchorSchema,
  images: imageInputsSchema.optional(),
});
const indexSchema = z.number().int().min(0);
const replyIdSchema = z
  .string()
  .regex(/^reply-[a-f0-9]{12}$/)
  .optional();
const replyInputSchema = z.object({
  author: authorSchema,
  body: messageBodySchema,
  images: imageInputsSchema.optional(),
});

/** Creates a store. Prefer `getCollectionStore`; two stores on one directory do not share locks. */
export function createCollectionStore(options: CollectionStoreOptions): CollectionStore {
  const dir = resolve(options.dir);
  const now = options.now ?? (() => new Date());
  const debounceMs = options.watchDebounceMs ?? 30;
  const listeners = new Set<(event: CollectionChangeEvent) => void>();
  const locks = new Map<string, Promise<unknown>>();
  /**
   * The last contents of each file that subscribers have been told about (`null`: deleted).
   * The watcher compares the file with this, so the store's own writes, and repeated events
   * for one edit, are not broadcast again.
   */
  const known = new Map<string, string | null>();
  /** Invalid text the watcher has read but not reported yet, and when it first read it (`INVALID_SETTLE_MS`). */
  const unsettled = new Map<string, { text: string; since: number }>();
  /** The project's viewport list, once a page has reported it. Never written to disk. */
  let reportedViewports: ViewportOption[] | undefined;
  /** Element threads' match reports by collection and thread (`reportThreadMatch`), oldest first. */
  const threadMatches = new Map<string, ThreadMatch>();
  let watcher: FSWatcher | undefined;
  /** Set while `watch()` waits for the watcher's first event. */
  let onWatcherEvent: (() => void) | undefined;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const pathOf = (id: string) => join(dir, `${id}${FILE_SUFFIX}`);

  function emit(event: CollectionChangeEvent) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        console.error('[addon-colab] collection change listener failed', error);
      }
    }
  }

  /** Runs `task` after every earlier task for the same collection has finished. */
  function withLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(id) ?? Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    locks.set(id, settled);
    void settled.then(() => {
      if (locks.get(id) === settled) locks.delete(id);
    });
    return run;
  }

  function assertCollectionId(id: unknown): asserts id is string {
    if (typeof id !== 'string' || !isCollectionId(id)) {
      throw new CollectionStoreError('NOT_FOUND', `No collection "${String(id)}": collection ids are lowercase slugs`);
    }
  }

  /** An item or thread id argument: missing or not a string is the caller's mistake. */
  function assertItemId(id: unknown, what: string): asserts id is string {
    if (typeof id !== 'string' || id.length === 0) {
      throw new CollectionStoreError('INVALID_INPUT', `${what} must be a non-empty string`);
    }
  }

  async function readText(id: string): Promise<string | null> {
    try {
      return await readFile(pathOf(id), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  function parseFor(
    id: string,
    text: string,
  ): { ok: true; collection: CollectionFile } | { ok: false; errors: string[] } {
    const result = parseCollectionFile(text);
    if (!result.ok) return result;
    if (result.collection.id !== id) {
      return {
        ok: false,
        errors: [`id: "${result.collection.id}" does not match the file name "${id}${FILE_SUFFIX}"`],
      };
    }
    return result;
  }

  async function load(id: string): Promise<{ text: string; collection: CollectionFile }> {
    const loaded = await loadIfExists(id);
    if (!loaded) throw new CollectionStoreError('NOT_FOUND', `No collection "${id}"`);
    return loaded;
  }

  /** `undefined` when there is no file; an invalid file still throws. */
  async function loadIfExists(id: string): Promise<{ text: string; collection: CollectionFile } | undefined> {
    assertCollectionId(id);
    const text = await readText(id);
    if (text === null) return undefined;
    const result = parseFor(id, text);
    if (!result.ok) {
      throw new CollectionStoreError(
        'INVALID_FILE',
        `Collection file ${id}${FILE_SUFFIX} is invalid and was not changed`,
        result.errors,
      );
    }
    return { text, collection: result.collection };
  }

  /** Before a message's images are written: there is a collection to write them for. */
  async function loadExisting(id: string): Promise<CollectionFile> {
    return (await load(id)).collection;
  }

  async function writeAtomic(id: string, text: string, { exclusive = false } = {}) {
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${id}${FILE_SUFFIX}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
    await writeFile(tmp, text, 'utf8');
    try {
      if (exclusive) {
        // link() fails if the target exists, so a concurrent create is never overwritten.
        await link(tmp, pathOf(id));
        // Then give the file its own inode: on macOS, fs.watch (here and in Storybook's index
        // watcher) never reports deleting a file that was created as a hard link.
        await writeAtomic(id, text);
      } else {
        await rename(tmp, pathOf(id));
      }
    } finally {
      await rm(tmp, { force: true });
    }
  }

  /**
   * Applies `change` to the current file and writes the result, re-running it if the file changed
   * while it was being computed. With `createMissing`, a collection that does not exist starts from
   * what it returns and is created, changed, in the same write.
   */
  function mutate<R>(
    collectionId: string,
    change: (collection: CollectionFile) => { collection: CollectionFile; result: R; unchanged?: boolean },
    createMissing?: () => CollectionFile,
  ): Promise<{ collection: CollectionFile; result: R }> {
    assertCollectionId(collectionId);
    return withLock(collectionId, async () => {
      for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
        const existing = createMissing ? await loadIfExists(collectionId) : await load(collectionId);
        const text = existing?.text ?? null;
        const collection = existing?.collection ?? createMissing!();
        const changed = applyChange(change, structuredClone(collection));
        // Nothing to change: no write, no event, `updatedAt` stays.
        if (changed.unchanged) return { collection, result: changed.result };
        const next = finalize({ ...changed.collection, updatedAt: now().toISOString() });
        const nextText = serializeCollectionFile(next);
        await options.beforeCommit?.(collectionId);
        if ((await readText(collectionId)) !== text) continue; // someone else wrote; redo on their version
        try {
          await writeAtomic(collectionId, nextText, { exclusive: text === null });
        } catch (error) {
          if (text === null && (error as NodeJS.ErrnoException).code === 'EEXIST') continue; // just created elsewhere
          throw error;
        }
        known.set(collectionId, nextText);
        emit({ type: 'changed', id: collectionId, collection: next, source: 'store' });
        return { collection: next, result: changed.result };
      }
      throw new CollectionStoreError(
        'CONFLICT',
        `Collection "${collectionId}" kept changing on disk; nothing was written`,
      );
    });
  }

  /** A message's images, checked; nothing is written yet. */
  function decodeImages(images: ImageInput[] | undefined): DecodedImage[] {
    return (images ?? []).map((input, index) => {
      const decoded = decodeImage(input);
      if (typeof decoded === 'string')
        throw new CollectionStoreError('INVALID_INPUT', 'Invalid image', [`images.${index}: ${decoded}`]);
      return decoded;
    });
  }

  /** Saves a message's images before the message, so no reader sees one whose file is not there. */
  async function saveImages(collectionId: string, images: DecodedImage[]): Promise<{ images?: CommentImage[] }> {
    if (!images.length) return {};
    await writeImages(dir, collectionId, images);
    return { images: images.map(({ image }) => image) };
  }

  /** After a message with images was saved: a good time to drop files nothing uses any more. */
  function prune(collection: CollectionFile, images: DecodedImage[]) {
    if (!images.length) return;
    void withLock(collection.id, async () => pruneImages(dir, (await load(collection.id)).collection)).catch(() => {});
  }

  function newThread({ author, body, anchor, images }: Pick<Thread, 'author' | 'body' | 'anchor' | 'images'>): Thread {
    return {
      id: createId('thread'),
      author,
      body,
      ...(images ? { images } : {}),
      status: 'open',
      anchor,
      createdAt: now().toISOString(),
      replies: [],
    };
  }

  /** Runs a change, turning the edit helpers' errors into store errors. */
  function applyChange<T>(change: (collection: CollectionFile) => T, collection: CollectionFile): T {
    try {
      return change(collection);
    } catch (error) {
      if (error instanceof CollectionEditError) throw new CollectionStoreError(error.code, error.message);
      throw error;
    }
  }

  /** Validates a changed collection; failures are the caller's fault, so they are `INVALID_INPUT`. */
  function finalize(collection: CollectionFile): CollectionFile {
    const result = validateCollectionFile(collection);
    if (!result.ok)
      throw new CollectionStoreError('INVALID_INPUT', 'The change would make the collection invalid', result.errors);
    return result.collection;
  }

  function parseInput<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    throw new CollectionStoreError(
      'INVALID_INPUT',
      `Invalid ${what}`,
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }

  function findIndex<T extends { id: string }>(items: T[], id: string, what: string, collectionId: string): number {
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) throw new CollectionStoreError('NOT_FOUND', `No ${what} "${id}" in collection "${collectionId}"`);
    return index;
  }

  /** The thread's first message (its own id) or one of its replies, which `author` must have written. */
  function ownMessage(thread: Thread, messageId: string, author: Author, collectionId: string): Thread | Reply {
    const message =
      messageId === thread.id ? thread : thread.replies[findIndex(thread.replies, messageId, 'message', collectionId)]!;
    if (message.author !== author)
      throw new CollectionStoreError('INVALID_INPUT', `Message "${messageId}" was not written by the ${author}`);
    return message;
  }

  function summarize(collection: CollectionFile): CollectionSummary {
    return {
      id: collection.id,
      name: collection.name,
      createdAt: collection.createdAt,
      updatedAt: collection.updatedAt,
      view: collection.view,
      itemCount: collection.items.length,
      threadCount: collection.threads.length,
      openThreadCount: collection.threads.filter((thread) => thread.status === 'open').length,
    };
  }

  /** Every collection in the directory, sorted by name then id, and the files that are not valid ones. */
  async function readAll(): Promise<{ collections: CollectionFile[]; invalid: InvalidCollection[] }> {
    let files: string[];
    try {
      files = await readdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { collections: [], invalid: [] };
      throw error;
    }
    const listing: { collections: CollectionFile[]; invalid: InvalidCollection[] } = { collections: [], invalid: [] };
    for (const file of files.filter((name) => name.endsWith(FILE_SUFFIX) && !name.startsWith('.')).sort()) {
      const id = file.slice(0, -FILE_SUFFIX.length);
      const invalid = (errors: string[]): InvalidCollection => ({ id, file, errors });
      if (!isCollectionId(id)) {
        listing.invalid.push(
          invalid([`file name: "${id}" is not a collection id (a lowercase slug such as "design-review")`]),
        );
        continue;
      }
      const text = await readText(id);
      if (text === null) continue; // deleted while listing
      const result = parseFor(id, text);
      if (result.ok) listing.collections.push(result.collection);
      else listing.invalid.push(invalid(result.errors));
    }
    listing.collections.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return listing;
  }

  async function checkFile(id: string) {
    const text = await readText(id);
    if (text === known.get(id)) return;
    if (text === null) {
      known.set(id, null);
      emit({ type: 'deleted', id, source: 'external' });
      return;
    }
    const result = parseFor(id, text);
    if (!result.ok) {
      // An editor saving in place truncates the file, then writes it, so a read in between sees it
      // empty or cut off. Report it invalid only once it has read the same for INVALID_SETTLE_MS,
      // timed from the first read: further events for the file (attributes, repeats) don't shorten it.
      const seen = unsettled.get(id);
      if (seen?.text !== text) {
        unsettled.set(id, { text, since: Date.now() });
        scheduleCheck(id, INVALID_SETTLE_MS);
        return;
      }
      const remaining = seen.since + INVALID_SETTLE_MS - Date.now();
      if (remaining > 0) {
        scheduleCheck(id, remaining);
        return;
      }
    }
    unsettled.delete(id);
    known.set(id, text);
    emit(
      result.ok
        ? { type: 'changed', id, collection: result.collection, source: 'external' }
        : { type: 'invalid', id, errors: result.errors, source: 'external' },
    );
  }

  function scheduleCheck(id: string, delayMs = debounceMs) {
    if (!watcher) return; // e.g. scheduleAll's readdir finished after close()
    clearTimeout(timers.get(id));
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        void withLock(id, () => checkFile(id)).catch((error) =>
          console.error(`[addon-colab] could not read collection file ${id}${FILE_SUFFIX}`, error),
        );
      }, delayMs),
    );
  }

  /**
   * Waits until the watcher reports events. On macOS, fs.watch returns before its FSEvents stream
   * has started, and anything written in between is never reported, so an edit made right after
   * `watch()` resolved could be missed. Touches a probe file (ignored like the temp files) until
   * any event arrives; gives up quietly after `WATCH_READY_LIMIT_MS`.
   */
  async function untilWatcherReports(current: FSWatcher) {
    let reported = false;
    const firstEvent = new Promise<void>((resolve) => {
      onWatcherEvent = () => {
        reported = true;
        resolve();
      };
    });
    const probe = join(dir, `.colab-watch-probe.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
    try {
      for (let waited = 0; !reported && watcher === current && waited < WATCH_READY_LIMIT_MS; ) {
        const wrote = await writeFile(probe, String(waited), 'utf8').then(
          () => true,
          () => false,
        );
        if (!wrote) break; // a directory we cannot write to can still be watched; just stop probing
        await Promise.race([firstEvent, new Promise((r) => setTimeout(r, WATCH_PROBE_INTERVAL_MS))]);
        waited += WATCH_PROBE_INTERVAL_MS;
      }
    } finally {
      onWatcherEvent = undefined;
      await rm(probe, { force: true });
    }
  }

  async function scheduleAll() {
    const names = new Set(known.keys());
    for (const file of await readdir(dir).catch(() => [] as string[])) {
      if (isCollectionFileName(file)) names.add(file.slice(0, -FILE_SUFFIX.length));
    }
    names.forEach((id) => scheduleCheck(id));
  }

  const store: CollectionStore = {
    dir,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async watch() {
      if (watcher) return;
      await mkdir(dir, { recursive: true });
      // Record what is on disk now so the first event for a file is compared with real contents.
      for (const file of await readdir(dir)) {
        if (!isCollectionFileName(file)) continue;
        const id = file.slice(0, -FILE_SUFFIX.length);
        if (!known.has(id)) known.set(id, await readText(id));
      }
      const current = watchDirectory(dir, (_event, file) => {
        onWatcherEvent?.();
        if (file == null) void scheduleAll();
        else if (isCollectionFileName(file.toString())) scheduleCheck(file.toString().slice(0, -FILE_SUFFIX.length));
      });
      watcher = current;
      current.on('error', (error) => console.error('[addon-colab] collection directory watcher failed', error));
      await untilWatcherReports(current);
    },

    async close() {
      watcher?.close();
      watcher = undefined;
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      unsettled.clear();
    },

    async list() {
      const { collections, invalid } = await readAll();
      return { collections: collections.map(summarize), invalid };
    },

    async get({ id }) {
      return (await load(id)).collection;
    },

    async findStory({ storyId }) {
      const id = parseInput(storyItemSchema.shape.storyId, storyId, 'storyId');
      const { collections } = await readAll();
      return {
        collections: collections.flatMap((collection) => storyInCollection(collection, id) ?? []),
      };
    },

    async create({ name, id, description, view, viewport }) {
      const cleanName = parseInput(collectionNameSchema, name, 'collection name');
      const cleanDescription = parseInput(
        collectionDescriptionSchema.optional(),
        description,
        'collection description',
      );
      const cleanView = parseInput(collectionViewSchema.optional(), view, 'collection view');
      const cleanViewport = parseInput(viewportChoiceSchema.optional(), viewport, 'viewport');
      if (id !== undefined && (typeof id !== 'string' || !isCollectionId(id))) {
        throw new CollectionStoreError(
          'INVALID_INPUT',
          `Invalid collection id ${JSON.stringify(id) ?? String(id)}: use a lowercase slug such as "design-review"`,
        );
      }
      const base = id ?? (collectionIdFromName(cleanName) || 'collection');
      for (let n = 1; n < 1000; n++) {
        const candidate = n === 1 ? base : `${base}-${n}`;
        const collection = createCollectionFile({
          id: candidate,
          name: cleanName,
          description: cleanDescription,
          view: cleanView,
          viewport: cleanViewport,
          now: now(),
        });
        const text = serializeCollectionFile(collection);
        const created = await withLock(candidate, async () => {
          try {
            await writeAtomic(candidate, text, { exclusive: true });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
            throw error;
          }
          known.set(candidate, text);
          emit({ type: 'changed', id: candidate, collection: collection, source: 'store' });
          return true;
        });
        if (created) return collection;
        if (id !== undefined)
          throw new CollectionStoreError('ALREADY_EXISTS', `A collection with id "${id}" already exists`);
      }
      throw new CollectionStoreError('ALREADY_EXISTS', `Too many collections named like "${base}"`);
    },

    async rename({ id, name }) {
      const cleanName = parseInput(collectionNameSchema, name, 'collection name');
      return (
        await mutate(id, (collection) => ({
          collection: { ...collection, name: cleanName },
          result: null,
          unchanged: collection.name === cleanName,
        }))
      ).collection;
    },

    async setDescription({ id, description }) {
      const input = parseInput(z.string().max(MAX_DESCRIPTION_INPUT).nullable(), description, 'collection description');
      return (
        await mutate(id, (collection) => {
          const next = setCollectionDescription(collection, input);
          return { collection: next, result: null, unchanged: next.description === collection.description };
        })
      ).collection;
    },

    async setView({ id, view, arrange, order }) {
      const input = parseInput(collectionViewSchema, view, 'collection view');
      const clear = parseInput(z.boolean().optional(), arrange, 'arrange');
      const ids = parseInput(z.array(z.string()).max(MAX_ITEMS).optional(), order, 'order');
      return (
        await mutate(id, (collection) => {
          const next = clear ? arrangeCollection(collection, input, ids) : setCollectionView(collection, input);
          const sameOrder = next.items.every((item, index) => item.id === collection.items[index]!.id);
          return {
            collection: next,
            result: null,
            unchanged:
              collection.view === input && sameOrder && !(clear && collection.items.some((item) => item.position)),
          };
        })
      ).collection;
    },

    async setViewport({ id, viewport, applyToAll }) {
      const input = parseInput(viewportChoiceSchema.nullable(), viewport, 'viewport');
      const all = parseInput(z.boolean().optional(), applyToAll, 'applyToAll');
      return (
        await mutate(id, (collection) => {
          const set = setCollectionViewport(collection, input);
          const next = all ? clearStoryItemViewports(set) : set;
          return {
            collection: next,
            result: null,
            unchanged: sameViewport(collection.viewport, input ?? undefined) && next.items === collection.items,
          };
        })
      ).collection;
    },

    async delete({ id }) {
      assertCollectionId(id);
      return withLock(id, async () => {
        try {
          await rm(pathOf(id));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            throw new CollectionStoreError('NOT_FOUND', `No collection "${id}"`);
          throw error;
        }
        await removeImages(dir, id).catch((error) =>
          console.error(`[addon-colab] could not delete the images of collection "${id}"`, error),
        );
        known.set(id, null);
        emit({ type: 'deleted', id, source: 'store' });
        return { id };
      });
    },

    async addItems({ collectionId, items, index, sections }) {
      const inputs = parseInput(z.array(itemInputSchema).min(1).max(MAX_ITEMS), items, 'items');
      const at = index === undefined ? undefined : parseInput(indexSchema, index, 'index');
      const named = parseInput(sectionsSchema, sections, 'sections');
      const { collection, result } = await mutate(collectionId, (current) => {
        const added = addStoryItems(current, inputs, at, named);
        return { collection: added.collection, result: added.items };
      });
      return { collection: collection, items: result };
    },

    async removeItem({ collectionId, itemId }) {
      assertItemId(itemId, 'itemId');
      const { collection, result } = await mutate(collectionId, (current) => {
        const removed = removeStoryItem(current, itemId);
        const { item, index, section } = removed;
        return { collection: removed.collection, result: { item, index, ...(section ? { section } : {}) } };
      });
      return { collection: collection, ...result };
    },

    async restoreItem({ collectionId, item, index, section }) {
      const input = parseInput(storyItemSchema, item, 'item');
      const at = index === undefined ? undefined : parseInput(indexSchema, index, 'index');
      const home = parseInput(storySectionSchema.optional(), section, 'section');
      const { collection, result } = await mutate(collectionId, (current) => {
        const kept = [...(current.sections ?? []), ...(home ? [home] : [])];
        const restored = kept.some((entry) => entry.id === input.sectionId)
          ? input
          : { ...input, sectionId: undefined };
        const added = addStoryItems(current, [restored], at, home ? [home] : []);
        return { collection: added.collection, result: added.items[0]! };
      });
      return { collection, item: result };
    },

    async moveItem({ collectionId, itemId, index }) {
      assertItemId(itemId, 'itemId');
      const to = parseInput(indexSchema, index, 'index');
      // Decided under the collection lock, so a move to where the item already is never writes.
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = moveStoryItem(current, itemId, to);
        const item = next.items.find((i) => i.id === itemId)!;
        const unchanged = next.items.every((i, n) => i.id === current.items[n]!.id);
        return { collection: next, result: item, unchanged };
      });
      return { collection: collection, item: result };
    },

    async reorderItems({ collectionId, itemIds }) {
      const order = parseInput(z.array(z.string()).min(1).max(MAX_ITEMS), itemIds, 'itemIds');
      for (const itemId of order) assertItemId(itemId, 'itemIds');
      // Decided under the collection lock, so an order that is already right never writes.
      const { collection } = await mutate(collectionId, (current) => {
        const next = reorderStoryItems(current, order);
        const unchanged = next.items.every((i, n) => i.id === current.items[n]!.id);
        return { collection: next, result: null, unchanged };
      });
      return { collection: collection };
    },

    async setItemName({ collectionId, itemId, name }) {
      assertItemId(itemId, 'itemId');
      const input = parseInput(z.string().max(MAX_NOTE_INPUT).nullable(), name, 'name');
      if (input !== null && input.trim()) parseInput(itemNameSchema, input, 'name');
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = setStoryItemName(current, itemId, input);
        const item = next.items.find((i) => i.id === itemId)!;
        const before = current.items.find((i) => i.id === itemId)!;
        return { collection: next, result: item, unchanged: before.name === item.name };
      });
      return { collection, item: result };
    },

    async setItemNote({ collectionId, itemId, note }) {
      assertItemId(itemId, 'itemId');
      const input = parseInput(z.string().max(MAX_NOTE_INPUT).nullable(), note, 'note');
      if (input !== null && input.trim()) parseInput(itemNoteSchema, input, 'note');
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = setStoryItemNote(current, itemId, input);
        const item = next.items.find((i) => i.id === itemId)!;
        const before = current.items.find((i) => i.id === itemId)!;
        return { collection: next, result: item, unchanged: before.note === item.note };
      });
      return { collection: collection, item: result };
    },

    async setItemViewport({ collectionId, itemId, viewport }) {
      assertItemId(itemId, 'itemId');
      const input = parseInput(viewportChoiceSchema.nullable(), viewport, 'viewport');
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = setStoryItemViewport(current, itemId, input);
        const item = next.items.find((i) => i.id === itemId)!;
        const before = current.items.find((i) => i.id === itemId)!;
        return { collection: next, result: item, unchanged: sameViewport(before.viewport, item.viewport) };
      });
      return { collection: collection, item: result };
    },

    async setItemHeight({ collectionId, itemId, height }) {
      assertItemId(itemId, 'itemId');
      const input = parseInput(storyItemSchema.shape.height.unwrap().nullable(), height, 'height');
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = setStoryItemHeight(current, itemId, input);
        const item = next.items.find((i) => i.id === itemId)!;
        const before = current.items.find((i) => i.id === itemId)!;
        return { collection: next, result: item, unchanged: before.height === item.height };
      });
      return { collection, item: result };
    },

    async setItemPositions({ collectionId, positions }) {
      const input = parseInput(
        z
          .array(z.strictObject({ itemId: z.string(), position: positionSchema.nullable() }))
          .min(1)
          .max(MAX_ITEMS),
        positions,
        'positions',
      );
      const wanted = new Map<string, Position | null>();
      for (const { itemId, position } of input) {
        assertItemId(itemId, 'itemId');
        wanted.set(itemId, position);
      }
      // Decided under the collection lock, so positions that are already right never write.
      const { collection, result } = await mutate(collectionId, (current) => {
        const next = setStoryItemPositions(current, wanted);
        const changed = next.items.filter((item, n) => !samePosition(item.position, current.items[n]!.position));
        const items = next.items.filter((item) => wanted.has(item.id));
        return { collection: next, result: items, unchanged: changed.length === 0 };
      });
      return { collection, items: result };
    },

    async setSections({ collectionId, sections, items }) {
      const named = parseInput(sectionsSchema, sections, 'sections');
      const moves = parseInput(
        z
          .array(z.strictObject({ itemId: z.string(), sectionId: z.string().nullable() }))
          .max(MAX_ITEMS)
          .optional(),
        items,
        'items',
      );
      for (const { itemId } of moves ?? []) assertItemId(itemId, 'itemId');
      // Decided under the collection lock, so sections that are already right never write.
      const { collection } = await mutate(collectionId, (current) => {
        const next = setStorySections(current, { sections: named, items: moves });
        const unchanged =
          JSON.stringify(next.sections) === JSON.stringify(current.sections) &&
          next.items.every((item, n) => item.sectionId === current.items[n]!.sectionId);
        return { collection: next, result: null, unchanged };
      });
      return { collection };
    },

    async addThread({ collectionId, thread }) {
      const { images, ...input } = parseInput(threadInputSchema, thread, 'thread');
      const files = decodeImages(images);
      if (files.length) await loadExisting(collectionId);
      const saved = await saveImages(collectionId, files);
      const { collection, result } = await mutate(collectionId, (current) => {
        const added = newThread({ ...input, ...saved });
        return { collection: { ...current, threads: [...current.threads, added] }, result: added };
      });
      prune(collection, files);
      return { collection: collection, thread: result };
    },

    async addInboxThread({ thread }) {
      // The item is only known under the lock; a stand-in id lets the ordinary schema check the rest.
      const anchor = { ...thread?.anchor, itemId: 'pending' };
      const { images, ...input } = parseInput(threadInputSchema, { ...thread, anchor }, 'thread');
      const storyId = anchoredStoryId(input.anchor);
      if (input.anchor.type === 'collection' || storyId === undefined) {
        throw new CollectionStoreError('INVALID_INPUT', 'Invalid thread', [
          'anchor.type: an Inbox thread must be about a story or an element in one',
        ]);
      }
      const storyAnchor = input.anchor;
      const files = decodeImages(images);
      const saved = await saveImages(INBOX_COLLECTION_ID, files);
      const { collection, result } = await mutate(
        INBOX_COLLECTION_ID,
        (current) => {
          const present = current.items.find((item) => isLocalItem(item) && item.storyId === storyId);
          const withStory = present ? current : addStoryItems(current, [{ storyId }]).collection;
          const item = present ?? withStory.items.at(-1)!;
          const added = newThread({ ...input, ...saved, anchor: { ...storyAnchor, itemId: item.id } });
          return {
            collection: { ...withStory, threads: [...withStory.threads, added] },
            result: { item, thread: added },
          };
        },
        () => createCollectionFile({ id: INBOX_COLLECTION_ID, name: INBOX_COLLECTION_NAME, now: now() }),
      );
      prune(collection, files);
      return { collection, ...result };
    },

    async addReply({ collectionId, threadId, replyId, reply }) {
      // A browser can lose the response after the write. Retrying that same buffer
      // reuses its id. Other callers can continue to let the store assign one.
      const id = parseInput(replyIdSchema, replyId, 'replyId');
      const { images, ...input } = parseInput(replyInputSchema, reply, 'reply');
      const files = decodeImages(images);
      if (files.length) findIndex((await loadExisting(collectionId)).threads, threadId, 'thread', collectionId);
      const saved = await saveImages(collectionId, files);
      const names = (list: CommentImage[] | undefined) => list?.map(({ file }) => file).join() ?? '';
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        const existing = id && target.replies.find((r) => r.id === id);
        if (existing) {
          if (
            existing.author !== input.author ||
            existing.body !== input.body ||
            names(existing.images) !== names(saved.images)
          )
            throw new CollectionStoreError('CONFLICT', 'This reply id already belongs to another message');
          return { collection: current, result: { thread: target, reply: existing }, unchanged: true };
        }
        const added = { id: id ?? createId('reply'), ...input, ...saved, createdAt: now().toISOString() };
        const updated = { ...target, replies: [...target.replies, added] };
        return {
          collection: { ...current, threads: current.threads.with(index, updated) },
          result: { thread: updated, reply: added },
        };
      });
      prune(collection, files);
      return { collection: collection, ...result };
    },

    async editMessage({ collectionId, threadId, messageId, author, body }) {
      const input = parseInput(replyInputSchema, { author, body }, 'message');
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        const message = ownMessage(target, messageId, input.author, collectionId);
        if (message.body === input.body) return { collection: current, result: target, unchanged: true };
        const change = { body: input.body, editedAt: now().toISOString() };
        const updated: Thread =
          message === target
            ? { ...target, ...change }
            : { ...target, replies: target.replies.map((r) => (r === message ? { ...r, ...change } : r)) };
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      return { collection, thread: result };
    },

    async deleteMessage({ collectionId, threadId, messageId, author }) {
      const by = parseInput(authorSchema, author, 'author');
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        const message = ownMessage(target, messageId, by, collectionId);
        if (message === target)
          return { collection: { ...current, threads: current.threads.toSpliced(index, 1) }, result: null };
        const updated: Thread = { ...target, replies: target.replies.filter((r) => r !== message) };
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      return { collection, thread: result };
    },

    async fillThreadTarget({ collectionId, threadId, facts }) {
      const input = parseInput(targetIdentitySchema, facts, 'facts');
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        const updated = fillThreadTarget(target, input);
        if (updated === target) return { collection: current, result: target, unchanged: true };
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      return { collection: collection, thread: result };
    },

    async repinThread({ collectionId, threadId, pin }) {
      const input = parseInput(repinSchema, pin, 'pin');
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const updated = repinThread(current.threads[index]!, input);
        if (!updated)
          throw new CollectionStoreError(
            'INVALID_INPUT',
            `Thread "${threadId}" can't be re-pinned there: only a thread about an element can be, to an element of the same story`,
          );
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      // What the old target matched says nothing about the new one.
      threadMatches.delete(matchKey(collectionId, threadId));
      return { collection, thread: result };
    },

    async resolveThread({ collectionId, threadId }) {
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        if (target.status === 'resolved') return { collection: current, result: target, unchanged: true };
        const updated = resolveThread(target, now());
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      return { collection: collection, thread: result };
    },

    async reopenThread({ collectionId, threadId }) {
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        const target = current.threads[index]!;
        if (target.status === 'open') return { collection: current, result: target, unchanged: true };
        const updated = reopenThread(target);
        return { collection: { ...current, threads: current.threads.with(index, updated) }, result: updated };
      });
      return { collection: collection, thread: result };
    },

    async deleteThread({ collectionId, threadId }) {
      const { collection, result } = await mutate(collectionId, (current) => {
        const index = findIndex(current.threads, threadId, 'thread', collectionId);
        return {
          collection: { ...current, threads: current.threads.toSpliced(index, 1) },
          result: current.threads[index]!,
        };
      });
      await touchImages(dir, collectionId, result);
      return { collection: collection };
    },

    async restoreThread({ collectionId, thread, index }) {
      const input = parseInput(threadSchema, thread, 'thread');
      const at = index === undefined ? undefined : parseInput(indexSchema, index, 'index');
      const { collection } = await mutate(collectionId, (current) => {
        if (current.threads.some((t) => t.id === input.id)) {
          throw new CollectionStoreError(
            'ALREADY_EXISTS',
            `Thread "${input.id}" is already in collection "${collectionId}"`,
          );
        }
        const position = Math.min(at ?? current.threads.length, current.threads.length);
        return { collection: { ...current, threads: current.threads.toSpliced(position, 0, input) }, result: null };
      });
      return { collection: collection, thread: input };
    },

    async reportThreadMatch({ collectionId, threadId, match }) {
      const ids = parseInput(
        z.object({ collectionId: z.string().min(1), threadId: z.string().min(1) }),
        { collectionId, threadId },
        'thread',
      );
      const input = parseInput(threadMatchSchema, match, 'match');
      const key = matchKey(ids.collectionId, ids.threadId);
      // Re-inserted so the map keeps the most recently reported threads when it is trimmed.
      threadMatches.delete(key);
      threadMatches.set(key, input);
      if (threadMatches.size > MAX_THREAD_MATCHES) threadMatches.delete(threadMatches.keys().next().value!);
      return { match: input };
    },

    image: (collectionId, file) => readImage(dir, collectionId, file),

    threadMatch(collectionId, threadId) {
      return threadMatches.get(matchKey(collectionId, threadId));
    },

    async reportViewportOptions({ options }) {
      const input = parseInput(viewportOptionsSchema, options, 'viewport options');
      reportedViewports = input.length ? input : undefined;
      return { count: input.length };
    },

    viewportOptions() {
      return reportedViewports
        ? { options: reportedViewports, known: true }
        : { options: DEFAULT_VIEWPORT_OPTIONS, known: false };
    },
  };

  return store;
}

/** `design-review.json`, not temp files (`.design-review.json.123.tmp`) or other files. */
function isCollectionFileName(file: string): boolean {
  return file.endsWith(FILE_SUFFIX) && !file.startsWith('.');
}
