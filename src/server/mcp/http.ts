/**
 * Serves the collection MCP server over streamable HTTP on the Storybook dev server, at
 * `COLAB_MCP_ENDPOINT`. It follows the pattern of Storybook's own MCP addon (`@storybook/addon-mcp`,
 * which serves `/mcp`): routes added in the `experimental_devServer` preset hook, so it listens
 * wherever the dev server listens and sits behind Storybook's Host-header check; an Origin check
 * against the same host rules; JSON bodies only. It is stateless: each POST gets a fresh server and
 * transport, and GET (the optional server-to-client stream) is answered with 405 as the MCP spec allows.
 *
 * The endpoint has no authentication, like the rest of the dev server. The Origin and Content-Type
 * checks stop web pages on other origins from calling it through the user's browser.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import type { AgentActivity } from '../agent-activity';
import { answerAgentHook, describeComments } from '../agent-hook';
import type { AgentInboxCommand } from '../../agent-inbox';
import { isLoopbackName } from '../../agent-inbox';
import type { ServerAgentInbox } from '../agent-inbox';
import type { CollectionStore } from '../collection-store';
import type { StoryLookup } from './format';
import { createColabMcpServer, type StoryIndexSource } from './tools';

/** Distinct from `@storybook/addon-mcp`'s `/mcp`, so both addons can be installed together. */
export const COLAB_MCP_ENDPOINT = '/colab/mcp';

/** Requests carry small JSON-RPC messages; anything larger is refused. */
export const MAX_BODY_BYTES = 1024 * 1024;

interface McpHandlerOptions {
  store: CollectionStore;
  /** Told when an agent calls a tool. */
  activity?: AgentActivity;
  /** The user's comments on their way to the agent. */
  inbox?: ServerAgentInbox;
  stories?: StoryIndexSource;
  /** See `ColabMcpServerOptions.waitForCollection`. */
  waitForCollection?: (collectionId: string) => Promise<unknown>;
  version?: string;
  /**
   * Whether a browser Origin (its `host[:port]`) may call the endpoint. Storybook's `isValidHost`
   * with the dev server's host options in production; requests without an Origin header (CLI agents)
   * are always allowed.
   */
  isAllowedOriginHost: (host: string) => boolean;
}

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/** Handles every method on the endpoint path. */
export function createMcpRequestHandler(options: McpHandlerOptions): Handler {
  return async (req, res) => {
    const body = await readJsonPost(req, res, options.isAllowedOriginHost);
    if (!body) return;
    const { parsed } = body;
    // Clients connect and list tools on their own, so only a tool call says an agent is at work.
    if ([parsed].flat().some((message) => (message as { method?: unknown } | null)?.method === 'tools/call')) {
      options.activity?.contact();
      options.inbox?.contact();
    }

    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const server = createColabMcpServer({
      ...options,
      baseUrl: requestOrigin(req),
      localCaller: isLocalRequest(req),
      signal: gone.signal,
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed);
    } catch (error) {
      console.error('[addon-colab] MCP request failed', error);
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, 'Internal error');
      }
    }
  };
}

/** Handles `COLAB_AGENT_HOOK_ENDPOINT` (see `../agent-hook`), with the same request checks as the MCP endpoint. */
export function createAgentHookHandler({
  store,
  activity,
  inbox,
  stories,
  isAllowedOriginHost,
}: Required<Pick<McpHandlerOptions, 'store' | 'activity' | 'isAllowedOriginHost'>> &
  Pick<McpHandlerOptions, 'inbox' | 'stories'>): Handler {
  return async (req, res) => {
    const body = await readJsonPost(req, res, isAllowedOriginHost);
    if (!body) return;
    let answer = {};
    try {
      answer = await answerAgentHook(body.parsed, { activity, store, inbox, stories: () => lookupFrom(stories) });
    } catch (error) {
      // A hook that fails must not hold the agent up.
      console.error('[addon-colab] agent hook failed', error);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(answer));
  };
}

async function lookupFrom(stories: StoryIndexSource | undefined): Promise<StoryLookup> {
  const known = (await stories?.().catch(() => undefined)) ?? {};
  return (id) => (Object.hasOwn(known, id) ? known[id] : undefined);
}

/** The longest one `wait` request is held; `colab-wait` asks again. */
export const MAX_WAIT_SECONDS = 50;

/** What `colab-wait` sends. */
export type AgentWaitCommand =
  | { action: 'wait'; seconds?: number; session?: string }
  /** The session's agent has gone. */
  | { action: 'end'; session: string };

/**
 * Handles `COLAB_AGENT_INBOX_ENDPOINT`: the page's commands (`AgentInboxCommand`) and `colab-wait`'s. Only from
 * this computer, whatever the dev server listens on: a sent comment has an agent change code, and a wait takes
 * the comments away from the user's own agent.
 */
export function createAgentInboxHandler({
  store,
  activity,
  inbox,
  stories,
  isAllowedOriginHost,
}: Required<Pick<McpHandlerOptions, 'store' | 'activity' | 'inbox' | 'isAllowedOriginHost'>> &
  Pick<McpHandlerOptions, 'stories'>): Handler {
  return async (req, res) => {
    if (!isLocalRequest(req)) return sendText(res, 403, 'Only from the computer Storybook runs on');
    const body = await readJsonPost(req, res, isAllowedOriginHost);
    if (!body) return;
    const command = (body.parsed ?? {}) as Partial<Record<string, unknown>> as AgentInboxCommand | AgentWaitCommand;
    const answer = (value: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    try {
      if (command.action === 'send') {
        const { collectionId, threadId } = command;
        const collection = await store.get({ id: String(collectionId) }).catch(() => undefined);
        if (!collection?.threads.some(({ id }) => id === threadId)) return answer({ error: 'No such thread' }, 404);
        inbox.send(collection.id, threadId);
        return answer({});
      }
      if (command.action === 'batch') {
        inbox.setBatching(command.on === true);
        return answer({});
      }
      if (command.action === 'flush') {
        inbox.flush();
        return answer({});
      }
      if (command.action === 'end') {
        inbox.endSession(String(command.session));
        return answer({});
      }
      if (command.action === 'wait') {
        const gone = new AbortController();
        res.on('close', () => gone.abort());
        const seconds = Math.min(MAX_WAIT_SECONDS, Math.max(0, Number(command.seconds ?? MAX_WAIT_SECONDS) || 0));
        const result = await inbox.next(store, {
          ms: seconds * 1000,
          session: typeof command.session === 'string' ? command.session : undefined,
          signal: gone.signal,
        });
        if (result.status !== 'comments') return answer({ status: result.status });
        activity.contact();
        return answer({
          status: 'comments',
          text: describeComments(result.taken, { lookup: await lookupFrom(stories), store }),
        });
      }
      return answer({ error: 'Unknown action' }, 400);
    } catch (error) {
      console.error('[addon-colab] agent inbox request failed', error);
      if (!res.headersSent) answer({ error: 'Internal error' }, 500);
    }
  };
}

/**
 * Whether a request was made on this computer to this computer's own address: not over the network, not through a
 * tunnel or proxy that says so or keeps its public host name, and not by a page of another origin.
 */
export function isLocalRequest(req: Pick<IncomingMessage, 'headers' | 'socket'>): boolean {
  const { host, origin, forwarded } = req.headers;
  const from = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  if (!from || !isLoopbackName(from) || !host || forwarded || req.headers['x-forwarded-for']) return false;
  if (!isLoopbackName(host.replace(/:\d+$/, ''))) return false;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The JSON body of an acceptable POST; answers any other request itself and returns `undefined`. */
async function readJsonPost(
  req: IncomingMessage,
  res: ServerResponse,
  isAllowedOriginHost: (host: string) => boolean,
): Promise<{ parsed: unknown } | undefined> {
  if (!originAllowed(req.headers.origin, isAllowedOriginHost)) {
    return sendText(res, 403, 'Invalid origin');
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendText(res, 405, 'Method not allowed: this endpoint is stateless and only accepts POST');
  }
  const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    return sendText(res, 415, 'Unsupported Media Type: Content-Type must be application/json');
  }
  try {
    return { parsed: JSON.parse(await readBody(req, MAX_BODY_BYTES)) };
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return sendJsonRpcError(res, 413, -32600, `Request body larger than ${MAX_BODY_BYTES} bytes`);
    }
    return sendJsonRpcError(res, 400, -32700, 'Parse error: body is not valid JSON');
  }
}

/**
 * The Storybook origin the agent reached, for collection links: the Host header (already checked by
 * Storybook's host rules) on http or https. Undefined without a Host header; links are then relative.
 */
export function requestOrigin(req: IncomingMessage): string | undefined {
  const host = req.headers.host;
  if (!host || /[\s/\\@]/.test(host)) return undefined;
  return `${(req.socket as Partial<TLSSocket>).encrypted ? 'https' : 'http'}://${host}`;
}

/** No Origin (a non-browser client) or an Origin whose host passes the dev server's host rules. */
export function originAllowed(origin: string | undefined, isAllowedHost: (host: string) => boolean): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return isAllowedHost(url.host);
  } catch {
    // Includes `Origin: null` (sandboxed frames, file: pages).
    return false;
  }
}

class BodyTooLargeError extends Error {}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new BodyTooLargeError());
        req.removeAllListeners('data');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendText(res: ServerResponse, status: number, text: string): undefined {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function sendJsonRpcError(res: ServerResponse, status: number, code: number, message: string): undefined {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
}
