/**
 * A channel for the collection page that keeps one collection in memory: the unsaved collection of a
 * "View modes" page (`src/modes-view.ts`). The page is the ordinary collection page; only its channel
 * differs.
 *
 * Requests for the draft (`id` or `collectionId` is the draft's id) are answered here with the same
 * pure edits the store makes (`src/collection-file.ts`), followed by a change event, as the store
 * does, so the page's optimistic updates settle the usual way. Nothing reaches the collection server
 * or the disk. Threads are refused: a conversation on a page that disappears when you leave it would be
 * lost, so the page says to save the view first. Every other request and event (reports for the agent
 * tools, SELECT_STORY, the canvas-view message) goes to the real channel unchanged.
 */
import {
  COLLECTION_CHANGED,
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  type CollectionChangeEvent,
  type CollectionErrorCode,
  type CollectionOperation,
  type CollectionRequest,
  type CollectionRequestBody,
  type CollectionResponse,
  type CollectionResponseBody,
  decodeCollectionMessage,
  encodeCollectionMessage,
  requestCollection,
} from '../../channel';
import {
  type CollectionFile,
  CollectionEditError,
  type Position,
  type StoryItem,
  addStoryItems,
  arrangeCollection,
  clearStoryItemViewports,
  moveStoryItem,
  removeStoryItem,
  setCollectionDescription,
  setCollectionView,
  setCollectionViewport,
  setStoryItemModes,
  setStoryItemNote,
  setStoryItemPositions,
  setStoryItemViewport,
  validateCollectionFile,
} from '../../collection-file';

/** What the page sees when it tries to comment on an unsaved view. */
export const DRAFT_THREADS_MESSAGE = 'Save this view as a collection to comment on it.';

const THREAD_OPERATIONS: ReadonlySet<CollectionOperation> = new Set([
  'addThread',
  'addReply',
  'fillThreadTarget',
  'resolveThread',
  'reopenThread',
  'deleteThread',
  'restoreThread',
]);

class DraftError extends Error {
  constructor(
    readonly code: CollectionErrorCode,
    message: string,
    readonly errors: string[] = [],
  ) {
    super(message);
  }
}

type Args = Record<string, unknown>;
type Outcome = { collection?: CollectionFile; result: unknown };

function item(collection: CollectionFile, itemId: unknown): StoryItem {
  const found = collection.items.find((entry) => entry.id === itemId);
  if (!found) throw new DraftError('NOT_FOUND', `No story item "${String(itemId)}" in this view`);
  return found;
}

/** The draft after one operation, and the operation's result (shaped like the store's). */
function applyOperation(current: CollectionFile, op: CollectionOperation, args: Args): Outcome {
  const withItem = (next: CollectionFile) => ({
    collection: next,
    result: { collection: next, item: item(next, args.itemId) },
  });
  switch (op) {
    case 'get':
      return { result: current };
    case 'rename': {
      const next = { ...current, name: String(args.name ?? '').trim() };
      return { collection: next, result: next };
    }
    case 'setDescription': {
      const next = setCollectionDescription(current, (args.description as string | null) ?? null);
      return { collection: next, result: next };
    }
    case 'setView': {
      // Arrange (`arrange: true`): the list in the given order, every position cleared, as the store does.
      const view = args.view as CollectionFile['view'];
      const next = args.arrange
        ? arrangeCollection(current, view, args.order as string[] | undefined)
        : setCollectionView(current, view);
      return { collection: next, result: next };
    }
    case 'setViewport': {
      const set = setCollectionViewport(current, (args.viewport as CollectionFile['viewport']) ?? null);
      const next = args.applyToAll ? clearStoryItemViewports(set) : set;
      return { collection: next, result: next };
    }
    case 'addItems': {
      const added = addStoryItems(current, args.items as Omit<StoryItem, 'id'>[], args.index as number | undefined);
      return { collection: added.collection, result: added };
    }
    case 'removeItem': {
      const removed = removeStoryItem(current, String(args.itemId));
      return { collection: removed.collection, result: removed };
    }
    case 'restoreItem': {
      const restored = addStoryItems(current, [args.item as StoryItem], args.index as number | undefined);
      return { collection: restored.collection, result: { collection: restored.collection, item: restored.items[0] } };
    }
    case 'moveItem':
      return withItem(moveStoryItem(current, String(args.itemId), Number(args.index)));
    case 'setItemNote':
      return withItem(setStoryItemNote(current, String(args.itemId), (args.note as string | null) ?? null));
    case 'setItemViewport':
      return withItem(
        setStoryItemViewport(current, String(args.itemId), (args.viewport as StoryItem['viewport']) ?? null),
      );
    case 'setItemModes':
      return withItem(setStoryItemModes(current, String(args.itemId), (args.modes as StoryItem['modes']) ?? null));
    case 'setItemPositions': {
      const entries = (args.positions as { itemId: string; position: Position | null }[]) ?? [];
      const wanted = new Map(entries.map((entry) => [entry.itemId, entry.position]));
      const next = setStoryItemPositions(current, wanted);
      return { collection: next, result: { collection: next, items: next.items.filter((i) => wanted.has(i.id)) } };
    }
    case 'reportThreadMatch':
      return { result: { match: args.match } };
    default:
      if (THREAD_OPERATIONS.has(op)) throw new DraftError('INVALID_INPUT', DRAFT_THREADS_MESSAGE);
      throw new DraftError('INVALID_INPUT', `"${op}" is not available before this view is saved as a collection`);
  }
}

function targetsDraft(args: unknown, draftId: string): boolean {
  if (!args || typeof args !== 'object') return false;
  const { id, collectionId } = args as { id?: unknown; collectionId?: unknown };
  return id === draftId || collectionId === draftId;
}

export interface DraftChannel extends ChannelLike {
  /** The draft as it is now. */
  current(): CollectionFile;
}

/**
 * Wraps `real` so requests for `initial`'s id are answered from memory. `onChange` gets each new draft
 * (also sent to the page as a change event).
 */
export function createDraftChannel(
  real: ChannelLike,
  initial: CollectionFile,
  onChange?: (collection: CollectionFile) => void,
): DraftChannel {
  let draft = initial;
  const local = new Map<string, Set<(...args: unknown[]) => void>>();

  const emitLocal = (event: string, payload: unknown) => {
    for (const listener of [...(local.get(event) ?? [])]) listener(payload);
  };

  const answer = (request: CollectionRequest) => {
    const body = decodeCollectionMessage<CollectionRequestBody>(request.payload);
    if (!body || typeof body !== 'object') return false;
    if (!targetsDraft(body.args, draft.id)) return false;
    let response: CollectionResponseBody;
    let changed: CollectionFile | undefined;
    try {
      const outcome = applyOperation(draft, body.op, (body.args ?? {}) as Args);
      if (outcome.collection && outcome.collection !== draft) {
        const checked = validateCollectionFile(outcome.collection);
        if (!checked.ok) throw new DraftError('INVALID_INPUT', checked.errors.join('; '), checked.errors);
        changed = outcome.collection;
      }
      response = { success: true, result: outcome.result as never };
    } catch (error) {
      const code: CollectionErrorCode =
        error instanceof DraftError || error instanceof CollectionEditError ? error.code : 'INTERNAL';
      response = {
        success: false,
        code,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof DraftError && error.errors.length ? { errors: error.errors } : {}),
      };
    }
    // Answer asynchronously, like the server: the change first, then the response.
    queueMicrotask(() => {
      if (changed) {
        draft = changed;
        onChange?.(changed);
        const event: CollectionChangeEvent = { type: 'changed', id: changed.id, collection: changed, source: 'store' };
        emitLocal(COLLECTION_CHANGED, encodeCollectionMessage(event));
      }
      const message: CollectionResponse = { id: request.id, payload: encodeCollectionMessage(response) };
      emitLocal(COLLECTION_RESPONSE, message);
    });
    return true;
  };

  return {
    current: () => draft,
    emit(event: string, ...args: unknown[]) {
      if (event === COLLECTION_REQUEST && answer(args[0] as CollectionRequest)) return;
      real.emit(event, ...args);
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      let listeners = local.get(event);
      if (!listeners) local.set(event, (listeners = new Set()));
      listeners.add(listener);
      real.on(event, listener);
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      local.get(event)?.delete(listener);
      real.off(event, listener);
    },
  } as DraftChannel;
}

/**
 * Saves a draft as a real collection through the collection server: creates it with the draft's name,
 * view and viewport, then adds its stories with their settings. Resolves with the new collection.
 */
export async function saveDraft(real: ChannelLike, draft: CollectionFile, name: string): Promise<CollectionFile> {
  const created = await requestCollection(real, 'create', {
    name,
    view: draft.view,
    ...(draft.viewport ? { viewport: draft.viewport } : {}),
    ...(draft.description ? { description: draft.description } : {}),
  });
  if (!draft.items.length) return created;
  // The store gives each added story a new id; absent settings drop out of the JSON message.
  const items = draft.items.map(({ storyId, note, viewport, position, modes }) => ({
    storyId,
    note,
    viewport,
    position,
    modes,
  }));
  const { collection } = await requestCollection(real, 'addItems', { collectionId: created.id, items });
  return collection;
}
