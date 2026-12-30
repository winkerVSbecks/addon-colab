import { randomUUID } from 'node:crypto';

import { createPermissionQueue, type PermissionQueue } from './permission-queue';
import { describeAgentError } from './session';
import {
  type AgentCommand,
  type AgentLink,
  type AgentLinkHandlers,
  type AgentRun,
  type HttpMcpServer,
  type PermissionAsk,
  isActiveRun,
  type SessionInfo,
  type ThreadRef,
  type TranscriptEntry,
  type TurnEnd,
} from './types';

const END_ERRORS: Partial<Record<TurnEnd, string>> = {
  max_tokens: 'The agent ran out of room in its context before finishing.',
  max_turn_requests: 'The agent reached its limit of steps before finishing.',
  refusal: 'The agent declined to continue.',
};

/** A transcript keeps only its latest entries. */
const MAX_ENTRIES = 400;
const MAX_ENTRY_TEXT = 8000;
/** What the agent writes about a tool call is shown to every page: keep it short. */
const MAX_TITLE = 300;
const MAX_OPTION_NAME = 100;
const MAX_DETAIL = 1000;
const DEFAULT_STOP_GRACE = 5000;
const DEFAULT_IDLE_CLOSE = 15 * 60_000;
const STOPPED = new Error('The run was stopped.');

const END_NOTES: Partial<Record<AgentRun['state'], string>> = { done: 'Finished', stopped: 'Stopped' };

export interface AgentRunnerOptions {
  /** The agent to use for a run: `id` as given to `send`, or the default when absent. */
  resolveAgent(id: string | undefined): Promise<AgentCommand | undefined> | AgentCommand | undefined;
  /** Starts an agent. Called once per agent; again after its process has gone. */
  /** `signal` aborts when the runner closes: an agent still starting must end with it. */
  connect(agent: AgentCommand, handlers: AgentLinkHandlers, signal: AbortSignal): Promise<AgentLink>;
  /** The working directory of every session: the project root. */
  cwd: string;
  /** MCP servers every session gets, when the agent accepts servers by URL. */
  mcpServers?: readonly HttpMcpServer[];
  /**
   * The text of a thread's turn, or `undefined` when the thread is gone. `continued`: its session
   * already had a turn. `mcp`: the session was given `mcpServers`.
   */
  prompt(thread: ThreadRef, context: { continued: boolean; mcp: boolean }): Promise<string | undefined>;
  /**
   * After a turn that ended normally: one more turn in the same session, at most once per run. `note` is
   * what the transcript says was asked. Its failure is logged, not the run's.
   */
  followUp?(run: AgentRun): Promise<FollowUp | undefined>;
  /**
   * After a run ended `done`. `message` is the agent's answer: what it last said in the turn it was sent.
   * Its failure is logged, not the run's.
   */
  finished?(run: AgentRun, result: { message: string }): Promise<void> | void;
  /** Milliseconds without a run after which agent processes are ended. Default 15 minutes; 0 keeps them. */
  idleClose?: number;
  /** Milliseconds a stopped turn gets to end before the agent's process is ended. Default 5000. */
  stopGrace?: number;
  now?: () => Date;
}

export interface FollowUp {
  text: string;
  note: string;
}

export interface SendRequest {
  collectionId: string;
  /** One thread or many; each gets its own run. */
  threadIds: readonly string[];
  /** Which agent; the default when absent. */
  agentId?: string;
}

export interface AgentRunner {
  /**
   * Queues a run for each thread and returns them in the order given. A thread that already has a run
   * waiting or working keeps that run, so sending twice does not run twice.
   */
  send(request: SendRequest): Promise<AgentRun[]>;
  /** Stops a run: a queued one never starts, a working one has its turn cancelled. `false` when it is not active. */
  stop(runId: string): boolean;
  /** Stops every run that is waiting or working; with `collectionId`, only that collection's. */
  stopAll(collectionId?: string): void;
  /** Answers a permission request with one of its options, or `null` to refuse. `false` when nothing matches. */
  answerPermission(runId: string, requestId: string, optionId: string | null): boolean;
  /** The latest run of every thread that has had one, oldest first. */
  runs(): AgentRun[];
  /** Everything that happened in a thread's chat, over all its runs, oldest first. */
  transcript(thread: ThreadRef): TranscriptEntry[];
  /** Calls `listener` with `runs()` after every change. Returns an unsubscribe function. */
  subscribe(listener: (runs: AgentRun[]) => void): () => void;
  /** Stops everything and ends every agent process. */
  close(): void;
}

interface Session {
  agentId: string;
  sessionId: string;
  /** The link it was opened on; another link means the agent restarted since. */
  link: AgentLink;
  turns: number;
}

interface Turn {
  run: AgentRun;
  link?: AgentLink;
  sessionId?: string;
  /** What the agent said since its last tool call. */
  message: string;
  stopping: boolean;
  asks: PermissionQueue;
  /** Rejects with `STOPPED` once the turn must not be waited for any longer. */
  halted: Promise<never>;
  halt: () => void;
  grace?: ReturnType<typeof setTimeout>;
}

/** A permission request as the agent made it, with the MCP server its tool belongs to when it says so. */
type AskedPermission = Parameters<AgentLinkHandlers['onPermission']>[1];

export function createAgentRunner(options: AgentRunnerOptions): AgentRunner {
  const now = options.now ?? (() => new Date());
  const mcpServers = options.mcpServers ?? [];
  /** The latest run of each thread, by `threadKey`. */
  const latest = new Map<string, AgentRun>();
  const queue: AgentRun[] = [];
  const sessions = new Map<string, Session>();
  const links = new Map<string, Promise<AgentLink>>();
  const open = new Set<AgentLink>();
  const closing = new AbortController();
  const idleClose = options.idleClose ?? DEFAULT_IDLE_CLOSE;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<(runs: AgentRun[]) => void>();
  const transcripts = new Map<string, TranscriptEntry[]>();
  let current: Turn | undefined;
  let closed = false;

  /** How many transcript entries each thread's chat has had, by `threadKey`. */
  const steps = new Map<string, number>();
  const stopGrace = options.stopGrace ?? DEFAULT_STOP_GRACE;

  const snapshot = (): AgentRun[] =>
    [...latest.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((run) => ({
        ...run,
        ...(steps.has(threadKey(run)) ? { steps: steps.get(threadKey(run)) } : {}),
        ...(run.permission ? { permission: { ...run.permission } } : {}),
      }));

  const publish = (): void => {
    const runs = snapshot();
    for (const listener of listeners) {
      try {
        listener(runs);
      } catch (error) {
        console.error('[addon-colab] agent run listener failed', error);
      }
    }
  };

  /** Adds to the transcript of the run's thread. The caller publishes. */
  const record = (run: AgentRun, kind: TranscriptEntry['kind'], text: string): void => {
    const key = threadKey(run);
    const entries = transcripts.get(key) ?? [];
    transcripts.set(key, entries);
    entries.push({ at: now().toISOString(), kind, text: text.slice(0, MAX_ENTRY_TEXT) });
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    steps.set(key, (steps.get(key) ?? 0) + 1);
  };

  const change = (run: AgentRun, patch: Partial<AgentRun>): void => {
    Object.assign(run, patch);
    if (!isActiveRun(run)) {
      if (!run.endedAt) record(run, 'end', run.state === 'failed' ? `Failed: ${run.error}` : END_NOTES[run.state]!);
      run.endedAt ??= now().toISOString();
      delete run.permission;
      delete run.activity;
    }
    publish();
  };

  /** Shows the request to answer, or goes back to working when there is none. */
  const showAsk = (run: AgentRun, ask: PermissionAsk | undefined): void => {
    if (!isActiveRun(run)) return;
    change(run, ask ? { state: 'needs_permission', permission: ask } : { state: 'working', permission: undefined });
  };

  const handlers: AgentLinkHandlers = {
    onUpdate(sessionId, update) {
      const turn = current;
      if (!turn || turn.sessionId !== sessionId) return;
      if (update.type === 'message') {
        // Chunks of one message make one entry; a page that shows it reads it again while the run works.
        const last = transcripts.get(threadKey(turn.run))?.at(-1);
        if (turn.message && last?.kind === 'message') {
          last.text = (last.text + update.text).slice(0, MAX_ENTRY_TEXT);
        } else if (update.text.trim()) {
          record(turn.run, 'message', update.text);
          publish();
        }
        turn.message += update.text;
        return;
      }
      turn.message = '';
      if (!isActiveRun(turn.run)) return;
      const title = update.title.slice(0, MAX_TITLE);
      record(turn.run, 'tool', title);
      change(turn.run, { activity: title });
    },
    onPermission(sessionId, asked) {
      const turn = current;
      if (!turn || turn.sessionId !== sessionId || turn.stopping) return Promise.resolve(null);
      const allowed = turn.link && allowedWithoutAsking(asked, turn.link, mcpServers);
      if (allowed) return Promise.resolve(allowed);
      const ask = toPermissionAsk(asked);
      record(turn.run, 'permission', `Asked to: ${ask.title}`);
      const answer = turn.asks.ask(ask);
      // A request behind another changes nothing shown, but the transcript grew.
      publish();
      return answer;
    },
  };

  /** The agent's connection, started on first use and again after it has gone. */
  const linkFor = (agent: AgentCommand): Promise<AgentLink> => {
    let link = links.get(agent.id);
    if (!link) {
      link = options.connect(agent, handlers, closing.signal);
      links.set(agent.id, link);
      const forget = (): void => {
        if (links.get(agent.id) === link) links.delete(agent.id);
      };
      link.then((opened) => {
        open.add(opened);
        const gone = (): void => {
          open.delete(opened);
          forget();
        };
        if (closed) opened.close();
        return opened.closed.then(gone, gone);
      }, forget);
    }
    return link;
  };

  /** The thread's session on this link: the one it has, the same one resumed after a restart, or a new one. */
  const sessionFor = async (run: AgentRun, agent: AgentCommand, link: AgentLink): Promise<Session> => {
    const key = threadKey(run);
    const known = sessions.get(key);
    if (known?.agentId === agent.id && known.link === link) return known;

    const params = { cwd: options.cwd, mcpServers };
    let info: SessionInfo | undefined;
    let turns = 0;
    if (known?.agentId === agent.id && link.features.resume) {
      try {
        info = await link.resumeSession(known.sessionId, params);
        turns = known.turns;
      } catch {
        // The agent no longer has it: start again. The thread itself carries the conversation.
      }
    }
    info ??= await link.newSession(params);

    let mode = info.currentMode;
    if (agent.mode && agent.mode !== mode && info.availableModes.includes(agent.mode)) {
      await link.setMode(info.sessionId, agent.mode);
      mode = agent.mode;
    }
    const session: Session = { agentId: agent.id, sessionId: info.sessionId, link, turns };
    sessions.set(key, session);
    if (mode) change(run, { mode });
    return session;
  };

  const execute = async (turn: Turn): Promise<void> => {
    const { run } = turn;
    change(run, { state: 'starting', startedAt: now().toISOString() });

    const agent = await options.resolveAgent(run.agentId);
    if (!agent) return change(run, { state: 'failed', error: `There is no agent "${run.agentId}".` });
    const link = (turn.link = await wait(turn, linkFor(agent)));
    const session = await wait(turn, sessionFor(run, agent, link));
    turn.sessionId = session.sessionId;

    const mcp = link.features.httpMcp && mcpServers.length > 0;
    const text = await wait(turn, options.prompt(run, { continued: session.turns > 0, mcp }));
    if (text === undefined) return change(run, { state: 'failed', error: 'The thread no longer exists.' });

    record(run, 'sent', `Sent the thread to ${agent.name}${session.turns > 0 ? ' again' : ''}`);
    change(run, { state: 'working' });
    session.turns += 1;
    let end = await wait(turn, link.prompt(session.sessionId, text));
    const answer = turn.message.trim();
    if (end === 'end_turn' && !turn.stopping && options.followUp) {
      const more = await options.followUp({ ...run }).catch((error: unknown) => {
        console.error('[addon-colab] could not prepare the follow-up for the agent', error);
        return undefined;
      });
      if (more !== undefined && !turn.stopping) {
        turn.message = '';
        record(run, 'sent', more.note);
        publish();
        end = await wait(turn, link.prompt(session.sessionId, more.text));
      }
    }

    if (end === 'cancelled' || turn.stopping) return change(run, { state: 'stopped' });
    if (end !== 'end_turn') {
      return change(run, { state: 'failed', error: END_ERRORS[end] ?? `The agent stopped: ${end}.` });
    }
    change(run, { state: 'done' });
    try {
      await options.finished?.({ ...run }, { message: answer || turn.message.trim() });
    } catch (error) {
      console.error('[addon-colab] could not finish the agent run', error);
    }
  };

  const pump = async (): Promise<void> => {
    if (current || closed) return;
    clearTimeout(idle);
    const run = queue.shift();
    if (!run) {
      // An agent nobody uses should not stay running; its chats resume or start again when next sent.
      if (idleClose > 0) idle = setTimeout(() => open.forEach((link) => link.close()), idleClose).unref();
      return;
    }
    let halt!: () => void;
    const halted = new Promise<never>((_resolve, reject) => (halt = () => reject(STOPPED)));
    halted.catch(() => {});
    const asks = createPermissionQueue({
      shown: (ask) => showAsk(run, ask),
      settled(ask, optionId) {
        const chosen = ask.options.find((option) => option.optionId === optionId)?.name;
        record(run, 'permission', chosen ? `You answered: ${chosen}` : 'Not answered');
      },
    });
    const turn: Turn = (current = { run, message: '', stopping: false, asks, halted, halt });
    try {
      await execute(turn);
    } catch (error) {
      if (isActiveRun(run)) {
        change(run, turn.stopping ? { state: 'stopped' } : { state: 'failed', error: describeAgentError(error) });
      }
    } finally {
      clearTimeout(turn.grace);
      turn.asks.refuseAll();
      current = undefined;
    }
    void pump();
  };

  const stopTurn = (turn: Turn): void => {
    if (turn.stopping) return;
    turn.stopping = true;
    turn.asks.refuseAll();
    const { link, sessionId } = turn;
    if (!link || !sessionId || turn.run.state === 'starting') return turn.halt();
    link.cancel(sessionId).catch(() => {});
    // An agent that does not end its turn when asked would block every later run.
    turn.grace = setTimeout(() => {
      link.close();
      turn.halt();
    }, stopGrace);
  };

  const stop = (runId: string): boolean => {
    const queued = queue.findIndex((run) => run.id === runId);
    if (queued !== -1) {
      const [run] = queue.splice(queued, 1);
      change(run!, { state: 'stopped' });
      return true;
    }
    if (current?.run.id !== runId || !isActiveRun(current.run)) return false;
    stopTurn(current);
    return true;
  };

  const stopAll = (collectionId?: string): void => {
    const ours = (run: AgentRun): boolean => collectionId === undefined || run.collectionId === collectionId;
    // Queued first: stopping the working turn would otherwise start the next one.
    for (const run of queue.filter(ours)) stop(run.id);
    if (current && ours(current.run) && isActiveRun(current.run)) stopTurn(current);
  };

  return {
    async send({ collectionId, threadIds, agentId }) {
      if (closed) throw new Error('The agent runner is closed.');
      const agent = await options.resolveAgent(agentId);
      if (!agent) throw new Error(agentId ? `There is no agent "${agentId}".` : 'No agent is configured.');
      const sent: AgentRun[] = [];
      for (const threadId of new Set(threadIds)) {
        const key = threadKey({ collectionId, threadId });
        const existing = latest.get(key);
        if (existing && isActiveRun(existing)) {
          sent.push({ ...existing });
          continue;
        }
        const run: AgentRun = {
          id: randomUUID(),
          collectionId,
          threadId,
          agentId: agent.id,
          state: 'queued',
          createdAt: now().toISOString(),
        };
        latest.set(key, run);
        queue.push(run);
        sent.push({ ...run });
      }
      publish();
      void pump();
      return sent;
    },
    stop,
    stopAll,
    transcript: (thread) => (transcripts.get(threadKey(thread)) ?? []).map((entry) => ({ ...entry })),
    answerPermission(runId, requestId, optionId) {
      return current?.run.id === runId && current.asks.answer(requestId, optionId);
    },
    runs: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      if (closed) return;
      stopAll();
      closed = true;
      // Synchronously: at process exit nothing that is awaited runs any more.
      clearTimeout(idle);
      closing.abort();
      for (const link of open) link.close();
      for (const link of links.values()) link.then((opened) => opened.close()).catch(() => {});
      links.clear();
      sessions.clear();
    },
  };
}

function threadKey({ collectionId, threadId }: ThreadRef): string {
  return `${collectionId}\n${threadId}`;
}

/** Waits for the agent unless the turn is halted first; a wait left behind must not go unhandled. */
function wait<T>(turn: Turn, pending: Promise<T>): Promise<T> {
  pending.catch(() => {});
  return Promise.race([pending, turn.halted]);
}

/**
 * The option to answer with when the tool belongs to a server the session was given: those servers are
 * how the agent is meant to answer, so there is nothing to ask about.
 */
function allowedWithoutAsking(
  { mcpServer, options }: AskedPermission,
  link: AgentLink,
  given: readonly HttpMcpServer[],
): string | undefined {
  if (!link.features.httpMcp || !given.some((server) => server.name === mcpServer)) return undefined;
  return options.find((option) => option.kind === 'allow_once')?.optionId;
}

function toPermissionAsk({ title, kind, detail, options }: AskedPermission): PermissionAsk {
  return {
    requestId: randomUUID(),
    title: title.slice(0, MAX_TITLE),
    ...(kind ? { kind: kind.slice(0, MAX_OPTION_NAME) } : {}),
    ...(detail ? { detail: detail.slice(0, MAX_DETAIL) } : {}),
    options: options.map((option) => ({ ...option, name: option.name.slice(0, MAX_OPTION_NAME) })),
  };
}
