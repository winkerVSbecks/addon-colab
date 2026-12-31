// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { Channel } from 'storybook/internal/channels';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRun, AgentRunsState } from '../../../agent-runs';
import { type AgentService, AgentServiceError, registerAgentRuns } from '../../../server/acp/index';
import { AGENT_CHOICE_STORAGE_KEY, resetAgentChoice } from './agent-choice';
import { type AgentRuns, useAgentRuns } from './use-agent-runs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ENABLED: AgentRunsState = { enabled: true, agents: [{ id: 'claude', name: 'Claude' }], runs: [] };

/** A dev server whose state the test sets, recording what pages ask of it. */
interface FakeServer {
  service: AgentService;
  calls: unknown[][];
  set(next: AgentRunsState): void;
  /** Makes `send` fail with this error; without one, succeed again. */
  failSend(error?: Error): void;
}

const run = (threadId: string, patch: Partial<AgentRun> = {}): AgentRun => ({
  id: 'run-' + threadId,
  collectionId: 'review',
  threadId,
  agentId: 'claude',
  chatId: 'chat-1',
  state: 'working',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...patch,
});

function server(initial: AgentRunsState): FakeServer {
  let state = initial;
  const listeners = new Set<(state: AgentRunsState) => void>();
  const calls: unknown[][] = [];
  let sendError: Error | undefined;
  const service: AgentService = {
    state: () => state,
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    send: async (request) => {
      calls.push(['send', request]);
      if (sendError) throw sendError;
      return [];
    },
    stop: (runId) => (calls.push(['stop', runId]), true),
    stopAll: (collectionId) => void calls.push(['stopAll', collectionId]),
    transcript: (chatId) => [{ at: '2026-01-01T00:00:00.000Z', kind: 'tool', text: 'Read ' + chatId }],
    answerPermission: (...args) => (calls.push(['answer', ...args]), true),
    close: () => {},
  };
  return {
    service,
    calls,
    set(next: AgentRunsState) {
      state = next;
      for (const listener of listeners) listener(state);
    },
    failSend: (error?: Error) => void (sendError = error),
  };
}

let root: Root;
let agents: AgentRuns;
let channel: Channel;

function Probe({ active }: { active: boolean }): null {
  agents = useAgentRuns(channel, 'review', active);
  return null;
}
const render = (active = true): Promise<void> => act(async () => root.render(createElement(Probe, { active })));

beforeEach(() => {
  localStorage.clear();
  resetAgentChoice();
  channel = new Channel({});
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('useAgentRuns', () => {
  it('has no agents until the dev server says it can run one', async () => {
    await render();
    expect(agents.enabled).toBe(false);

    const { service } = server(ENABLED);
    channel = new Channel({});
    registerAgentRuns(channel, service);
    await render();
    await vi.waitFor(() => expect(agents.enabled).toBe(true));
    expect(agents.agentName()).toBe('Claude');
  });

  it('asks nothing of the dev server in a static build', async () => {
    const { service } = server(ENABLED);
    registerAgentRuns(channel, service);
    await render(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(agents.enabled).toBe(false);
  });

  it("follows this collection's runs as they change", async () => {
    const dev = server(ENABLED);
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.enabled).toBe(true));
    expect(agents.runOf('t1')).toBeUndefined();

    await act(async () => dev.set({ ...ENABLED, runs: [run('t1'), run('t2', { collectionId: 'other' })] }));
    await vi.waitFor(() => expect(agents.runOf('t1')).toMatchObject({ state: 'working' }));
    expect(agents.runOf('t2')).toBeUndefined();
  });

  it('sends threads, stops a run and answers its permission request', async () => {
    const asking = run('t1', {
      state: 'needs_permission',
      permission: { requestId: 'request-1', title: 'Run tests', options: [] },
    });
    const dev = server({ ...ENABLED, runs: [asking] });
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.runOf('t1')).toBeDefined());

    agents.ask(['t2', 't3']);
    agents.answer(asking, 'allow');
    agents.stop(asking);
    await vi.waitFor(() => expect(dev.calls).toHaveLength(3));
    expect(dev.calls).toMatchInlineSnapshot(`
      [
        [
          "send",
          {
            "agentId": "claude",
            "collectionId": "review",
            "threadIds": [
              "t2",
              "t3",
            ],
          },
        ],
        [
          "answer",
          "run-t1",
          "request-1",
          "allow",
        ],
        [
          "stop",
          "run-t1",
        ],
      ]
    `);
  });

  it('sends threads to the agent chosen at this browser, and remembers it', async () => {
    const dev = server({
      ...ENABLED,
      agents: [
        { id: 'claude', name: 'Claude' },
        { id: 'codex', name: 'Codex' },
      ],
    });
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.chosen).toBe('claude'));

    await act(async () => agents.choose('codex'));
    expect(agents).toMatchObject({ chosen: 'codex' });
    expect(agents.agentName()).toBe('Codex');
    expect(localStorage.getItem(AGENT_CHOICE_STORAGE_KEY)).toBe('codex');
    agents.ask(['t1']);
    await vi.waitFor(() => expect(dev.calls).toEqual([['send', expect.objectContaining({ agentId: 'codex' })]]));

    // An agent the project no longer offers gives way to its default.
    await act(async () => agents.choose('gone'));
    expect(agents.chosen).toBe('claude');
  });

  it("lists the collection's chats and reads one's transcript", async () => {
    const dev = server({ ...ENABLED, runs: [run('t1'), run('t2', { collectionId: 'other' })] });
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.runs.map(({ threadId }) => threadId)).toEqual(['t1']));
    expect(await agents.transcript('chat-1')).toEqual([
      { at: '2026-01-01T00:00:00.000Z', kind: 'tool', text: 'Read chat-1' },
    ]);
  });

  it('stops every run of its collection in one request', async () => {
    const dev = server({ ...ENABLED, runs: [run('t1')] });
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.runOf('t1')).toBeDefined());

    agents.stopAll();
    await vi.waitFor(() => expect(dev.calls).toEqual([['stopAll', 'review']]));
  });

  it('sends more threads than one request may name in several', async () => {
    const dev = server(ENABLED);
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.enabled).toBe(true));

    agents.ask(Array.from({ length: 450 }, (_unused, index) => `t${index}`));
    await vi.waitFor(() => expect(dev.calls).toHaveLength(3));
    expect(dev.calls.map(([, request]) => (request as { threadIds: string[] }).threadIds.length)).toEqual([
      200, 200, 50,
    ]);
  });

  it('says so above the list when sending several threads fails', async () => {
    const dev = server(ENABLED);
    dev.failSend(new AgentServiceError('No agent is available.', 'NOT_FOUND'));
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.enabled).toBe(true));

    await act(async () => agents.ask(['t1', 't2']));
    await vi.waitFor(() => expect(agents.sendError).toBe('No agent is available.'));
  });

  it('drops an error once the thread has a run that moves on', async () => {
    const dev = server({ ...ENABLED, runs: [run('t1', { state: 'queued' })] });
    dev.failSend(new AgentServiceError('Busy.', 'INVALID_INPUT'));
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.runOf('t1')).toBeDefined());
    await act(async () => agents.ask(['t1']));
    await vi.waitFor(() => expect(agents.errorOf('t1')).toBe('Busy.'));

    await act(async () => dev.set({ ...ENABLED, runs: [run('t1', { state: 'working' })] }));
    await vi.waitFor(() => expect(agents.errorOf('t1')).toBeUndefined());
  });

  it('says nothing about agents when there is none to send to', async () => {
    const dev = server({ ...ENABLED, agents: [] });
    registerAgentRuns(channel, dev.service);
    await render();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(agents.enabled).toBe(false);
  });

  it('keeps what went wrong with the thread it was about, until it is sent again', async () => {
    const dev = server(ENABLED);
    dev.failSend(new AgentServiceError('Thread "t1" was not found.', 'NOT_FOUND'));
    registerAgentRuns(channel, dev.service);
    await render();
    await vi.waitFor(() => expect(agents.enabled).toBe(true));

    await act(async () => agents.ask(['t1']));
    await vi.waitFor(() => expect(agents.errorOf('t1')).toBe('Thread "t1" was not found.'));
    expect(agents.errorOf('t2')).toBeUndefined();

    dev.failSend();
    await act(async () => agents.ask(['t1']));
    await vi.waitFor(() => expect(agents.errorOf('t1')).toBeUndefined());
  });
});
