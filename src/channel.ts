/**
 * The collection channel: event names and payload types shared by the storage server (preset),
 * the manager and the preview. Safe to import anywhere: no Node APIs and no runtime
 * dependencies beyond `./constants`.
 *
 * It follows the request/response pattern Storybook's own server channel features use
 * (`SAVE_STORY_REQUEST`/`SAVE_STORY_RESPONSE`, `experimental_requestResponse`): the browser emits
 * `CANVAS_REQUEST` with `{ id, payload }`, the server answers on `CANVAS_RESPONSE` with
 * `{ id, payload }`, and every client filters responses by `id`. The server also broadcasts
 * `CANVAS_CHANGED` whenever a collection changes, whoever changed it. Payloads are JSON strings so the
 * transport cannot change them; use `requestCanvas` and `onCanvasChanged` rather than raw events.
 */
import type { Channel } from 'storybook/internal/channels';

import type {
  CanvasFile,
  CanvasView,
  Reply,
  StoryItem,
  TargetIdentityFacts,
  Thread,
  ThreadMatch,
  ViewportChoice,
} from './canvas-file';
import { ADDON_ID } from './constants';
import type { ViewportOption } from './viewports';

/** Browser → server. Payload: `CanvasRequest`. Send with `requestCanvas`. */
export const CANVAS_REQUEST = `${ADDON_ID}/collection-request`;
/** Server → browser. Payload: `CanvasResponse`. */
export const CANVAS_RESPONSE = `${ADDON_ID}/collection-response`;
/** Server → browser, broadcast on every change. Payload: an encoded `CanvasChangeEvent`; subscribe with `onCanvasChanged`. */
export const CANVAS_CHANGED = `${ADDON_ID}/collection-changed`;

/** One row of the collection list. */
export interface CanvasSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  view: CanvasView;
  itemCount: number;
  threadCount: number;
  openThreadCount: number;
}

/** A file in the collection directory that could not be read as a collection. It is never overwritten. */
export interface InvalidCanvas {
  /** The file name without `.json`. Not necessarily a valid collection id. */
  id: string;
  /** File name inside the collection directory, e.g. `broken.json`. */
  file: string;
  errors: string[];
}

export interface CanvasListing {
  /** Sorted by name, then id. */
  collections: CanvasSummary[];
  invalid: InvalidCanvas[];
}

/** Who caused a change: this store (browser, MCP agent) or something else writing the file (a person, git). */
export type CanvasChangeSource = 'store' | 'external';

export type CanvasChangeEvent =
  /** Created or updated. */
  | { type: 'changed'; id: string; collection: CanvasFile; source: CanvasChangeSource }
  | { type: 'deleted'; id: string; source: CanvasChangeSource }
  /** The file was edited on disk and no longer validates. Only external edits can cause this. */
  | { type: 'invalid'; id: string; errors: string[]; source: 'external' };

/** A story to add. The store gives it an id. */
type StoryItemInput = Omit<StoryItem, 'id'>;
type ThreadInput = Pick<Thread, 'author' | 'body' | 'anchor'>;
type ReplyInput = Pick<Reply, 'author' | 'body'>;

/**
 * Every store operation: its arguments and its result. The store (`src/server/canvas-store.ts`)
 * implements one method per key with exactly this signature, and the channel forwards requests
 * to it unchanged, so the browser and in-process callers (MCP tools) share one API.
 *
 * Operations that would change nothing (moving an item to where it is, setting the view it already
 * has) answer without writing the file, so `updatedAt` stays and no change event is sent.
 */
export interface CanvasOperations {
  list: { args: void; result: CanvasListing };
  /** Version 1 files are returned upgraded; they are written as version 2 on their next change. */
  get: { args: { id: string }; result: CanvasFile };
  /**
   * `id` defaults to a slug of `name`, with `-2`, `-3`… appended if taken. An explicit `id` that is
   * taken fails. `view` defaults to `grid`.
   */
  create: {
    args: { name: string; id?: string; description?: string; view?: CanvasView; viewport?: ViewportChoice };
    result: CanvasFile;
  };
  /** Changes the display name only; the id and file name stay the same. */
  rename: { args: { id: string; name: string }; result: CanvasFile };
  /** `null` or blank text removes the description. */
  setDescription: { args: { id: string; description: string | null }; result: CanvasFile };
  setView: { args: { id: string; view: CanvasView }; result: CanvasFile };
  /**
   * The viewport for every story that has neither its own viewport nor a per-story one; `null` is
   * "Auto" (each view's default). Names are not checked against the project's list here.
   */
  setViewport: { args: { id: string; viewport: ViewportChoice | null }; result: CanvasFile };
  delete: { args: { id: string }; result: { id: string } };
  /**
   * Adds stories at `index` in the list (clamped; the end when absent), in the given order, in one
   * write. The same story may be added more than once. `items` in the result are the added ones.
   */
  addItems: {
    args: { collectionId: string; items: StoryItemInput[]; index?: number };
    result: { collection: CanvasFile; items: StoryItem[] };
  };
  /** Threads anchored to the item are kept; their anchors still name the story. `index` is where it was. */
  removeItem: {
    args: { collectionId: string; itemId: string };
    result: { collection: CanvasFile; item: StoryItem; index: number };
  };
  /**
   * Puts a removed item back with the same id (undo of `removeItem`), at `index` in the list
   * (clamped; the end when absent). Fails with `ALREADY_EXISTS` when the id is in the collection.
   */
  restoreItem: {
    args: { collectionId: string; item: StoryItem; index?: number };
    result: { collection: CanvasFile; item: StoryItem };
  };
  /** Moves an item to `index` in the list (clamped), shifting the others. */
  moveItem: {
    args: { collectionId: string; itemId: string; index: number };
    result: { collection: CanvasFile; item: StoryItem };
  };
  /** `null` or blank text removes the note. */
  setItemNote: {
    args: { collectionId: string; itemId: string; note: string | null };
    result: { collection: CanvasFile; item: StoryItem };
  };
  /** One story's viewport, ahead of its own and the collection's; `null` goes back to its default. */
  setItemViewport: {
    args: { collectionId: string; itemId: string; viewport: ViewportChoice | null };
    result: { collection: CanvasFile; item: StoryItem };
  };
  addThread: {
    args: { collectionId: string; thread: ThreadInput };
    result: { collection: CanvasFile; thread: Thread };
  };
  addReply: {
    args: { collectionId: string; threadId: string; reply: ReplyInput };
    result: { collection: CanvasFile; thread: Thread; reply: Reply };
  };
  /**
   * Fills in an element thread's target that came with a selector only (an agent's start_thread):
   * the page found its element and says what it is (html, text, role, name, look-alikes). Writes
   * nothing when the target already has those facts, so a fill never overwrites one.
   */
  fillThreadTarget: {
    args: { collectionId: string; threadId: string; facts: TargetIdentityFacts };
    result: { collection: CanvasFile; thread: Thread };
  };
  /**
   * The page says what an element thread's target matched when it placed the pin (see
   * `ThreadMatch`), so the agent tools can tell an agent its selector matched several elements or
   * none. Kept in the dev server's memory only; the latest report wins. Writes nothing to the file.
   */
  reportThreadMatch: {
    args: { collectionId: string; threadId: string; match: ThreadMatch };
    result: { match: ThreadMatch };
  };
  resolveThread: {
    args: { collectionId: string; threadId: string };
    result: { collection: CanvasFile; thread: Thread };
  };
  reopenThread: {
    args: { collectionId: string; threadId: string };
    result: { collection: CanvasFile; thread: Thread };
  };
  deleteThread: { args: { collectionId: string; threadId: string }; result: { collection: CanvasFile } };
  /**
   * Puts a deleted thread back with the same id, replies, status and timestamps (undo of
   * `deleteThread`), at `index` in `threads` (clamped; the end when absent). Fails with
   * `ALREADY_EXISTS` when the id is in the collection.
   */
  restoreThread: {
    args: { collectionId: string; thread: Thread; index?: number };
    result: { collection: CanvasFile; thread: Thread };
  };
  /**
   * The page says which viewports the project's Storybook offers (its `parameters.viewport.options`,
   * or Storybook's defaults), so the agent tools can check viewport names. Kept in the dev server's
   * memory only; the latest report wins. An empty list forgets it.
   */
  reportViewportOptions: { args: { options: ViewportOption[] }; result: { count: number } };
}

export type CanvasOperation = keyof CanvasOperations;
export type CanvasOperationArgs<Op extends CanvasOperation> = CanvasOperations[Op]['args'];
export type CanvasOperationResult<Op extends CanvasOperation> = CanvasOperations[Op]['result'];

export const CANVAS_OPERATIONS = [
  'list',
  'get',
  'create',
  'rename',
  'setDescription',
  'setView',
  'setViewport',
  'delete',
  'addItems',
  'removeItem',
  'restoreItem',
  'moveItem',
  'setItemNote',
  'setItemViewport',
  'addThread',
  'addReply',
  'fillThreadTarget',
  'reportThreadMatch',
  'resolveThread',
  'reopenThread',
  'deleteThread',
  'restoreThread',
  'reportViewportOptions',
] as const satisfies readonly CanvasOperation[];

/**
 * Why an operation failed.
 * - `NOT_FOUND`: no such collection, story item or thread.
 * - `ALREADY_EXISTS`: `create` with an explicit id that is taken, or a restore of an id that is in the collection.
 * - `INVALID_INPUT`: the arguments are malformed or would produce an invalid collection; `errors` says why.
 * - `INVALID_FILE`: the collection file on disk does not validate; it is left untouched.
 * - `CONFLICT`: the file kept changing under the store; nothing was written.
 * - `UNKNOWN_OPERATION`: the channel received an operation name that is not in `CANVAS_OPERATIONS`.
 * - `INTERNAL`: an unexpected server error, or a response the helper could not decode.
 */
export type CanvasErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'INVALID_INPUT'
  | 'INVALID_FILE'
  | 'CONFLICT'
  | 'UNKNOWN_OPERATION'
  | 'INTERNAL';

/**
 * What travels on the channel. Everything except the request `id` is a JSON string (see
 * `encodeCanvasMessage`), so the transport's serialiser cannot alter it: Storybook's WebSocket
 * transport (telejson) turns any string that looks like an ISO timestamp into a `Date`, in both
 * directions, and limits nesting depth. A JSON string is opaque to it.
 *
 * Browser → server on `CANVAS_REQUEST`. `payload` encodes `CanvasRequestBody`.
 */
export interface CanvasRequest {
  id: string;
  payload: string;
}

export interface CanvasRequestBody<Op extends CanvasOperation = CanvasOperation> {
  op: Op;
  args: CanvasOperationArgs<Op>;
}

/** Server → browser on `CANVAS_RESPONSE`. `payload` encodes `CanvasResponseBody`. */
export interface CanvasResponse {
  id: string;
  payload: string;
}

export type CanvasResponseBody<Op extends CanvasOperation = CanvasOperation> =
  | { success: true; result: CanvasOperationResult<Op> }
  | { success: false; error: string; code: CanvasErrorCode; errors?: string[] };

/** Server → browser on `CANVAS_CHANGED`: an encoded `CanvasChangeEvent`. Decode with `onCanvasChanged`. */
export type CanvasChangedMessage = string;

/** Encodes a channel payload. JSON keeps strings as strings and has no depth limit. */
export function encodeCanvasMessage(value: unknown): string {
  return JSON.stringify(value === undefined ? null : value);
}

/** Decodes a channel payload; `undefined` if it is not an encoded payload. */
export function decodeCanvasMessage<T>(data: unknown): T | undefined {
  if (typeof data !== 'string') return undefined;
  try {
    return JSON.parse(data) as T;
  } catch {
    return undefined;
  }
}

/** The part of a Storybook channel this module needs; manager, preview and server channels all fit. */
export type ChannelLike = Pick<Channel, 'emit' | 'on' | 'off'>;

/** Rejection from `requestCanvas`: the server's message plus a `code` to branch on. */
export class CanvasRequestError extends Error {
  readonly code: CanvasErrorCode | 'TIMEOUT';
  readonly errors: string[];

  constructor(message: string, code: CanvasErrorCode | 'TIMEOUT', errors: string[] = []) {
    super(message);
    this.name = 'CanvasRequestError';
    this.code = code;
    this.errors = errors;
  }
}

/**
 * Runs a store operation on the server and resolves with its result. Works with the manager channel
 * (`addons.getChannel()` from `storybook/manager-api`) and the preview channel (`addons.getChannel()`
 * from `storybook/preview-api`); mirrors `experimental_requestResponse`, which only exists in the manager.
 */
export function requestCanvas<Op extends CanvasOperation>(
  channel: ChannelLike,
  op: Op,
  ...[args, options]: CanvasOperationArgs<Op> extends void
    ? [args?: undefined, options?: { timeout?: number }]
    : [args: CanvasOperationArgs<Op>, options?: { timeout?: number }]
): Promise<CanvasOperationResult<Op>> {
  const timeout = options?.timeout ?? 5000;
  const body: CanvasRequestBody<Op> = { op, args: args as CanvasOperationArgs<Op> };
  const request: CanvasRequest = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    payload: encodeCanvasMessage(body),
  };
  return new Promise((resolve, reject) => {
    const onResponse = (response: CanvasResponse) => {
      if (response?.id !== request.id) return;
      clearTimeout(timer);
      channel.off(CANVAS_RESPONSE, onResponse);
      const decoded = decodeCanvasMessage<CanvasResponseBody<Op>>(response.payload);
      if (!decoded || typeof decoded !== 'object') {
        reject(new CanvasRequestError(`Unreadable response from the collection server (${op})`, 'INTERNAL'));
      } else if (decoded.success) {
        resolve(decoded.result);
      } else {
        reject(new CanvasRequestError(decoded.error, decoded.code, decoded.errors));
      }
    };
    const timer = setTimeout(() => {
      channel.off(CANVAS_RESPONSE, onResponse);
      reject(new CanvasRequestError(`Timed out waiting for the collection server (${op})`, 'TIMEOUT'));
    }, timeout);
    channel.on(CANVAS_RESPONSE, onResponse);
    channel.emit(CANVAS_REQUEST, request);
  });
}

/**
 * Calls `listener` with every `CanvasChangeEvent` the server broadcasts, decoded. Returns a function
 * that unsubscribes. Use this instead of listening to `CANVAS_CHANGED` directly.
 */
export function onCanvasChanged(channel: ChannelLike, listener: (event: CanvasChangeEvent) => void): () => void {
  const handler = (message: CanvasChangedMessage) => {
    const event = decodeCanvasMessage<CanvasChangeEvent>(message);
    if (event && typeof event === 'object') listener(event);
  };
  channel.on(CANVAS_CHANGED, handler);
  return () => channel.off(CANVAS_CHANGED, handler);
}
