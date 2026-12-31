/** The only file that knows the protocol library, so the rest never depends on wire shapes. */
import { Readable, Writable } from 'node:stream';

import {
  type AgentApp,
  type AgentRequestMethod,
  type AgentRequestParamsByMethod,
  type AgentRequestResponsesByMethod,
  client,
  type ClientConnection,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type Stream,
} from '@agentclientprotocol/sdk';

import type { AgentLink, AgentLinkHandlers, PermissionChoice, SessionInfo, SessionParams } from './types';

/** JSON-RPC code agents answer with when the user has to sign in first. */
const AUTH_REQUIRED = -32000;
const MAX_ERROR_DETAIL = 500;
/** Where each agent says which MCP server a tool belongs to. Add an agent's own place here. */
const MCP_SERVER_HINTS: readonly ((meta: unknown) => unknown)[] = [
  // Claude's agent.
  (meta) =>
    (meta as { claudeCode?: { mcpServer?: { name?: unknown } } } | null | undefined)?.claudeCode?.mcpServer?.name,
];

/** Where an agent is reached: opaque to callers, made by `stdioTransport`. */
export type AgentTransport = Stream | AgentApp;

export interface ConnectOptions {
  /** Sent to the agent as the client's name and version. */
  clientInfo: { name: string; version: string };
}

interface WireSessionParams {
  cwd: string;
  mcpServers: { type: 'http'; name: string; url: string; headers: never[] }[];
}

interface SessionModes {
  currentModeId: string;
  availableModes: { id: string }[];
}

/** Thrown for failures the user can act on; `message` is written for them. */
export class AgentError extends Error {
  override readonly name = 'AgentError';
}

/** An error from the agent or the connection, as a sentence for the user. */
export function describeAgentError(error: unknown): string {
  if (error instanceof AgentError) return error.message;
  if (error instanceof RequestError && error.code === AUTH_REQUIRED) {
    return 'The agent needs you to sign in. Start it once in a terminal, sign in, then try again.';
  }
  const message = error instanceof Error ? error.message : String(error);
  const detail = error instanceof RequestError ? errorDetail(error.data) : undefined;
  return [message.trim(), detail].filter(Boolean).join(': ') || 'The agent failed without saying why.';
}

/** The transport to an agent process: newline-delimited JSON on its stdin and stdout. */
export function stdioTransport(stdin: Writable, stdout: Readable): AgentTransport {
  return ndJsonStream(
    Writable.toWeb(stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(stdout) as ReadableStream<Uint8Array>,
  );
}

/** Advertises no client capabilities: the agent reads and writes files itself. */
export async function connectAgent(
  target: AgentTransport,
  handlers: AgentLinkHandlers,
  { clientInfo }: ConnectOptions,
): Promise<AgentLink> {
  const app = client({ name: clientInfo.name })
    .onNotification(methods.client.session.update, ({ params: { sessionId, update } }) => {
      if (update.sessionUpdate === 'tool_call') {
        handlers.onUpdate(sessionId, { type: 'activity', title: update.title });
      } else if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        handlers.onUpdate(sessionId, { type: 'message', text: update.content.text });
      }
    })
    .onRequest(methods.client.session.requestPermission, async ({ params: { sessionId, toolCall, options } }) => {
      const optionId = await handlers.onPermission(sessionId, {
        title: toolCall.title?.trim() || 'Use a tool',
        kind: toolCall.kind ?? undefined,
        detail: toolDetail(toolCall.rawInput, toolCall.locations),
        options: options.map(({ optionId, name, kind }): PermissionChoice => ({ optionId, name, kind })),
        mcpServer: mcpServerOf(toolCall._meta),
      });
      return { outcome: optionId === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } };
    });

  const connection = (app.connect as (target: AgentTransport) => ClientConnection)(target);
  const agent = connection.agent;
  // One signature, so a wrong request is a type error instead of matching the untyped overload.
  const call = <Method extends AgentRequestMethod>(
    method: Method,
    params: AgentRequestParamsByMethod[Method],
  ): Promise<AgentRequestResponsesByMethod[Method]> => agent.request(method, params);
  let features: AgentLink['features'];
  try {
    const answer = await call(methods.agent.initialize, {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo,
    });
    if (answer.protocolVersion !== PROTOCOL_VERSION) {
      throw new AgentError(
        `The agent speaks ACP version ${answer.protocolVersion}; this addon needs version ${PROTOCOL_VERSION}.`,
      );
    }
    features = {
      httpMcp: answer.agentCapabilities?.mcpCapabilities?.http === true,
      resume: !!answer.agentCapabilities?.sessionCapabilities?.resume,
    };
  } catch (error) {
    connection.close();
    throw error;
  }

  const wire = (params: SessionParams): WireSessionParams => wireSessionParams(params, features.httpMcp);

  return {
    features,
    closed: connection.closed,
    async newSession(params) {
      const answer = await call(methods.agent.session.new, wire(params));
      return sessionInfo(answer.sessionId, answer.modes);
    },
    async resumeSession(sessionId, params) {
      const answer = await call(methods.agent.session.resume, { sessionId, ...wire(params) });
      return sessionInfo(sessionId, answer.modes);
    },
    async setMode(sessionId, modeId) {
      await call(methods.agent.session.setMode, { sessionId, modeId });
    },
    async prompt(sessionId, text) {
      const answer = await call(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: 'text', text }],
      });
      return answer.stopReason;
    },
    async cancel(sessionId) {
      await agent.notify(methods.agent.session.cancel, { sessionId });
    },
    close: () => connection.close(),
  };
}

/** MCP servers by URL are only sent to an agent that accepts them. */
function wireSessionParams({ cwd, mcpServers }: SessionParams, httpMcp: boolean): WireSessionParams {
  return {
    cwd,
    mcpServers: httpMcp ? mcpServers.map(({ name, url }) => ({ type: 'http', name, url, headers: [] })) : [],
  };
}

/** What the user should see beyond the agent's own title: the command it runs, or the files it touches. */
function toolDetail(input: unknown, locations: readonly { path: string }[] | null | undefined): string | undefined {
  const { command, args } = (input ?? {}) as { command?: unknown; args?: unknown };
  const words = [command, ...(Array.isArray(args) ? args : [])].filter((word) => typeof word === 'string');
  if (typeof command === 'string') return words.join(' ');
  if (Array.isArray(command) && command.every((word) => typeof word === 'string')) return command.join(' ');
  const paths = (locations ?? []).map(({ path }) => path);
  return paths.length ? paths.join(', ') : undefined;
}

/** Agents put the useful part of an error in `data`, as text or under `details` or `message`. */
function errorDetail(data: unknown): string | undefined {
  if (typeof data === 'string') return data.trim() || undefined;
  const { details, message } = (data ?? {}) as { details?: unknown; message?: unknown };
  const text = typeof details === 'string' ? details : typeof message === 'string' ? message : '';
  return text.trim().slice(0, MAX_ERROR_DETAIL) || undefined;
}

function sessionInfo(sessionId: string, modes: SessionModes | null | undefined): SessionInfo {
  return {
    sessionId,
    currentMode: modes?.currentModeId,
    availableModes: modes?.availableModes.map(({ id }) => id) ?? [],
  };
}

/**
 * The protocol has no field for a tool call's MCP server; Claude's agent reports it in `_meta`. The title
 * is not used: the agent writes it from what the model asked for.
 */
function mcpServerOf(meta: unknown): string | undefined {
  for (const hint of MCP_SERVER_HINTS) {
    const name = hint(meta);
    if (typeof name === 'string') return name;
  }
  return undefined;
}
