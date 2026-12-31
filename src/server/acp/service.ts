import type { AgentRunsState } from '../../agent-runs';
import { MAX_MESSAGE_LENGTH } from '../../collection-file';
import type { AgentActivity } from '../agent-activity';
import { describeUncommented } from '../agent-hook';
import type { CollectionStore } from '../collection-store';
import { summarizeThread } from '../mcp/format';
import type { StoryIndex } from '../mcp/tools';
import { startAgent } from './agent-process';
import { type AgentCatalog, fixedCatalog } from './catalog';
import { threadPrompt } from './prompt';
import { type AgentRunnerOptions, createAgentRunner, type SendRequest } from './runner';
import { type AgentCommand, type AgentRun, isActiveRun, type ThreadRef, type TranscriptEntry } from './types';

/** The name agents see the CoLab MCP server under; the same one the README tells people to use. */
export const COLAB_MCP_NAME = 'storybook-colab';
const NO_REPLY = 'The agent finished its turn without writing a reply.';

/** Thrown by service operations; `code` is what the channel sends to the page. */
export class AgentServiceError extends Error {
  override readonly name = 'AgentServiceError';
  constructor(
    message: string,
    readonly code: 'DISABLED' | 'NOT_FOUND' | 'INVALID_INPUT',
  ) {
    super(message);
  }
}

export interface AgentService {
  state(): AgentRunsState;
  /** Calls `listener` with `state()` after every change. Returns an unsubscribe function. */
  subscribe(listener: (state: AgentRunsState) => void): () => void;
  /** Fails with `NOT_FOUND` and starts nothing when a thread or the agent does not exist. */
  send(request: SendRequest): Promise<AgentRun[]>;
  stop(runId: string): boolean;
  /** With `collectionId`, only that collection's runs. */
  stopAll(collectionId?: string): void;
  /** A thread's chat with the agent so far; empty when it has had none. */
  transcript(thread: ThreadRef): TranscriptEntry[];
  answerPermission(runId: string, requestId: string, optionId: string | null): boolean;
  close(): void;
}

export interface AgentServiceOptions {
  /** The agents to offer; the first is the default. */
  agents: readonly AgentCommand[] | AgentCatalog;
  /** The project root: where agents work. */
  cwd: string;
  /** The dev server's own CoLab MCP endpoint, e.g. `http://localhost:6006/colab/mcp`. */
  mcpUrl: string;
  store: Pick<CollectionStore, 'get' | 'addReply' | 'findStory' | 'threadMatch'>;
  activity: AgentActivity;
  stories: () => Promise<StoryIndex>;
  clientInfo: { name: string; version: string };
  /** How an agent is started. Default: as a child process. */
  connect?: AgentRunnerOptions['connect'];
}

type StoredCollection = Awaited<ReturnType<CollectionStore['get']>>;

interface FoundThread {
  collection: StoredCollection;
  thread: StoredCollection['threads'][number];
}

export function createAgentService(options: AgentServiceOptions): AgentService {
  const { store, activity } = options;
  const catalog = 'resolve' in options.agents ? options.agents : fixedCatalog(options.agents);
  const listeners = new Set<(state: AgentRunsState) => void>();

  const threadOf = async ({ collectionId, threadId }: ThreadRef): Promise<FoundThread | undefined> => {
    try {
      const collection = await store.get({ id: collectionId });
      const thread = collection.threads.find(({ id }) => id === threadId);
      return thread ? { collection, thread } : undefined;
    } catch {
      return undefined;
    }
  };

  const runner = createAgentRunner({
    resolveAgent: catalog.resolve,
    connect:
      options.connect ??
      ((agent, handlers, signal) =>
        startAgent(agent, handlers, { cwd: options.cwd, clientInfo: options.clientInfo, signal })),
    cwd: options.cwd,
    mcpServers: [{ name: COLAB_MCP_NAME, url: options.mcpUrl }],
    async prompt(ref, { continued, mcp }) {
      const found = await threadOf(ref);
      if (!found) return undefined;
      const index = await options.stories().catch((): StoryIndex => ({}));
      const lookup = (storyId: string): StoryIndex[string] | undefined =>
        Object.hasOwn(index, storyId) ? index[storyId] : undefined;
      const thread = summarizeThread(found.thread, found.collection, lookup, store.threadMatch);
      return threadPrompt({ thread: { ...thread }, continued, mcp: mcp ? { name: COLAB_MCP_NAME } : undefined });
    },
    /** The same check the end-of-turn hook makes for agents the user runs themself. */
    async followUp() {
      const changes = await activity.uncommented(store, { remind: true });
      if (!changes.length) return undefined;
      return { text: describeUncommented(changes), note: 'Asked it to comment on the stories it changed' };
    },
    /** A thread must not end in silence: when the agent did not answer in it, its last words go there. */
    async finished(run, { message }) {
      const found = await threadOf(run);
      if (!found) return;
      const since = run.startedAt ?? run.createdAt;
      const answered = found.thread.replies.some((reply) => reply.author === 'agent' && reply.createdAt >= since);
      if (answered) return;
      await store.addReply({
        collectionId: run.collectionId,
        threadId: run.threadId,
        reply: { author: 'agent', body: (message || NO_REPLY).slice(0, MAX_MESSAGE_LENGTH) },
      });
    },
  });

  const state = (): AgentRunsState => ({
    enabled: true,
    agents: catalog.agents().map(({ id, name }) => ({ id, name })),
    runs: runner.runs(),
  });

  const announce = (): void => {
    const current = state();
    for (const listener of listeners) listener(current);
  };

  // While a run works, edits seen in hot updates are the agent's; once none does, they are not.
  let working = false;
  runner.subscribe((runs) => {
    const now = runs.some((run) => isActiveRun(run) && run.state !== 'queued');
    if (now) activity.contact();
    else if (working) activity.endTurn();
    working = now;
    announce();
  });
  const unfollow = catalog.subscribe(announce);

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async send(request) {
      if (request.agentId !== undefined && !(await catalog.resolve(request.agentId))) {
        throw new AgentServiceError(`There is no agent "${request.agentId}".`, 'NOT_FOUND');
      }
      for (const threadId of request.threadIds) {
        if (!(await threadOf({ collectionId: request.collectionId, threadId }))) {
          throw new AgentServiceError(
            `There is no thread "${threadId}" in collection "${request.collectionId}".`,
            'NOT_FOUND',
          );
        }
      }
      if (!(await catalog.resolve(request.agentId))) {
        throw new AgentServiceError('No agent is available. Check the `agents` option and the terminal.', 'NOT_FOUND');
      }
      return runner.send(request);
    },
    stop: runner.stop,
    stopAll: runner.stopAll,
    transcript: runner.transcript,
    answerPermission: runner.answerPermission,
    close() {
      unfollow();
      return runner.close();
    },
  };
}

/** The service of a dev server that runs no agents: it says so and refuses everything else. */
export function disabledAgentService(): AgentService {
  const refuse = (): never => {
    throw new AgentServiceError('This Storybook is not set up to run agents.', 'DISABLED');
  };
  return {
    state: () => ({ enabled: false, agents: [], runs: [] }),
    subscribe: () => () => {},
    send: async () => refuse(),
    stop: refuse,
    stopAll: refuse,
    transcript: refuse,
    answerPermission: refuse,
    close: () => {},
  };
}
