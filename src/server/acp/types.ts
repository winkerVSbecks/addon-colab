export const ACTIVE_RUN_STATES: readonly AgentRunState[] = ['queued', 'starting', 'working', 'needs_permission'];

/** How to start an agent that speaks ACP over stdio. */
export interface AgentCommand {
  /** Stable id, e.g. the agent's id in the ACP registry. */
  id: string;
  /** Shown to the user. */
  name: string;
  command: string;
  args?: readonly string[];
  /** Added to the dev server's own environment. */
  env?: Readonly<Record<string, string>>;
  /**
   * The session mode to ask for (an id the agent offers, such as Claude's `acceptEdits`). Left alone when
   * absent or when the agent does not offer it, so the agent then runs in whatever mode it starts in.
   */
  mode?: string;
}

/** A thread in a collection. */
export interface ThreadRef {
  collectionId: string;
  threadId: string;
}

/**
 * - `queued`: waiting for the run before it.
 * - `starting`: connecting to the agent or opening the thread's session.
 * - `working`: the agent's turn is in progress.
 * - `needs_permission`: the agent asked before acting and waits for `answerPermission`.
 * - `done`: the turn ended normally.
 * - `stopped`: stopped by `stop`, before or during its turn.
 * - `failed`: see `error`.
 */
export type AgentRunState = 'queued' | 'starting' | 'working' | 'needs_permission' | 'done' | 'stopped' | 'failed';

export interface PermissionChoice {
  optionId: string;
  name: string;
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
}

/** What the agent asked before acting. */
export interface PermissionAsk {
  /** Names this request; give it back to `answerPermission`. */
  requestId: string;
  /** What it wants to do, e.g. "Edit src/Button.tsx", in the agent's words. */
  title: string;
  /** The kind of tool, as the agent classes it: `execute`, `edit`, `read`… */
  kind?: string;
  /** What the tool is given, when it is a command or files: the command line, or the paths. */
  detail?: string;
  options: PermissionChoice[];
}

/** One agent turn on one thread. A thread has at most one run that is not finished. */
export interface AgentRun extends ThreadRef {
  id: string;
  /** `AgentCommand.id` of the agent that runs it. */
  agentId: string;
  state: AgentRunState;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  /** The session mode in effect, when the agent reports modes. */
  mode?: string;
  /** The latest thing the agent said it is doing (a tool call's title). */
  activity?: string;
  /** Present exactly while `state` is `needs_permission`. */
  permission?: PermissionAsk;
  /** Why it failed, for the user. */
  error?: string;
}

/** The parts of an agent's `initialize` answer the runner acts on. */
export interface AgentFeatures {
  /** Accepts MCP servers given by URL (`mcpCapabilities.http`). */
  httpMcp: boolean;
  /** Can continue a session after a restart without replaying it (`sessionCapabilities.resume`). */
  resume: boolean;
}

export interface SessionInfo {
  sessionId: string;
  currentMode?: string;
  availableModes: string[];
}

/** An MCP server the agent should connect to, by URL. */
export interface HttpMcpServer {
  name: string;
  url: string;
}

export interface SessionParams {
  cwd: string;
  mcpServers: readonly HttpMcpServer[];
}

/** What the agent reports during a turn, reduced to what a run shows. */
export type TurnUpdate = { type: 'activity'; title: string } | { type: 'message'; text: string };

export type TurnEnd = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

export interface AgentLinkHandlers {
  onUpdate(sessionId: string, update: TurnUpdate): void;
  /**
   * Resolves with the chosen option's id, or `null` to cancel the request. `mcpServer`: the MCP server
   * the tool belongs to, by the name it was given to the agent under, when the agent says so.
   */
  onPermission(
    sessionId: string,
    ask: Omit<PermissionAsk, 'requestId'> & { mcpServer?: string },
  ): Promise<string | null>;
}

/** A live connection to one agent process. Every method rejects once the agent is gone. */
export interface AgentLink {
  readonly features: AgentFeatures;
  /** Resolves when the connection ends, however it ends. */
  readonly closed: Promise<void>;
  newSession(params: SessionParams): Promise<SessionInfo>;
  resumeSession(sessionId: string, params: SessionParams): Promise<SessionInfo>;
  setMode(sessionId: string, modeId: string): Promise<void>;
  /** Runs one turn; resolves when it ends. */
  prompt(sessionId: string, text: string): Promise<TurnEnd>;
  /** Asks the agent to end the session's turn; `prompt` then resolves with `cancelled`. */
  cancel(sessionId: string): Promise<void>;
  close(): void;
}

/** Starts an agent and connects to it. Rejects when it cannot be started or does not speak ACP. */
export type AgentConnector = (handlers: AgentLinkHandlers) => Promise<AgentLink>;

/** Whether a run is still waiting or working. */
export function isActiveRun(run: Pick<AgentRun, 'state'>): boolean {
  return ACTIVE_RUN_STATES.includes(run.state);
}
