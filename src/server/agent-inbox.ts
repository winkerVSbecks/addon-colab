/**
 * The queue between the user's comments and the coding agent. Kept in memory, one per collection directory; the
 * comments themselves are in the collection files, so a restart loses only what was queued, and `list_threads`
 * still finds those threads.
 *
 * An agent gets comments by waiting (`next`), or when its end-of-turn hook asks for what is there (`take`).
 * Each comment is handed over once, to the agent that began waiting last: the one the user was just using.
 */
import { resolve } from 'node:path';

import { type AgentInboxState, type Delivery, deliveryKey } from '../agent-inbox';
import type { CollectionChangeEvent } from '../channel';
import type { CollectionFile, Thread } from '../collection-file';
import type { CollectionStore } from './collection-store';
import { lastMessage } from './mcp/format';

/** An agent that waits in turns (one call after another) still counts as listening between two of them. */
export const LISTEN_GRACE = 15_000;
/** How long after it was last heard from an agent that took comments counts as working. */
export const WORKING_WINDOW = 10 * 60_000;

interface Entry {
  collectionId: string;
  threadId: string;
  delivery: Delivery;
  /** Comments not handed over yet. */
  comments: number;
}

interface Waiter {
  session?: string;
  finish: (result: 'comments' | 'timeout' | 'replaced' | 'aborted') => void;
}

export interface TakenThread {
  thread: Thread;
  collection: CollectionFile;
}

export type NextResult = { status: 'comments'; taken: TakenThread[] } | { status: 'timeout' | 'replaced' | 'aborted' };

type Store = Pick<CollectionStore, 'get'>;
export type ServerAgentInbox = ReturnType<typeof createAgentInbox>;

export function createAgentInbox() {
  const entries = new Map<string, Entry>();
  // Each thread's messages by the user, oldest first, as last saved.
  const mine = new Map<string, string[]>();
  // In the order they began waiting.
  const waiters = new Set<Waiter>();
  const listeners = new Set<(state: AgentInboxState) => void>();
  let batching = false;
  let graceUntil = 0;
  let workingUntil = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;

  const agent = (): AgentInboxState['agent'] => {
    const now = Date.now();
    if (waiters.size || now < graceUntil) return 'listening';
    return now < workingUntil ? 'working' : 'away';
  };
  const state = (): AgentInboxState => ({
    agent: agent(),
    batching,
    held: [...entries.values()].reduce((sum, e) => sum + (e.delivery === 'held' ? e.comments : 0), 0),
    threads: Object.fromEntries([...entries].map(([key, { delivery }]) => [key, delivery])),
  });
  const publish = () => {
    const current = state();
    for (const listener of listeners) listener(current);
    clearTimeout(expiry);
    const now = Date.now();
    const next = Math.min(...[graceUntil, workingUntil].filter((time) => time > now));
    if (!Number.isFinite(next)) return;
    expiry = setTimeout(publish, next - now + 1);
    // Must not keep the dev server's process alive.
    expiry.unref?.();
  };

  const queued = () => [...entries.values()].filter((entry) => entry.delivery === 'sent');
  const wake = () => {
    if (queued().length) [...waiters].at(-1)?.finish('comments');
  };
  const release = () => {
    for (const entry of entries.values()) if (entry.delivery === 'held') entry.delivery = 'sent';
  };

  const inbox = {
    state,
    subscribe(listener: (state: AgentInboxState) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** The user's comment in this thread was saved. */
    send(collectionId: string, threadId: string) {
      const key = deliveryKey(collectionId, threadId);
      const known = entries.get(key);
      const waiting = known && known.delivery !== 'picked-up' ? known.comments : 0;
      // What was sent before batching began stays sent, and takes this one with it.
      const delivery = batching && known?.delivery !== 'sent' ? 'held' : 'sent';
      entries.set(key, { collectionId, threadId, delivery, comments: waiting + 1 });
      wake();
      publish();
    },
    setBatching(on: boolean) {
      batching = on;
      if (!on) release();
      wake();
      publish();
    },
    flush() {
      release();
      wake();
      publish();
    },
    /** Whether the user is holding this thread's last comment back. */
    isHeld: (collectionId: string, threadId: string) =>
      entries.get(deliveryKey(collectionId, threadId))?.delivery === 'held',
    /** The agent read these threads on its own, so they are not handed over again. */
    seen(threads: readonly { collectionId: string; threadId: string }[]) {
      let changed = false;
      for (const { collectionId, threadId } of threads) {
        const entry = entries.get(deliveryKey(collectionId, threadId));
        if (entry?.delivery !== 'sent') continue;
        entry.delivery = 'picked-up';
        changed = true;
      }
      if (!changed) return;
      workingUntil = Date.now() + WORKING_WINDOW;
      publish();
    },
    /** The threads with sent comments, which then count as picked up. */
    async take(store: Store): Promise<TakenThread[]> {
      const mine = queued();
      if (!mine.length) return [];
      // Before anything is read, so no one else is handed the same comments.
      for (const entry of mine) entry.delivery = 'picked-up';
      const taken: TakenThread[] = [];
      try {
        const files = new Map<string, CollectionFile | undefined>();
        for (const entry of mine) {
          const { collectionId, threadId } = entry;
          if (!files.has(collectionId))
            files.set(collectionId, await store.get({ id: collectionId }).catch(() => undefined));
          const collection = files.get(collectionId);
          const thread = collection?.threads.find(({ id }) => id === threadId);
          if (collection && thread?.status === 'open') taken.push({ thread, collection });
          else if (entries.get(deliveryKey(collectionId, threadId)) === entry)
            entries.delete(deliveryKey(collectionId, threadId));
        }
      } finally {
        if (taken.length) {
          graceUntil = 0;
          workingUntil = Date.now() + WORKING_WINDOW;
        }
        publish();
      }
      return taken;
    },
    /** Puts back what `take` gave when it could not be delivered. */
    putBack(taken: readonly TakenThread[]) {
      for (const { thread, collection } of taken) {
        const entry = entries.get(deliveryKey(collection.id, thread.id));
        if (entry?.delivery === 'picked-up') entry.delivery = 'sent';
      }
      workingUntil = 0;
      wake();
      publish();
    },
    /**
     * Waits until there are comments and takes them. A new wait of the same `session` replaces the one before
     * it, so an agent that starts a wait at the end of every turn has one.
     */
    async next(
      store: Store,
      { ms, session, signal }: { ms: number; session?: string; signal?: AbortSignal },
    ): Promise<NextResult> {
      const deadline = Date.now() + ms;
      for (;;) {
        if (signal?.aborted) return { status: 'aborted' };
        const taken = await inbox.take(store);
        if (taken.length) {
          if (!signal?.aborted) return { status: 'comments', taken };
          inbox.putBack(taken);
          return { status: 'aborted' };
        }
        const result = await new Promise<Parameters<Waiter['finish']>[0]>((done) => {
          const finish: Waiter['finish'] = (reason) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            waiters.delete(waiter);
            if (reason === 'comments') workingUntil = Date.now() + WORKING_WINDOW;
            if (reason === 'timeout') graceUntil = Date.now() + LISTEN_GRACE;
            done(reason);
            if (reason !== 'comments') publish();
          };
          const onAbort = () => finish('aborted');
          const timer = setTimeout(() => finish('timeout'), Math.max(0, deadline - Date.now()));
          const waiter: Waiter = { session, finish };
          if (session) inbox.endSession(session, 'replaced');
          waiters.add(waiter);
          signal?.addEventListener('abort', onAbort);
          workingUntil = 0;
          publish();
          if (signal?.aborted) return onAbort();
          // Something may have been sent while the last look was on its way.
          wake();
        });
        if (result !== 'comments') return { status: result };
      }
    },
    /** The session's agent is gone, or waits anew. */
    endSession(session: string, reason: 'replaced' | 'aborted' = 'aborted') {
      for (const waiter of [...waiters]) if (waiter.session === session) waiter.finish(reason);
    },
    /** An agent called a tool or a hook. */
    contact() {
      if (Date.now() < workingUntil) workingUntil = Date.now() + WORKING_WINDOW;
    },
    /** The agent finished its turn. */
    endTurn() {
      if (!workingUntil) return;
      workingUntil = 0;
      publish();
    },
    /** Follows the collections: an answered, resolved or deleted thread has nothing left to say. */
    collectionChanged(event: CollectionChangeEvent) {
      if (event.type === 'invalid') return;
      const before = new Map<string, string[]>();
      for (const [key, ids] of mine) {
        if (!key.startsWith(deliveryKey(event.id, ''))) continue;
        before.set(key, ids);
        mine.delete(key);
      }
      for (const thread of event.type === 'changed' ? event.collection.threads : []) {
        const ids = [thread, ...thread.replies].filter(({ author }) => author === 'user').map(({ id }) => id);
        mine.set(deliveryKey(event.id, thread.id), ids);
      }
      let changed = false;
      for (const [key, entry] of entries) {
        if (entry.collectionId !== event.id) continue;
        const thread =
          event.type === 'changed' ? event.collection.threads.find(({ id }) => id === entry.threadId) : undefined;
        // An answer to an earlier comment says nothing about one not handed over yet.
        const answered = entry.delivery === 'picked-up' && !!thread && lastMessage(thread).author === 'agent';
        // The last ones are those not handed over yet. With all of them deleted there is nothing to hand over.
        const waiting = entry.delivery === 'picked-up' ? [] : (before.get(key) ?? []).slice(-entry.comments);
        const deleted = waiting.filter((id) => !mine.get(key)?.includes(id)).length;
        if (deleted) {
          entry.comments -= deleted;
          changed = true;
        }
        if (thread?.status === 'open' && !answered && !(deleted && entry.comments === 0)) continue;
        entries.delete(key);
        changed = true;
      }
      if (changed) publish();
    },
  };
  return inbox;
}

const inboxes = new Map<string, ServerAgentInbox>();

/** The inbox shared by the channel and the endpoints of one dev server. */
export function getAgentInbox(dir: string): ServerAgentInbox {
  const key = resolve(dir);
  let inbox = inboxes.get(key);
  if (!inbox) inboxes.set(key, (inbox = createAgentInbox()));
  return inbox;
}
