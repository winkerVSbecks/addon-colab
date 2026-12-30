import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type CollectionStore, createCollectionStore } from '../collection-store';
import { type AgentActivity, createAgentActivity } from '../agent-activity';
import { COLAB_AGENT_INBOX_ENDPOINT } from '../../agent-inbox';
import { waitForComments } from '../../wait-for-comments';
import { COLAB_AGENT_HOOK_ENDPOINT } from '../agent-hook';
import { type ServerAgentInbox, createAgentInbox } from '../agent-inbox';
import {
  COLAB_MCP_ENDPOINT,
  createAgentHookHandler,
  createAgentInboxHandler,
  createMcpRequestHandler,
  isLocalRequest,
  MAX_BODY_BYTES,
  originAllowed,
  requestOrigin,
} from './http';

const FIXTURE = join(__dirname, '../../__fixtures__/example-collection.json');
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

let dir: string;
let store: CollectionStore;
let activity: AgentActivity;
let inbox: ServerAgentInbox;
let server: Server;
let url: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-mcp-http-'));
  await copyFile(FIXTURE, join(dir, 'design-review.json'));
  store = createCollectionStore({ dir });
  activity = createAgentActivity();
  inbox = createAgentInbox();
  const isAllowedOriginHost = (host: string) => LOOPBACK.test(host);
  const handler = createMcpRequestHandler({ store, activity, inbox, isAllowedOriginHost });
  const hook = createAgentHookHandler({ store, activity, inbox, isAllowedOriginHost });
  const inboxHandler = createAgentInboxHandler({ store, activity, inbox, isAllowedOriginHost });
  server = createServer((req, res) => {
    if (new URL(req.url ?? '/', 'http://x').pathname === COLAB_MCP_ENDPOINT) {
      void handler(req, res);
    } else if (req.url === COLAB_AGENT_HOOK_ENDPOINT) {
      void hook(req, res);
    } else if (req.url === COLAB_AGENT_INBOX_ENDPOINT) {
      void inboxHandler(req, res);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${COLAB_MCP_ENDPOINT}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'curl', version: '0' } },
};

function post(body: string, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body,
  });
}

/** Every property name in a JSON value, at any depth. */
function propertyNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(propertyNames);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...propertyNames(inner)]);
}

describe('MCP over HTTP', () => {
  it('serves every tool to an SDK client and writes through the store', async () => {
    const client = new Client({ name: 'http-test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(21);
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['list_collections', 'get_collection', 'create_collection', 'update_collection']),
    );
    // Clean break: the thing agents build is a collection. "canvas" names only the surface a
    // collection page shows its stories on, never a tool, an argument, an id or an anchor type.
    expect(tools.map((tool) => tool.name).join(' ')).not.toMatch(/canvas/i);
    expect(propertyNames(tools).filter((name) => /canvas/i.test(name))).toEqual([]);
    const anchorTypes = JSON.stringify(tools.find((tool) => tool.name === 'start_thread')?.inputSchema);
    expect(anchorTypes).toContain('"collection"');
    expect(anchorTypes).not.toMatch(/canvas/i);
    expect(client.getInstructions()).toMatch(/collection/);

    const listed = await client.callTool({ name: 'list_collections', arguments: {} });
    const { collections } = JSON.parse((listed.content as { text: string }[])[0]!.text);
    expect(collections[0].collectionId).toBe('design-review');
    // Links use the host the agent reached.
    expect(collections[0].url).toBe(`${new URL(url).origin}/?path=/story/colab-collection-design-review--collection`);

    const added = await client.callTool({
      name: 'start_thread',
      arguments: { collectionId: 'design-review', body: 'Over HTTP', anchor: { type: 'collection' } },
    });
    expect(added.isError).toBeFalsy();
    const collection = await store.get({ id: 'design-review' });
    expect(collection.threads.at(-1)).toMatchObject({ author: 'agent', body: 'Over HTTP' });
    await client.close();
  });

  it('answers a plain JSON POST with JSON (no session id)', async () => {
    const response = await post(JSON.stringify(initialize));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('mcp-session-id')).toBeNull();
    const body = await response.json();
    expect(body.result.serverInfo.name).toBe('storybook-addon-colab');
    expect(body.result.serverInfo.title).toBe('CoLab');
  });

  it('accepts requests from the same loopback origin', async () => {
    const response = await post(JSON.stringify(initialize), { Origin: 'http://localhost:6006' });
    expect(response.status).toBe(200);
  });

  it('rejects requests from other origins', async () => {
    for (const origin of ['https://evil.example', 'null', 'http://localhost.evil.example:6006']) {
      const response = await post(JSON.stringify(initialize), { Origin: origin });
      expect(response.status, origin).toBe(403);
    }
  });

  it('rejects non-JSON content types, which browsers can send cross-origin without a preflight', async () => {
    const response = await post(JSON.stringify(initialize), { 'Content-Type': 'text/plain' });
    expect(response.status).toBe(415);
  });

  it('answers GET and DELETE with 405', async () => {
    expect((await fetch(url, { headers: { Accept: 'text/event-stream' } })).status).toBe(405);
    expect((await fetch(url, { method: 'DELETE' })).status).toBe(405);
  });

  it('rejects malformed and oversized bodies', async () => {
    const bad = await post('{ nope');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
    const big = await post(JSON.stringify({ ...initialize, padding: 'x'.repeat(MAX_BODY_BYTES) }));
    expect(big.status).toBe(413);
  });
});

describe('originAllowed', () => {
  const allow = (host: string) => host === 'localhost:6006';
  it('allows requests without an Origin (CLI agents)', () => {
    expect(originAllowed(undefined, allow)).toBe(true);
  });
  it('checks the host of http(s) origins only', () => {
    expect(originAllowed('http://localhost:6006', allow)).toBe(true);
    expect(originAllowed('http://localhost:6007', allow)).toBe(false);
    expect(originAllowed('null', allow)).toBe(false);
    expect(originAllowed('chrome-extension://abc', () => true)).toBe(false);
  });
});

describe('requestOrigin', () => {
  const request = (host: string | undefined, encrypted = false) =>
    ({ headers: host === undefined ? {} : { host }, socket: { encrypted } }) as unknown as IncomingMessage;

  it('is the host the request reached, on http or https', () => {
    expect(requestOrigin(request('localhost:6006'))).toBe('http://localhost:6006');
    expect(requestOrigin(request('sb.local:443', true))).toBe('https://sb.local:443');
  });

  it('is undefined without a usable Host header', () => {
    expect(requestOrigin(request(undefined))).toBeUndefined();
    expect(requestOrigin(request('evil.example/x'))).toBeUndefined();
    expect(requestOrigin(request('user@host'))).toBeUndefined();
  });
});

describe('agent activity', () => {
  it('counts a tool call as an agent at work, but not connecting or listing tools', async () => {
    const client = new Client({ name: 'http-test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    await client.listTools();
    expect(activity.active()).toBe(false);
    await client.callTool({ name: 'list_collections', arguments: {} });
    expect(activity.active()).toBe(true);
    await client.close();
  });

  it('answers the agent hook with JSON, and refuses other origins', async () => {
    const hookUrl = url.replace(COLAB_MCP_ENDPOINT, COLAB_AGENT_HOOK_ENDPOINT);
    const send = (headers: Record<string, string>) =>
      fetch(hookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }),
      });
    expect((await send({ Origin: 'https://evil.example' })).status).toBe(403);
    expect(activity.active()).toBe(false);
    const response = await send({});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(activity.active()).toBe(true);
  });
});

describe('sending comments to the agent', () => {
  const origin = () => new URL(url).origin;
  const command = (body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin()}${COLAB_AGENT_INBOX_ENDPOINT}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const comment = async (body = 'Make it blue') => {
    const { thread } = await store.addThread({
      collectionId: 'design-review',
      thread: { author: 'user', body, anchor: { type: 'collection' } },
    });
    return { action: 'send', collectionId: 'design-review', threadId: thread.id };
  };

  it('answers wait_for_comments as soon as the page sends one', async () => {
    const client = new Client({ name: 'http-test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const waiting = client.callTool({ name: 'wait_for_comments', arguments: { seconds: 5 } });
    await expect.poll(() => inbox.state().agent).toBe('listening');
    // An edit made while the agent only waits is the user's.
    expect(activity.active()).toBe(false);
    const sent = await comment();
    expect((await command(sent, { Origin: origin() })).status).toBe(200);
    const result = JSON.parse(((await waiting).content as { text: string }[])[0]!.text);
    expect(result).toMatchObject({ count: 1, threads: [{ threadId: sent.threadId, body: 'Make it blue' }] });
    expect(activity.active()).toBe(true);
    await client.close();
  });

  it('stops listening when the client goes', async () => {
    const gone = new AbortController();
    const call = {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'wait_for_comments', arguments: { seconds: 5 } },
    };
    const request = fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify(call),
      signal: gone.signal,
    }).catch(() => {});
    await expect.poll(() => inbox.state().agent).toBe('listening');
    gone.abort();
    await request;
    await expect.poll(() => inbox.state().agent).toBe('away');
  });

  it('keeps a held batch out of list_threads', async () => {
    await command({ action: 'batch', on: true });
    const sent = await comment();
    await command(sent);
    const client = new Client({ name: 'http-test', version: '0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url)));
    const list = async () =>
      (
        (await client.callTool({ name: 'list_threads', arguments: { waitingOn: 'agent' } })).content as {
          text: string;
        }[]
      )[0]!.text;
    expect(await list()).not.toContain(sent.threadId);
    await command({ action: 'flush' });
    expect(await list()).toContain(sent.threadId);
    // Read by the agent, so not handed over again.
    expect(await inbox.take(store)).toEqual([]);
    await client.close();
  });

  it('gives colab-wait the comment as text', async () => {
    const waiting = waitForComments({ url: origin(), session: 's' });
    await expect.poll(() => inbox.state().agent).toBe('listening');
    await command(await comment());
    const text = await waiting;
    expect(text).toContain('Make it blue');
    expect(text).toContain('reply_to_thread');
  });

  it('ends the wait of a session that is over, and gives up without a Storybook', async () => {
    const waiting = waitForComments({ url: origin(), session: 's' });
    await expect.poll(() => inbox.state().agent).toBe('listening');
    await waitForComments({ url: origin(), session: 's', ended: true });
    expect(await waiting).toBeUndefined();
    expect(await waitForComments({ url: 'http://127.0.0.1:1' })).toBeUndefined();
  });

  it('hands waiting comments to an agent that is about to stop, once', async () => {
    await command(await comment());
    const stop = async () => {
      const response = await fetch(`${origin()}${COLAB_AGENT_HOOK_ENDPOINT}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: true }),
      });
      return response.json();
    };
    expect(await stop()).toMatchObject({ decision: 'block', reason: expect.stringContaining('Make it blue') });
    expect(await stop()).toEqual({});
  });

  it('refuses other pages and unknown threads', async () => {
    const sent = await comment();
    expect((await command(sent, { Origin: 'http://localhost:1' })).status).toBe(403);
    expect((await command(sent, { 'X-Forwarded-For': '10.0.0.2' })).status).toBe(403);
    expect((await command({ ...sent, threadId: 'nope' })).status).toBe(404);
    expect((await command({ action: 'nope' })).status).toBe(400);
    expect(inbox.state().threads).toEqual({});
  });

  it('takes only requests made on this computer to its own address', () => {
    const local = (remoteAddress: string, headers: IncomingMessage['headers']) =>
      isLocalRequest({ headers, socket: { remoteAddress } as IncomingMessage['socket'] });
    expect(local('127.0.0.1', { host: 'localhost:6006' })).toBe(true);
    expect(local('::ffff:127.0.0.1', { host: '127.0.0.1:6006' })).toBe(true);
    expect(local('::1', { host: '[::1]:6006', origin: 'http://[::1]:6006' })).toBe(true);
    expect(local('192.168.1.20', { host: 'localhost:6006' })).toBe(false);
    expect(local('127.0.0.1', { host: 'my-tunnel.example.com' })).toBe(false);
    expect(local('127.0.0.1', { host: 'localhost:6006', origin: 'http://localhost:3000' })).toBe(false);
  });
});
