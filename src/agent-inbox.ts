/**
 * Sending comments to the coding agent, as the browser sees it. A saved comment is sent at once, or held while
 * batching is on. The dev server keeps the queue (`server/agent-inbox.ts`), broadcasts its state over the
 * channel, and takes commands over HTTP, where it can check that they come from this computer: a sent comment
 * can change code, so nobody else on the network may send one.
 */
import { type ChannelLike, decodeCollectionMessage } from './channel';
import { ADDON_ID } from './constants';

/** Browser → server: a page opened and wants the current state. The answer is a broadcast. */
export const AGENT_INBOX_REQUEST = `${ADDON_ID}/agent-inbox-request`;
/** Server → browser, on every change: an encoded `AgentInboxState`. */
export const AGENT_INBOX_CHANGED = `${ADDON_ID}/agent-inbox-changed`;
export const COLAB_AGENT_INBOX_ENDPOINT = '/colab/agent-inbox';

/** `sent` waits for the agent; `picked-up` has been handed to it. */
export type Delivery = 'held' | 'sent' | 'picked-up';

export interface AgentInboxState {
  /** `listening`: gets a comment at once. `working`: was handed comments and has not come back for more. */
  agent: 'listening' | 'working' | 'away';
  batching: boolean;
  /** Comments held for the batch. */
  held: number;
  /** By `deliveryKey`. A thread the agent has answered since is not in it. */
  threads: Record<string, Delivery>;
}

/** What a page shows: the server's state, and whether this page's last command failed. */
export interface AgentInboxView extends AgentInboxState {
  error?: string;
}

export type AgentInboxCommand =
  | { action: 'send'; collectionId: string; threadId: string }
  /** Turning batching off sends what is held. */
  | { action: 'batch'; on: boolean }
  /** Sends what is held; batching stays on. */
  | { action: 'flush' };

export const deliveryKey = (collectionId: string, threadId: string) => `${collectionId}/${threadId}`;

/** Whether a host name (as in `location.hostname`) is this computer. */
export const isLoopbackName = (name: string) => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(name);

/** What a thread's row says about its last comment, or undefined when there is nothing to say. */
export function deliveryLabel(state: AgentInboxState | null, collectionId: string, threadId: string) {
  const delivery = state?.threads[deliveryKey(collectionId, threadId)];
  if (delivery === 'held') return 'Held for batch';
  if (delivery === 'picked-up') return 'Picked up';
  if (delivery === 'sent') return state!.agent === 'away' ? 'Waiting for agent' : 'Sent';
  return undefined;
}

export interface AgentInbox {
  /** Null until the dev server has answered: in a static build, or when this page is not on the same computer. */
  getState: () => AgentInboxView | null;
  subscribe: (listener: () => void) => () => void;
  /** Sends a saved comment, or holds it. The comment itself is saved whatever comes of this (see `error`). */
  send: (collectionId: string, threadId: string) => void;
  setBatching: (on: boolean) => void;
  flush: () => void;
}

const isState = (value: unknown): value is AgentInboxState => {
  const state = value as Partial<AgentInboxState> | null | undefined;
  return !!state && typeof state.agent === 'string' && typeof state.threads === 'object' && state.threads !== null;
};

const inboxes = new WeakMap<ChannelLike, AgentInbox>();

/** The inbox of a page's channel: one per channel, following the server from the first call on. */
export function agentInbox(channel: ChannelLike): AgentInbox {
  const known = inboxes.get(channel);
  if (known) return known;
  let state: AgentInboxView | null = null;
  const listeners = new Set<() => void>();
  const set = (next: AgentInboxView) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  if (typeof location !== 'undefined' && isLoopbackName(location.hostname)) {
    channel.on(AGENT_INBOX_CHANGED, (message: unknown) => {
      const next = decodeCollectionMessage<unknown>(message);
      if (isState(next)) set(state?.error ? { ...next, error: state.error } : next);
    });
    channel.emit(AGENT_INBOX_REQUEST);
  }
  const post = async (body: AgentInboxCommand) => {
    const response = await fetch(COLAB_AGENT_INBOX_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`the dev server answered ${response.status}`);
  };
  const command = (body: AgentInboxCommand, failure: string) => {
    if (!state) return;
    post(body).then(
      () => state?.error && set({ ...state, error: undefined }),
      () => state && set({ ...state, error: failure }),
    );
  };
  const inbox: AgentInbox = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send: (collectionId, threadId) =>
      command({ action: 'send', collectionId, threadId }, 'Your comment is saved, but was not sent to the agent.'),
    setBatching: (on) => command({ action: 'batch', on }, 'Batch could not be changed. Try again.'),
    flush: () => command({ action: 'flush' }, 'The batch was not sent. Try again.'),
  };
  inboxes.set(channel, inbox);
  return inbox;
}
