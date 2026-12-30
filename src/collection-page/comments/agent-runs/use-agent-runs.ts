import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  type AgentChoice,
  type AgentRun,
  type AgentRunsState,
  type TranscriptEntry,
  AgentRunsRequestError,
  followAgentRuns,
  MAX_THREADS_PER_SEND,
  NO_AGENT_RUNS,
  SEND_TIMEOUT,
  requestAgentRuns,
} from '../../../agent-runs';
import type { ChannelLike } from '../../../channel';
import { chooseAgent, useAgentChoice } from './agent-choice';

/** Agent runs as thread rows use them. */
export interface AgentRuns {
  /** This Storybook can run an agent. When `false`, threads show nothing about agents. */
  enabled: boolean;
  /** Threads sent together share one chat with the agent. */
  together: boolean;
  /** The agents to choose from. */
  choices: readonly AgentChoice[];
  /** The id of the agent new runs use: the one chosen at this browser, or the project's first. */
  chosen: string | undefined;
  choose(agentId: string): void;
  /** The name of the agent a run uses, or of the one a new run would use. */
  agentName(run?: AgentRun): string;
  /** This collection's chats: the latest run of every thread that has had one, oldest first. */
  runs: readonly AgentRun[];
  /** A chat with the agent so far: `chatId` as its runs carry it. */
  transcript(chatId: string): Promise<TranscriptEntry[]>;
  /** The thread's latest run, if it has had one. */
  runOf(threadId: string): AgentRun | undefined;
  /** What went wrong asking the dev server about this thread, to show in it. */
  errorOf(threadId: string): string | undefined;
  /** What went wrong the last time several threads were sent at once. */
  sendError: string | undefined;
  /** Sends threads to the agent: one or many. */
  ask(threadIds: readonly string[]): void;
  stop(run: AgentRun): void;
  /** Stops every run of this collection that is waiting or working. */
  stopAll(): void;
  /** Answers the run's permission request; `null` refuses it. */
  answer(run: AgentRun, optionId: string | null): void;
}

/** Not a thread id: where the error of a send of several threads is kept. */
const SEND_ALL = '\u0000send';

export const NO_AGENTS: AgentRuns = {
  enabled: false,
  together: false,
  choices: [],
  chosen: undefined,
  choose: () => {},
  agentName: () => 'The agent',
  runs: [],
  transcript: async () => [],
  runOf: () => undefined,
  errorOf: () => undefined,
  sendError: undefined,
  ask: () => {},
  stop: () => {},
  stopAll: () => {},
  answer: () => {},
};

/** With `active` false (a static build), there are no runs. */
export function useAgentRunsByCollection(channel: ChannelLike, active = true): (collectionId: string) => AgentRuns {
  const [state, setState] = useState<AgentRunsState>(NO_AGENT_RUNS);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const stored = useAgentChoice();

  useEffect(() => {
    if (!active) return;
    return followAgentRuns(channel, setState);
  }, [channel, active]);

  const report = useCallback((threadIds: readonly string[], error?: unknown): void => {
    setErrors((known) => {
      const next = new Map(known);
      for (const id of threadIds) {
        if (error === undefined) next.delete(id);
        else next.set(id, describe(error));
      }
      return next;
    });
  }, []);

  // An error is about what was asked last: once the thread's run moves on, it no longer holds.
  const stamps = useRef(new Map<string, string>());
  useEffect(() => {
    const moved: string[] = [];
    const next = new Map<string, string>();
    for (const run of state.runs) {
      const key = run.collectionId + '\n' + run.threadId;
      next.set(key, `${run.id}:${run.state}`);
      if (stamps.current.has(key) && stamps.current.get(key) !== next.get(key)) moved.push(key);
    }
    stamps.current = next;
    if (moved.length) report(moved);
  }, [state.runs, report]);

  return useMemo(() => {
    // Nothing to send to, e.g. the registry could not be read: say nothing about agents.
    if (!active || !state.enabled || state.agents.length === 0) return () => NO_AGENTS;
    const names = new Map(state.agents.map(({ id, name }) => [id, name]));
    // A choice the project no longer offers gives way to its default.
    const chosen = stored !== null && names.has(stored) ? stored : state.agents[0]?.id;
    const made = new Map<string, AgentRuns>();
    const make = (collectionId: string): AgentRuns => {
      const key = (threadId: string): string => collectionId + '\n' + threadId;
      const own = state.runs.filter((run) => run.collectionId === collectionId);
      const runs = new Map(own.map((run) => [run.threadId, run]));
      const failed =
        (threadIds: readonly string[]) =>
        (error: unknown): void =>
          report(threadIds.map(key), error);
      return {
        enabled: true,
        together: state.together === true,
        choices: state.agents,
        chosen,
        choose: chooseAgent,
        agentName: (run) => names.get(run ? run.agentId : (chosen ?? '')) ?? 'The agent',
        runs: own,
        transcript: (chatId) => requestAgentRuns(channel, 'transcript', { chatId }).then(({ entries }) => entries),
        runOf: (threadId) => runs.get(threadId),
        errorOf: (threadId) => errors.get(key(threadId)),
        sendError: errors.get(key(SEND_ALL)),
        ask(threadIds) {
          const several = threadIds.length > 1 ? [SEND_ALL] : [];
          report([...threadIds, ...several].map(key));
          for (let start = 0; start < threadIds.length; start += MAX_THREADS_PER_SEND) {
            const batch = threadIds.slice(start, start + MAX_THREADS_PER_SEND);
            requestAgentRuns(
              channel,
              'send',
              { collectionId, threadIds: batch, agentId: chosen },
              { timeout: SEND_TIMEOUT },
            ).catch(failed([...batch, ...several]));
          }
        },
        stop(run) {
          requestAgentRuns(channel, 'stop', { runId: run.id }).catch(failed([run.threadId]));
        },
        stopAll() {
          requestAgentRuns(channel, 'stopAll', { collectionId }).catch(failed([SEND_ALL]));
        },
        answer(run, optionId) {
          if (!run.permission) return;
          const { requestId } = run.permission;
          requestAgentRuns(channel, 'answerPermission', { runId: run.id, requestId, optionId }).catch(
            failed([run.threadId]),
          );
        },
      };
    };
    return (collectionId) => {
      let agents = made.get(collectionId);
      if (!agents) made.set(collectionId, (agents = make(collectionId)));
      return agents;
    };
  }, [active, state, errors, stored, channel, report]);
}

/** The agent runs of one collection. */
export function useAgentRuns(channel: ChannelLike, collectionId: string, active = true): AgentRuns {
  const byCollection = useAgentRunsByCollection(channel, active);
  return useMemo(() => byCollection(collectionId), [byCollection, collectionId]);
}

function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const unreachable = error instanceof AgentRunsRequestError && error.code === 'TIMEOUT';
  return unreachable ? `Could not reach the dev server: ${message}` : message;
}
