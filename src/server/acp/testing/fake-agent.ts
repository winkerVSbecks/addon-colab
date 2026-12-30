/** A scripted agent in the test's own process, connected to the real client code. */
import {
  agent,
  type AgentApp,
  methods,
  PROTOCOL_VERSION,
  type RequestPermissionResponse,
  type SessionUpdate,
} from '@agentclientprotocol/sdk';

import { connectAgent } from '../session';
import type { AgentCommand, AgentLink, AgentLinkHandlers, PermissionChoice, TurnEnd } from '../types';

export const ALLOW_OR_REJECT: PermissionChoice[] = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
];

/** One `session/prompt` as the script sees it. */
export interface FakeTurn {
  sessionId: string;
  text: string;
  /** Resolves when the client cancels the turn. */
  cancelled: Promise<void>;
  say(text: string): Promise<void>;
  tool(title: string): Promise<void>;
  /**
   * Asks permission; resolves with the chosen option id, or `null` when the client cancelled the request.
   * `mcpServer`: the tool belongs to this MCP server, said the way Claude's agent says it.
   */
  ask(
    title: string,
    options?: PermissionChoice[],
    mcpServer?: string,
    tool?: { kind?: 'execute' | 'edit'; rawInput?: unknown },
  ): Promise<string | null>;
}

export interface FakeAgentScript {
  httpMcp?: boolean;
  resume?: boolean;
  modes?: { current: string; available: string[] };
  /** What a prompt does. Default: ends the turn at once. */
  onPrompt?(turn: FakeTurn): Promise<TurnEnd | void> | TurnEnd | void;
  /** Throw from here to refuse `session/new`. */
  onNewSession?(): void;
}

export interface FakeAgent {
  app: AgentApp;
  /** What the client asked for, in order. */
  calls: {
    newSessions: { cwd: string; mcpServers: unknown[] }[];
    resumed: string[];
    modes: { sessionId: string; modeId: string }[];
    prompts: { sessionId: string; text: string }[];
    cancels: string[];
  };
  /** Every link opened by `connect`, newest last. */
  links: AgentLink[];
  /** An `AgentRunnerOptions.connect` that connects to this agent. */
  connect(agent: AgentCommand, handlers: AgentLinkHandlers): Promise<AgentLink>;
}

export function createFakeAgent(script: FakeAgentScript = {}): FakeAgent {
  const calls: FakeAgent['calls'] = { newSessions: [], resumed: [], modes: [], prompts: [], cancels: [] };
  const links: AgentLink[] = [];
  const cancel = new Map<string, () => void>();
  let sessions = 0;
  let toolCalls = 0;
  const modes = script.modes && {
    currentModeId: script.modes.current,
    availableModes: script.modes.available.map((id) => ({ id, name: id })),
  };

  const app = agent({ name: 'fake-agent' })
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        mcpCapabilities: { http: script.httpMcp ?? true },
        sessionCapabilities: script.resume ? { resume: {} } : {},
      },
    }))
    .onRequest(methods.agent.session.new, ({ params }) => {
      script.onNewSession?.();
      calls.newSessions.push({ cwd: params.cwd, mcpServers: params.mcpServers });
      return { sessionId: `session-${++sessions}`, ...(modes ? { modes } : {}) };
    })
    .onRequest(methods.agent.session.resume, ({ params }) => {
      calls.resumed.push(params.sessionId);
      return modes ? { modes } : {};
    })
    .onRequest(methods.agent.session.setMode, ({ params }) => {
      calls.modes.push({ sessionId: params.sessionId, modeId: params.modeId });
      return {};
    })
    .onNotification(methods.agent.session.cancel, ({ params }) => {
      calls.cancels.push(params.sessionId);
      cancel.get(params.sessionId)?.();
    })
    .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
      const { sessionId } = params;
      const text = params.prompt.map((block) => (block.type === 'text' ? block.text : '')).join('');
      calls.prompts.push({ sessionId, text });
      const cancelled = new Promise<void>((resolve) => cancel.set(sessionId, resolve));
      const update = (update: SessionUpdate): Promise<void> =>
        client.notify(methods.client.session.update, { sessionId, update });
      const end = await script.onPrompt?.({
        sessionId,
        text,
        cancelled,
        say: (said) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: said } }),
        tool: (title) => update({ sessionUpdate: 'tool_call', toolCallId: `call-${++toolCalls}`, title }),
        async ask(title, options = ALLOW_OR_REJECT, mcpServer, tool = {}) {
          const answer = await client.request<RequestPermissionResponse>(methods.client.session.requestPermission, {
            sessionId,
            toolCall: {
              toolCallId: `call-${++toolCalls}`,
              title,
              ...tool,
              ...(mcpServer ? { _meta: { claudeCode: { mcpServer: { name: mcpServer } } } } : {}),
            },
            options,
          });
          return answer.outcome.outcome === 'selected' ? answer.outcome.optionId : null;
        },
      });
      cancel.delete(sessionId);
      return { stopReason: end ?? 'end_turn' };
    });

  return {
    app,
    calls,
    links,
    async connect(_agent, handlers) {
      const link = await connectAgent(app, handlers, { clientInfo: { name: 'test', version: '0' } });
      links.push(link);
      return link;
    },
  };
}
