import type { PermissionAsk } from '../../agent-runs';

/** What pages see of a run is declared with the channel's contract; the server reads it from here. */
export {
  ACTIVE_RUN_STATES,
  type AgentRun,
  type AgentRunState,
  isActiveRun,
  type PermissionAsk,
  type PermissionChoice,
  type ThreadRef,
  type TranscriptEntry,
} from '../../agent-runs';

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
