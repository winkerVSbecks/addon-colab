/** Safe to import anywhere: no Node APIs. */
import { type ChannelLike, decodeCollectionMessage, encodeCollectionMessage } from './channel';
import { ADDON_ID } from './constants';

/** Browser → server. Payload: `{ id, payload }`, `payload` an encoded `{ op, args }`. Send with `requestAgentRuns`. */
export const AGENT_RUNS_REQUEST = `${ADDON_ID}/agent-runs-request`;
/** Server → browser: the answer to the request with the same `id`. */
export const AGENT_RUNS_RESPONSE = `${ADDON_ID}/agent-runs-response`;
/** Server → browser, on every change: an encoded `AgentRunsState`. */
export const AGENT_RUNS_CHANGED = `${ADDON_ID}/agent-runs-changed`;
export const ACTIVE_RUN_STATES: readonly AgentRunState[] = ['queued', 'starting', 'working', 'needs_permission'];
export const AGENT_RUN_OPERATIONS = ['state', 'send', 'stop', 'stopAll', 'transcript', 'answerPermission'] as const;
export const NO_AGENT_RUNS: AgentRunsState = { enabled: false, agents: [], runs: [] };
/** The most threads one `send` may name. */
export const MAX_THREADS_PER_SEND = 200;
/** Milliseconds a request waits for the dev server. */
const DEFAULT_TIMEOUT = 5000;
/** Sending may wait for the list of agents to be read first. */
export const SEND_TIMEOUT = 20_000;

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
  /**
   * The chat it is part of: one session with the agent. A thread sent alone keeps its chat from run to
   * run; threads sent together share one, and then change state together.
   */
  chatId: string;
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
  /** How many transcript entries the thread's chat has had: a page reads the transcript again when it grows. */
  steps?: number;
}

/**
 * One line of a chat's transcript: `sent` (what the agent was given), `message` (what it said), `tool`
 * (what it did), `permission` (what it asked and the answer), `end` (how a run ended).
 */
export interface TranscriptEntry {
  at: string;
  kind: 'sent' | 'message' | 'tool' | 'permission' | 'end';
  text: string;
}

/** An agent the user can send threads to. */
export interface AgentChoice {
  id: string;
  name: string;
}

export interface AgentRunsState {
  /** Whether this dev server can run agents at all. When `false`, every operation but `state` fails. */
  enabled: boolean;
  /** The agents to choose from; the first is the default. */
  agents: AgentChoice[];
  /** Threads sent together share one chat with the agent, instead of each having its own. */
  together?: boolean;
  /** The latest run of every thread that has had one, oldest first. */
  runs: AgentRun[];
}

export interface AgentRunOperations {
  state: { args: void; result: AgentRunsState };
  /** One run per thread, in the order given. A thread whose run is not finished keeps it. */
  send: { args: { collectionId: string; threadIds: string[]; agentId?: string }; result: { runs: AgentRun[] } };
  stop: { args: { runId: string }; result: { stopped: boolean } };
  /** Stops every run of the collection that is waiting or working. */
  stopAll: { args: { collectionId: string }; result: { stopped: true } };
  /** A chat with the agent so far, over all its runs: `chatId` as its runs carry it. */
  transcript: { args: { chatId: string }; result: { entries: TranscriptEntry[] } };
  /** `optionId: null` refuses the request. */
  answerPermission: {
    args: { runId: string; requestId: string; optionId: string | null };
    result: { answered: boolean };
  };
}

export type AgentRunOperation = keyof AgentRunOperations;

export type AgentRunErrorCode = 'DISABLED' | 'INVALID_INPUT' | 'NOT_FOUND' | 'UNKNOWN_OPERATION' | 'INTERNAL';

export interface AgentRunsRequest {
  id: string;
  payload: string;
}
export type AgentRunsResponseBody<Op extends AgentRunOperation = AgentRunOperation> =
  | { success: true; result: AgentRunOperations[Op]['result'] }
  | { success: false; error: string; code: AgentRunErrorCode };

/** Rejection from `requestAgentRuns`. */
export class AgentRunsRequestError extends Error {
  override readonly name = 'AgentRunsRequestError';
  constructor(
    message: string,
    readonly code: AgentRunErrorCode | 'TIMEOUT',
  ) {
    super(message);
  }
}

/** Whether a run is still waiting or working. */
export function isActiveRun(run: Pick<AgentRun, 'state'>): boolean {
  return ACTIVE_RUN_STATES.includes(run.state);
}

/** Runs an operation on the dev server and resolves with its result. */
export function requestAgentRuns<Op extends AgentRunOperation>(
  channel: ChannelLike,
  op: Op,
  ...[args, options]: AgentRunOperations[Op]['args'] extends void
    ? [args?: undefined, options?: { timeout?: number }]
    : [args: AgentRunOperations[Op]['args'], options?: { timeout?: number }]
): Promise<AgentRunOperations[Op]['result']> {
  const request: AgentRunsRequest = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    payload: encodeCollectionMessage({ op, args }),
  };
  return new Promise((resolve, reject) => {
    const onResponse = (response: AgentRunsRequest): void => {
      if (response?.id !== request.id) return;
      clearTimeout(timer);
      channel.off(AGENT_RUNS_RESPONSE, onResponse);
      const decoded = decodeCollectionMessage<AgentRunsResponseBody<Op>>(response.payload);
      if (!decoded || typeof decoded !== 'object') {
        reject(new AgentRunsRequestError(`Unreadable answer from the dev server (${op})`, 'INTERNAL'));
      } else if (decoded.success) {
        resolve(decoded.result);
      } else {
        reject(new AgentRunsRequestError(decoded.error, decoded.code));
      }
    };
    const timer = setTimeout(() => {
      channel.off(AGENT_RUNS_RESPONSE, onResponse);
      reject(new AgentRunsRequestError(`Timed out waiting for the dev server (${op})`, 'TIMEOUT'));
    }, options?.timeout ?? DEFAULT_TIMEOUT);
    channel.on(AGENT_RUNS_RESPONSE, onResponse);
    channel.emit(AGENT_RUNS_REQUEST, request);
  });
}

/** Returns an unsubscribe function. A dev server that does not answer counts as `NO_AGENT_RUNS`. */
export function followAgentRuns(channel: ChannelLike, listener: (state: AgentRunsState) => void): () => void {
  let stopped = false;
  const onChanged = (message: unknown): void => {
    const state = decodeCollectionMessage<unknown>(message);
    if (!stopped && isState(state)) listener(state);
  };
  channel.on(AGENT_RUNS_CHANGED, onChanged);
  requestAgentRuns(channel, 'state').then(
    (state) => !stopped && isState(state) && listener(state),
    () => !stopped && listener(NO_AGENT_RUNS),
  );
  return () => {
    stopped = true;
    channel.off(AGENT_RUNS_CHANGED, onChanged);
  };
}

function isState(value: unknown): value is AgentRunsState {
  const state = value as Partial<AgentRunsState> | null;
  return !!state && typeof state.enabled === 'boolean' && Array.isArray(state.agents) && Array.isArray(state.runs);
}
