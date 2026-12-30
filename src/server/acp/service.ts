import type { AgentRunsState } from '../../agent-runs';
import { MAX_MESSAGE_LENGTH } from '../../collection-file';
import type { AgentActivity } from '../agent-activity';
import { describeUncommented } from '../agent-hook';
import type { CollectionStore } from '../collection-store';
import { summarizeThread } from '../mcp/format';
import type { StoryIndex } from '../mcp/tools';
import { startAgent } from './agent-process';
import { threadPrompt } from './prompt';
import { type AgentRunnerOptions, createAgentRunner, type SendRequest } from './runner';
import { type AgentCommand, type AgentRun, isActiveRun, type ThreadRef } from './types';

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
  answerPermission(runId: string, requestId: string, optionId: string | null): boolean;
  close(): void;
}

export interface AgentServiceOptions {
  /** The agents to offer; the first is the default. */
  agents: readonly AgentCommand[];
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
  const { agents, store, activity } = options;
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
    resolveAgent: (id) => (id === undefined ? agents[0] : agents.find((agent) => agent.id === id)),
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
      return changes.length ? describeUncommented(changes) : undefined;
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
    agents: agents.map(({ id, name }) => ({ id, name })),
    runs: runner.runs(),
  });

  // While a run works, edits seen in hot updates are the agent's; once none does, they are not.
  let working = false;
  runner.subscribe((runs) => {
    const now = runs.some((run) => isActiveRun(run) && run.state !== 'queued');
    if (now) activity.contact();
    else if (working) activity.endTurn();
    working = now;
    const current = state();
    for (const listener of listeners) listener(current);
  });

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async send(request) {
      if (request.agentId !== undefined && !agents.some((agent) => agent.id === request.agentId)) {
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
      return runner.send(request);
    },
    stop: runner.stop,
    stopAll: runner.stopAll,
    answerPermission: runner.answerPermission,
    close: runner.close,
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
    answerPermission: refuse,
    close: () => {},
  };
}
