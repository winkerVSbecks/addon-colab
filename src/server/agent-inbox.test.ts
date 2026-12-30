import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ServerAgentInbox, LISTEN_GRACE, createAgentInbox } from './agent-inbox';
import { type CollectionStore, createCollectionStore } from './collection-store';

const ID = 'design-review';
let dir: string;
let store: CollectionStore;
let inbox: ServerAgentInbox;

/** A saved comment by the user, as the page makes one. */
async function comment(body = 'Bigger') {
  const { thread } = await store.addThread({
    collectionId: ID,
    thread: { author: 'user', body, anchor: { type: 'collection' } },
  });
  return thread.id;
}
const answer = (threadId: string) =>
  store.addReply({ collectionId: ID, threadId, reply: { author: 'agent', body: 'Done' } });
const send = async (body?: string) => {
  const id = await comment(body);
  inbox.send(ID, id);
  return id;
};
const bodies = (result: Awaited<ReturnType<ServerAgentInbox['next']>>) =>
  result.status === 'comments' ? result.taken.map(({ thread }) => thread.body) : result.status;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-inbox-'));
  await copyFile(join(__dirname, '../__fixtures__/example-collection.json'), join(dir, `${ID}.json`));
  store = createCollectionStore({ dir });
  inbox = createAgentInbox();
  store.subscribe(inbox.collectionChanged);
});
afterEach(async () => {
  vi.useRealTimers();
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('sending', () => {
  it('hands a comment to a waiting agent at once, and once', async () => {
    const waiting = inbox.next(store, { ms: 5000 });
    await vi.waitFor(() => expect(inbox.state().agent).toBe('listening'));
    const id = await send();
    expect(bodies(await waiting)).toEqual(['Bigger']);
    expect(inbox.state()).toMatchObject({ agent: 'working', threads: { [`${ID}/${id}`]: 'picked-up' } });
    expect(await inbox.take(store)).toEqual([]);
    await answer(id);
    expect(inbox.state().threads).toEqual({});
  });

  it('forgets a reply deleted before an agent got it, and only that one', async () => {
    const id = await comment();
    const at = { collectionId: ID, threadId: id };
    await answer(id);
    const reply = async (body: string) => {
      const { reply: saved } = await store.addReply({ ...at, reply: { author: 'user', body } });
      inbox.send(ID, id);
      return saved.id;
    };
    const remove = (messageId: string) => store.deleteMessage({ ...at, messageId, author: 'user' });
    inbox.setBatching(true);
    const first = await reply('One');
    const second = await reply('Two');
    expect(inbox.state().held).toBe(2);
    await remove(first);
    expect(inbox.state().held).toBe(1);
    await remove(second);
    expect(inbox.state()).toMatchObject({ held: 0, threads: {} });
    inbox.setBatching(false);
    expect(await inbox.take(store)).toEqual([]);
  });

  it('keeps a comment until an agent asks', async () => {
    const id = await send();
    expect(inbox.state()).toMatchObject({ agent: 'away', threads: { [`${ID}/${id}`]: 'sent' } });
    expect(bodies(await inbox.next(store, { ms: 5000 }))).toEqual(['Bigger']);
  });

  it('keeps a second comment that the answer to the first one crosses', async () => {
    const id = await send();
    await inbox.take(store);
    await store.addReply({ collectionId: ID, threadId: id, reply: { author: 'user', body: 'And blue' } });
    inbox.send(ID, id);
    await answer(id);
    expect(bodies(await inbox.next(store, { ms: 0 }))).toEqual(['Bigger']);
  });

  it('drops a comment resolved before it was picked up', async () => {
    const id = await send();
    await store.resolveThread({ collectionId: ID, threadId: id });
    expect(inbox.state().threads).toEqual({});
    expect(await inbox.take(store)).toEqual([]);
  });

  it('does not hand over again what the agent read on its own', async () => {
    const threadId = await send();
    inbox.seen([{ collectionId: ID, threadId }]);
    expect(await inbox.take(store)).toEqual([]);
  });
});

describe('batching', () => {
  it('holds comments and sends them together', async () => {
    inbox.setBatching(true);
    const waiting = inbox.next(store, { ms: 5000 });
    const first = await send('One');
    await send('Two');
    expect(inbox.state().held).toBe(2);
    expect(inbox.isHeld(ID, first)).toBe(true);
    inbox.flush();
    expect(bodies(await waiting)).toEqual(['One', 'Two']);
    expect(inbox.state()).toMatchObject({ batching: true, held: 0 });
  });

  it('sends what is held when it is turned off', async () => {
    inbox.setBatching(true);
    await send();
    inbox.setBatching(false);
    expect(bodies(await inbox.next(store, { ms: 0 }))).toEqual(['Bigger']);
  });
});

describe('waiting', () => {
  it('gives the comments to the agent that began waiting last', async () => {
    const older = inbox.next(store, { ms: 200 });
    const newer = inbox.next(store, { ms: 5000 });
    await vi.waitFor(() => expect(inbox.state().agent).toBe('listening'));
    await send();
    expect(bodies(await newer)).toEqual(['Bigger']);
    expect(bodies(await older)).toBe('timeout');
  });

  it('has one wait per session', async () => {
    const first = inbox.next(store, { ms: 5000, session: 's' });
    await Promise.resolve();
    const second = inbox.next(store, { ms: 5000, session: 's' });
    expect(bodies(await first)).toBe('replaced');
    inbox.endSession('s');
    expect(bodies(await second)).toBe('aborted');
    expect(inbox.state().agent).toBe('away');
  });

  it('leaves the comments alone when the agent has gone', async () => {
    const gone = new AbortController();
    const waiting = inbox.next(store, { ms: 5000, signal: gone.signal });
    await vi.waitFor(() => expect(inbox.state().agent).toBe('listening'));
    gone.abort();
    expect(bodies(await waiting)).toBe('aborted');
    await send();
    expect(await inbox.take(store)).toHaveLength(1);
  });

  it('puts comments back when the agent goes as it is handed them', async () => {
    const id = await send();
    const gone = new AbortController();
    const slow = { get: async (args: { id: string }) => (gone.abort(), store.get(args)) };
    expect(bodies(await inbox.next(slow, { ms: 5000, signal: gone.signal }))).toBe('aborted');
    expect(inbox.state().threads).toEqual({ [`${ID}/${id}`]: 'sent' });
  });

  it('still listens between two waits, then is away', async () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    inbox.subscribe(({ agent }) => seen.push(agent));
    const waiting = inbox.next(store, { ms: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(bodies(await waiting)).toBe('timeout');
    expect(inbox.state().agent).toBe('listening');
    await vi.advanceTimersByTimeAsync(LISTEN_GRACE + 10);
    expect(seen.at(-1)).toBe('away');
  });
});
