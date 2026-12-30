/**
 * Connects a collection store to Storybook's server channel: answers `COLLECTION_REQUEST`s and broadcasts
 * `COLLECTION_CHANGED` for every change the store sees. Node only. Payloads are encoded JSON strings
 * (see `encodeCollectionMessage` in `../channel`).
 */
import {
  COLLECTION_CHANGED,
  COLLECTION_OPERATIONS,
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type CollectionChangedMessage,
  type CollectionOperation,
  type CollectionRequest,
  type CollectionRequestBody,
  type CollectionResponse,
  type CollectionResponseBody,
  type ChannelLike,
  decodeCollectionMessage,
  encodeCollectionMessage,
} from '../channel';
import { AGENT_PRESENCE_CHANGED, AGENT_PRESENCE_REQUEST, encodeAgentPresence } from '../agent-presence';
import { AGENT_INBOX_CHANGED, AGENT_INBOX_REQUEST } from '../agent-inbox';
import type { AgentActivity } from './agent-activity';
import type { ServerAgentInbox } from './agent-inbox';
import { type CollectionStore, CollectionStoreError } from './collection-store';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Registers the handlers; returns a function that removes them. */
export function registerCollectionChannel(channel: ChannelLike, store: CollectionStore): () => void {
  const onRequest = async (request: CollectionRequest) => {
    const id = request?.id;
    if (typeof id !== 'string') return;
    const respond = (body: CollectionResponseBody) => {
      const response: CollectionResponse = { id, payload: encodeCollectionMessage(body) };
      channel.emit(COLLECTION_RESPONSE, response);
    };
    const body = decodeCollectionMessage<Partial<CollectionRequestBody>>(request.payload);
    if (!isPlainObject(body)) {
      respond({ success: false, error: 'Malformed collection request', code: 'INVALID_INPUT' });
      return;
    }
    const { op, args } = body;
    if (!COLLECTION_OPERATIONS.includes(op as CollectionOperation)) {
      respond({ success: false, error: `Unknown collection operation "${String(op)}"`, code: 'UNKNOWN_OPERATION' });
      return;
    }
    const operation = op as CollectionOperation;
    if (operation !== 'list' && !isPlainObject(args)) {
      respond({
        success: false,
        error: `Invalid arguments for "${operation}": expected an object`,
        code: 'INVALID_INPUT',
        errors: [
          `args: expected an object, received ${args === null ? 'null' : Array.isArray(args) ? 'an array' : typeof args}`,
        ],
      });
      return;
    }
    try {
      const method = store[operation] as (args: unknown) => Promise<unknown>;
      const result = await method(args);
      respond({ success: true, result } as CollectionResponseBody);
    } catch (error) {
      if (error instanceof CollectionStoreError) {
        respond({ success: false, error: error.message, code: error.code, errors: error.errors });
      } else {
        console.error(`[addon-colab] collection operation "${operation}" failed`, error);
        respond({ success: false, error: (error as Error)?.message ?? String(error), code: 'INTERNAL' });
      }
    }
  };

  channel.on(COLLECTION_REQUEST, onRequest);
  const unsubscribe = store.subscribe((event) => {
    const message: CollectionChangedMessage = encodeCollectionMessage(event);
    channel.emit(COLLECTION_CHANGED, message);
  });
  return () => {
    channel.off(COLLECTION_REQUEST, onRequest);
    unsubscribe();
  };
}

/** Broadcasts what became of the comments sent to the agent, as `registerAgentPresence` does; returns a function that stops it. */
export function registerAgentInbox(channel: ChannelLike, inbox: ServerAgentInbox, store: CollectionStore): () => void {
  const send = () => channel.emit(AGENT_INBOX_CHANGED, encodeCollectionMessage(inbox.state()));
  channel.on(AGENT_INBOX_REQUEST, send);
  const unsubscribe = [inbox.subscribe(send), store.subscribe(inbox.collectionChanged)];
  return () => {
    channel.off(AGENT_INBOX_REQUEST, send);
    for (const stop of unsubscribe) stop();
  };
}

/** Broadcasts where the agent is, on every change and whenever a page asks; returns a function that stops it. */
export function registerAgentPresence(channel: ChannelLike, activity: AgentActivity): () => void {
  const send = () => channel.emit(AGENT_PRESENCE_CHANGED, encodeAgentPresence(activity.presence()));
  channel.on(AGENT_PRESENCE_REQUEST, send);
  const unsubscribe = activity.subscribe(send);
  return () => {
    channel.off(AGENT_PRESENCE_REQUEST, send);
    unsubscribe();
  };
}
