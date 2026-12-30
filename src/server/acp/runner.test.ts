import { afterEach, describe, expect, it, vi } from 'vitest';

import { type AgentRunner, type AgentRunnerOptions, createAgentRunner } from './runner';
import { createFakeAgent, type FakeAgent, type FakeAgentScript, type FakeTurn } from './testing/fake-agent';
import type { AgentCommand, AgentRun } from './types';

const AGENT: AgentCommand = { id: 'fake', name: 'Fake', command: 'fake' };
const MCP = [{ name: 'storybook-colab', url: 'http://localhost:6006/colab/mcp' }];

interface Setup {
  fake: FakeAgent;
  runner: AgentRunner;
  /** Every list of runs the runner published. */
  seen: AgentRun[][];
  stateOf: (threadId: string) => AgentRun['state'] | undefined;
  /** Resolves once every run has finished. */
  settled: () => Promise<void>;
}

interface GatedTurn {
  turn: FakeTurn;
  release: () => void;
}

/** A prompt handler that waits until the test lets each turn go. */
interface Gate {
  onPrompt: (turn: FakeTurn) => Promise<void>;
  next: (index: number) => Promise<GatedTurn>;
  turns: GatedTurn[];
}

let runner: AgentRunner | undefined;
afterEach(() => runner?.close());

function setup(script: FakeAgentScript = {}, options: Partial<AgentRunnerOptions> = {}): Setup {
  const fake: FakeAgent = createFakeAgent(script);
  const seen: AgentRun[][] = [];
  runner = createAgentRunner({
    resolveAgent: (id) => (id === undefined || id === AGENT.id ? AGENT : undefined),
    connect: fake.connect,
    cwd: '/project',
    mcpServers: MCP,
    prompt: async (threads, { continued }) =>
      `${continued ? 'again' : 'first'}:${threads.map((t) => t.threadId).join('+')}`,
    ...options,
  });
  runner.subscribe((runs) => seen.push(runs));
  const stateOf = (threadId: string): AgentRun['state'] | undefined =>
    runner!.runs().find((run) => run.threadId === threadId)?.state;
  const settled = (): Promise<void> =>
    vi.waitFor(() => {
      const runs = runner!.runs();
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((run) => ['done', 'stopped', 'failed'].includes(run.state))).toBe(true);
    });
  return { fake, runner, seen, stateOf, settled };
}

function chatOf(runner: AgentRunner, threadId: string): string {
  return runner.runs().find((run) => run.threadId === threadId)?.chatId ?? 'no-chat';
}

function gate(): Gate {
  const turns: GatedTurn[] = [];
  const onPrompt = (turn: FakeTurn): Promise<void> =>
    new Promise<void>((resolve) => {
      turns.push({ turn, release: resolve });
    });
  const next = async (index: number): Promise<GatedTurn> => {
    await vi.waitFor(() => expect(turns.length).toBeGreaterThan(index));
    return turns[index]!;
  };
  return { onPrompt, next, turns };
}

describe('send', () => {
  it('runs one thread: a session in the project with the MCP server, then its prompt', async () => {
    const { fake, runner, settled } = setup();
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    expect(run).toMatchObject({ collectionId: 'review', threadId: 't1', agentId: 'fake', state: 'queued' });
    await settled();
    expect(fake.calls.newSessions).toMatchInlineSnapshot(`
      [
        {
          "cwd": "/project",
          "mcpServers": [
            {
              "headers": [],
              "name": "storybook-colab",
              "type": "http",
              "url": "http://localhost:6006/colab/mcp",
            },
          ],
        },
      ]
    `);
    expect(fake.calls.prompts).toEqual([{ sessionId: 'session-1', text: 'first:t1' }]);
    expect(runner.runs()[0]).toMatchObject({ id: run!.id, state: 'done' });
    expect(runner.runs()[0]!.endedAt).toBeDefined();
  });

  it('runs many threads one at a time, in the order sent, each in its own session', async () => {
    const turns = gate();
    const { fake, runner, stateOf, settled } = setup({ onPrompt: turns.onPrompt });
    const runs = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2', 't3'] });
    expect(runs.map((run) => run.threadId)).toEqual(['t1', 't2', 't3']);

    await turns.next(0);
    expect([stateOf('t1'), stateOf('t2'), stateOf('t3')]).toEqual(['working', 'queued', 'queued']);
    expect(fake.calls.prompts).toHaveLength(1);
    (await turns.next(0)).release();
    (await turns.next(1)).release();
    (await turns.next(2)).release();
    await settled();
    expect(fake.calls.prompts).toMatchInlineSnapshot(`
      [
        {
          "sessionId": "session-1",
          "text": "first:t1",
        },
        {
          "sessionId": "session-2",
          "text": "first:t2",
        },
        {
          "sessionId": "session-3",
          "text": "first:t3",
        },
      ]
    `);
    expect(fake.links).toHaveLength(1);
  });

  it('keeps the run a thread already has, and ignores a thread named twice', async () => {
    const turns = gate();
    const { fake, runner, settled } = setup({ onPrompt: turns.onPrompt });
    const [first] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't1'] });
    await turns.next(0);
    const again = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    expect(again).toHaveLength(1);
    expect(again[0]!.id).toBe(first!.id);
    turns.turns[0]!.release();
    await settled();
    expect(fake.calls.prompts).toHaveLength(1);
  });

  it('continues the same session when a finished thread is sent again', async () => {
    const { fake, runner, settled } = setup();
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(fake.calls.prompts).toHaveLength(2));
    await settled();
    expect(fake.calls.newSessions).toHaveLength(1);
    expect(fake.calls.prompts[1]).toEqual({ sessionId: 'session-1', text: 'again:t1' });
    expect(runner.runs()).toHaveLength(1);
  });

  it('rejects an agent it does not know, and queues nothing', async () => {
    const { runner } = setup();
    await expect(
      runner.send({ collectionId: 'review', threadIds: ['t1'], agentId: 'nope' }),
    ).rejects.toThrowErrorMatchingInlineSnapshot(`[Error: There is no agent "nope".]`);
    expect(runner.runs()).toEqual([]);
  });
});

describe('what the agent reports', () => {
  it('shows the latest tool call, and hands the last message to `finished`', async () => {
    const turns = gate();
    const finished = vi.fn();
    const { runner, settled } = setup(
      {
        async onPrompt(turn) {
          await turn.say('Looking…');
          await turn.tool('Edit Button.tsx');
          await turn.say('Made the corners ');
          await turn.say('4px.');
          await turns.onPrompt(turn);
        },
      },
      { finished },
    );
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await turns.next(0);
    await vi.waitFor(() => expect(runner.runs()[0]).toMatchObject({ state: 'working', activity: 'Edit Button.tsx' }));
    turns.turns[0]!.release();
    await settled();
    expect(finished).toHaveBeenCalledWith(expect.objectContaining({ threadId: 't1', state: 'done' }), {
      message: 'Made the corners 4px.',
      shared: false,
    });
    expect(runner.runs()[0]!.activity).toBeUndefined();
  });

  it.each([
    { name: 'a refusal', input: 'refusal' as const, expected: 'The agent declined to continue.' },
    {
      name: 'a full context',
      input: 'max_tokens' as const,
      expected: 'The agent ran out of room in its context before finishing.',
    },
    {
      name: 'too many steps',
      input: 'max_turn_requests' as const,
      expected: 'The agent reached its limit of steps before finishing.',
    },
  ])('fails the run when the turn ends with $name', async ({ input, expected }) => {
    const { runner, settled } = setup({ onPrompt: () => input });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.runs()[0]).toMatchObject({ state: 'failed', error: expected });
  });

  it.each([
    {
      name: 'sets the mode the agent command asks for when the agent offers it',
      input: ['default', 'acceptEdits'],
      expected: { set: [{ sessionId: 'session-1', modeId: 'acceptEdits' }], mode: 'acceptEdits' },
    },
    {
      name: 'leaves the mode alone when the agent does not offer the one asked for',
      input: ['default'],
      expected: { set: [], mode: 'default' },
    },
  ])('$name', async ({ input, expected }) => {
    const { fake, runner, settled } = setup(
      { modes: { current: 'default', available: input } },
      { resolveAgent: () => ({ ...AGENT, mode: 'acceptEdits' }) },
    );
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect({ set: fake.calls.modes, mode: runner.runs()[0]!.mode }).toEqual(expected);
  });
});

describe('follow-up', () => {
  it('runs one more turn in the same session, once', async () => {
    const followUp = vi.fn(async () => ({ text: 'comment on your changes', note: 'Asked for comments' }));
    const finished = vi.fn();
    const { fake, runner, settled } = setup(
      { onPrompt: (turn) => turn.say(`re:${turn.text}`) },
      { followUp, finished },
    );
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(followUp).toHaveBeenCalledTimes(1);
    expect(fake.calls.prompts).toMatchInlineSnapshot(`
      [
        {
          "sessionId": "session-1",
          "text": "first:t1",
        },
        {
          "sessionId": "session-1",
          "text": "comment on your changes",
        },
      ]
    `);
    expect(finished).toHaveBeenCalledWith(expect.anything(), { message: 're:first:t1', shared: false });
  });
});

describe('follow-up failures', () => {
  it('keeps the run done when the follow-up cannot be prepared', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const finished = vi.fn();
    const { runner, settled } = setup(
      { onPrompt: (turn) => turn.say('Done.') },
      { followUp: () => Promise.reject(new Error('disk full')), finished },
    );
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.runs()[0]!.state).toBe('done');
    expect(finished).toHaveBeenCalledWith(expect.anything(), { message: 'Done.', shared: false });
    vi.restoreAllMocks();
  });
});

describe('threads sent together', () => {
  it('go to the agent in one turn of one chat, and change state together', async () => {
    const finished = vi.fn();
    const { runner, fake, seen, settled } = setup(
      {
        async onPrompt(turn) {
          await turn.tool('Edit src/Button.tsx');
          await turn.say('Both done.');
        },
      },
      { finished, together: true },
    );
    const runs = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    expect(runs[0]!.chatId).toBe(runs[1]!.chatId);
    await settled();

    expect(fake.calls.prompts).toEqual([{ sessionId: 'session-1', text: 'first:t1+t2' }]);
    expect(runner.runs().map((run) => run.state)).toEqual(['done', 'done']);
    // Never one working while the other waits.
    expect(seen.some((all) => all.length === 2 && all[0]!.state !== all[1]!.state)).toBe(false);
    expect(finished).toHaveBeenCalledTimes(2);
    const lines = (threadId: string): string[] =>
      runner.transcript(chatOf(runner, threadId)).map((e) => `${e.kind}: ${e.text}`);
    expect(lines('t1')).toMatchInlineSnapshot(`
      [
        "sent: Sent 2 threads to Fake",
        "tool: Edit src/Button.tsx",
        "message: Both done.",
        "end: Finished",
      ]
    `);
    expect(lines('t2')).toEqual(lines('t1'));
  });

  it('keeps a chat of its own for each thread without it', async () => {
    const { runner, fake, settled } = setup();
    const runs = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    expect(runs[0]!.chatId).not.toBe(runs[1]!.chatId);
    await settled();
    expect(fake.calls.prompts.map((prompt) => prompt.text)).toEqual(['first:t1', 'first:t2']);
  });

  it('continues the shared chat when one of its threads is sent again alone', async () => {
    const { runner, fake, settled } = setup({}, { together: true });
    const [first] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await settled();
    const [again] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(again!.chatId).toBe(first!.chatId);
    expect(fake.calls.prompts).toMatchInlineSnapshot(`
      [
        {
          "sessionId": "session-1",
          "text": "first:t1+t2",
        },
        {
          "sessionId": "session-1",
          "text": "again:t1",
        },
      ]
    `);
  });

  it('takes one thread out of a chat that has not started, and stops a started chat whole', async () => {
    const { runner, fake, settled } = setup(
      {
        async onPrompt(turn) {
          await turn.cancelled;
          return 'cancelled' as const;
        },
      },
      { together: true },
    );
    await runner.send({ collectionId: 'review', threadIds: ['busy'] });
    const [a, b, c] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2', 't3'] });
    expect(runner.stop(a!.id)).toBe(true);
    const stateOf = (id: string): AgentRun['state'] => runner.runs().find((run) => run.id === id)!.state;
    expect([stateOf(a!.id), stateOf(b!.id), stateOf(c!.id)]).toEqual(['stopped', 'queued', 'queued']);

    runner.stop(runner.runs().find((run) => run.threadId === 'busy')!.id);
    await vi.waitFor(() => expect(stateOf(b!.id)).toBe('working'));
    expect(stateOf(c!.id)).toBe('working');
    expect(runner.stop(c!.id)).toBe(true);
    await settled();
    expect([stateOf(b!.id), stateOf(c!.id)]).toEqual(['stopped', 'stopped']);

    // The thread taken out never was in the others' chat: no transcript of theirs, and a chat of its own.
    expect(runner.transcript(chatOf(runner, 't1'))).toEqual([]);
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(fake.calls.prompts.at(-1)!.text).toBe('first:t1'));
    runner.stopAll();
    await settled();
  });

  it('counts steps for the chat, so every thread in it sees it grow', async () => {
    const { runner, settled } = setup({ onPrompt: (turn) => turn.say('ok') }, { together: true });
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await settled();
    expect(runner.runs().map((run) => run.steps)).toEqual([3, 3]);
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.runs().map((run) => run.steps)).toEqual([6, 6]);
  });

  it('forgets a chat once none of its threads is in it', async () => {
    const { runner, settled } = setup({ onPrompt: (turn) => turn.say('ok') }, { together: true });
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await settled();
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await settled();
    // A new chat: the first one's entries are gone with it.
    expect(runner.runs().map((run) => run.steps)).toEqual([3, 3]);
  });
});

describe('transcript', () => {
  it("keeps what happened in a thread's chat, over its runs", async () => {
    const { runner, settled } = setup({
      async onPrompt(turn) {
        await turn.say('Looking ');
        await turn.say('at the button.');
        await turn.tool('Edit src/Button.tsx');
        if ((await turn.ask('Run pnpm test')) === 'allow') await turn.say('Tests pass.');
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    runner.answerPermission(run!.id, runner.runs()[0]!.permission!.requestId, 'allow');
    await settled();

    const lines = (): string[] => runner.transcript(chatOf(runner, 't1')).map((e) => `${e.kind}: ${e.text}`);
    expect(lines()).toMatchInlineSnapshot(`
      [
        "sent: Sent the thread to Fake",
        "message: Looking at the button.",
        "tool: Edit src/Button.tsx",
        "permission: Asked to: Run pnpm test",
        "permission: You answered: Allow",
        "message: Tests pass.",
        "end: Finished",
      ]
    `);
    expect(runner.runs()[0]!.steps).toBe(7);
    expect(runner.transcript(chatOf(runner, 'other'))).toEqual([]);

    // The same thread again: its chat goes on.
    const [again] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    runner.stop(again!.id);
    await settled();
    expect(lines().slice(7)).toMatchInlineSnapshot(`
      [
        "sent: Sent the thread to Fake again",
        "message: Looking at the button.",
        "tool: Edit src/Button.tsx",
        "permission: Asked to: Run pnpm test",
        "permission: Not answered",
        "end: Stopped",
      ]
    `);
  });

  it('says why a run failed', async () => {
    const { runner, settled } = setup({ onPrompt: () => 'refusal' as const });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.transcript(chatOf(runner, 't1')).at(-1)).toMatchObject({
      kind: 'end',
      text: 'Failed: The agent declined to continue.',
    });
  });
});

describe('permission', () => {
  it('waits for an answer, then carries on with it', async () => {
    const answers: (string | null)[] = [];
    const { runner, settled } = setup({
      async onPrompt(turn) {
        answers.push(await turn.ask('Run pnpm test'));
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    const ask = runner.runs()[0]!.permission!;
    expect(ask).toMatchObject({ title: 'Run pnpm test' });
    expect(ask.options.map((option) => option.optionId)).toEqual(['allow', 'reject']);

    expect(runner.answerPermission(run!.id, 'another-request', 'allow')).toBe(false);
    expect(runner.answerPermission(run!.id, ask.requestId, 'not-an-option')).toBe(false);
    expect(runner.answerPermission(run!.id, ask.requestId, 'allow')).toBe(true);
    await settled();
    expect(answers).toEqual(['allow']);
    expect(runner.runs()[0]).toMatchObject({ state: 'done' });
    expect(runner.runs()[0]!.permission).toBeUndefined();
  });

  it('shows two requests made at once one after the other, and stops with both unanswered', async () => {
    const answers: (string | null)[][] = [];
    const { runner, settled } = setup({
      async onPrompt(turn) {
        answers.push(await Promise.all([turn.ask('one'), turn.ask('two')]));
        if (answers.length === 2) return 'cancelled' as const;
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    const shown = (): string | undefined => runner.runs()[0]!.permission?.title;
    await vi.waitFor(() => expect(shown()).toBe('one'));
    runner.answerPermission(run!.id, runner.runs()[0]!.permission!.requestId, 'allow');
    await vi.waitFor(() => expect(shown()).toBe('two'));
    runner.answerPermission(run!.id, runner.runs()[0]!.permission!.requestId, 'reject');
    await settled();
    expect(answers).toEqual([['allow', 'reject']]);

    const [again] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(shown()).toBe('one'));
    runner.stop(again!.id);
    await settled();
    expect(answers[1]).toEqual([null, null]);
  });

  it.each([
    {
      name: 'the command a tool runs',
      input: { kind: 'execute' as const, rawInput: { command: 'rm', args: ['-rf', 'dist'] } },
      expected: { title: 'Clean up', kind: 'execute', detail: 'rm -rf dist' },
    },
    {
      name: 'a command given as one line',
      input: { kind: 'execute' as const, rawInput: { command: 'pnpm test' } },
      expected: { title: 'Clean up', kind: 'execute', detail: 'pnpm test' },
    },
    { name: 'only the title when the agent gives no more', input: {}, expected: { title: 'Clean up' } },
  ])('shows $name with a request', async ({ input, expected }) => {
    const { runner } = setup({
      async onPrompt(turn) {
        await turn.ask('Clean up', undefined, undefined, input);
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    const { title, kind, detail } = runner.runs()[0]!.permission!;
    expect({ title, ...(kind ? { kind } : {}), ...(detail ? { detail } : {}) }).toEqual(expected);
    runner.stop(run!.id);
  });

  it('asks about its own server too when the agent was not given it', async () => {
    const { runner } = setup({
      httpMcp: false,
      async onPrompt(turn) {
        await turn.ask('reply_to_thread', undefined, MCP[0]!.name);
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    runner.stop(run!.id);
  });

  it('does not ask about the tools of a server it gave the agent itself', async () => {
    const answers: (string | null)[] = [];
    const { runner, seen, settled } = setup({
      httpMcp: true,
      async onPrompt(turn) {
        answers.push(await turn.ask('colab: reply_to_thread', undefined, MCP[0]!.name));
      },
    });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(answers).toEqual(['allow']);
    expect(seen.flat().some((run) => run.state === 'needs_permission')).toBe(false);
  });

  it('asks about a tool of any other server, whatever its title says', async () => {
    const { runner } = setup({
      async onPrompt(turn) {
        await turn.ask(`${MCP[0]!.name}: reply_to_thread`, undefined, 'another-server');
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    expect(runner.runs()[0]!.permission).not.toHaveProperty('mcpServer');
    runner.stop(run!.id);
  });

  it('cancels the request when the run is stopped while it waits', async () => {
    const answers: (string | null)[] = [];
    const { runner, settled } = setup({
      async onPrompt(turn) {
        answers.push(await turn.ask('Delete the build folder'));
        await turn.cancelled;
        return 'cancelled' as const;
      },
    });
    const [run] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('needs_permission'));
    expect(runner.stop(run!.id)).toBe(true);
    await settled();
    expect(answers).toEqual([null]);
    expect(runner.runs()[0]!.state).toBe('stopped');
  });
});

describe('stop', () => {
  const cancellable = async (turn: FakeTurn): Promise<'cancelled'> => {
    await turn.cancelled;
    return 'cancelled';
  };

  it('cancels the working turn and lets the next run start', async () => {
    const { fake, runner, stateOf, settled } = setup({
      onPrompt: (turn) => (turn.text.endsWith('t1') ? cancellable(turn) : undefined),
    });
    const [first] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await vi.waitFor(() => expect(stateOf('t1')).toBe('working'));
    expect(runner.stop(first!.id)).toBe(true);
    await settled();
    expect(fake.calls.cancels).toEqual(['session-1']);
    expect([stateOf('t1'), stateOf('t2')]).toEqual(['stopped', 'done']);
    expect(runner.stop(first!.id)).toBe(false);
  });

  it('drops a queued run without ever prompting for it', async () => {
    const turns = gate();
    const { fake, runner, stateOf, settled } = setup({ onPrompt: turns.onPrompt });
    const [, second] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await turns.next(0);
    expect(runner.stop(second!.id)).toBe(true);
    expect(stateOf('t2')).toBe('stopped');
    turns.turns[0]!.release();
    await settled();
    expect(fake.calls.prompts).toHaveLength(1);
  });

  it('stops a run whose agent is still starting, and lets the next one go', async () => {
    const fake = createFakeAgent();
    let connects = 0;
    const { runner, stateOf, settled } = setup(
      {},
      { connect: (agent, handlers) => (connects++ ? fake.connect(agent, handlers) : new Promise(() => {})) },
    );
    const [first] = await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await vi.waitFor(() => expect(stateOf('t1')).toBe('starting'));
    expect(runner.stop(first!.id)).toBe(true);
    await vi.waitFor(() => expect(stateOf('t1')).toBe('stopped'));
    await settled();
  });

  it('ends the agent when it does not end its turn after being asked to', async () => {
    const { fake, runner, stateOf, settled } = setup(
      { onPrompt: (turn) => (turn.text.endsWith('t1') ? new Promise<void>(() => {}) : undefined) },
      { stopGrace: 20 },
    );
    const [first] = await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await vi.waitFor(() => expect(stateOf('t1')).toBe('working'));
    runner.stop(first!.id);
    await settled();
    expect([stateOf('t1'), stateOf('t2')]).toEqual(['stopped', 'done']);
    // The next run got a process of its own.
    expect(fake.links).toHaveLength(2);
  });

  it('ends the agent once nothing was sent for a while, and starts it again for the next thread', async () => {
    const { fake, runner, settled } = setup({ onPrompt: (turn) => turn.say('ok') }, { idleClose: 20 });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    await fake.links[0]!.closed;
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.runs()[0]!.state).toBe('done');
    expect(fake.links).toHaveLength(2);
  });

  it('stopAll for one collection leaves the others going', async () => {
    const { runner, settled } = setup({ onPrompt: cancellable });
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await runner.send({ collectionId: 'other', threadIds: ['t3'] });
    await vi.waitFor(() => expect(runner.runs()[0]!.state).toBe('working'));
    runner.stopAll('review');
    await vi.waitFor(() => expect(runner.runs().map((run) => run.state)).toEqual(['stopped', 'stopped', 'working']));
    runner.stopAll();
    await settled();
  });

  it('stopAll stops the working run and everything queued', async () => {
    const { runner, stateOf, settled } = setup({ onPrompt: cancellable });
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2', 't3'] });
    await vi.waitFor(() => expect(stateOf('t1')).toBe('working'));
    runner.stopAll();
    await settled();
    expect([stateOf('t1'), stateOf('t2'), stateOf('t3')]).toEqual(['stopped', 'stopped', 'stopped']);
  });
});

describe('failures', () => {
  it('fails a run whose thread is gone and carries on with the next', async () => {
    const { runner, stateOf, settled } = setup(
      {},
      { prompt: async ([thread]) => (thread!.threadId === 'gone' ? undefined : `first:${thread!.threadId}`) },
    );
    await runner.send({ collectionId: 'review', threadIds: ['gone', 't2'] });
    await settled();
    expect(runner.runs()[0]).toMatchObject({ state: 'failed', error: 'The thread no longer exists.' });
    expect(stateOf('t2')).toBe('done');
  });

  it('fails every run when the agent cannot be started, with the reason', async () => {
    const { runner, settled } = setup(
      {},
      {
        connect: async () => {
          throw new Error('spawn fake ENOENT');
        },
      },
    );
    await runner.send({ collectionId: 'review', threadIds: ['t1', 't2'] });
    await settled();
    expect(runner.runs().map((run) => [run.state, run.error])).toMatchInlineSnapshot(`
      [
        [
          "failed",
          "spawn fake ENOENT",
        ],
        [
          "failed",
          "spawn fake ENOENT",
        ],
      ]
    `);
  });

  it('fails the run when the agent refuses the session', async () => {
    const { runner, settled } = setup({
      onNewSession() {
        throw new Error('no sessions today');
      },
    });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(runner.runs()[0]!.state).toBe('failed');
    expect(runner.runs()[0]!.error).toBeTruthy();
  });

  it('fails the working run when the agent goes away, and starts the agent again for the next send', async () => {
    const turns = gate();
    const { fake, runner, settled } = setup({ onPrompt: turns.onPrompt, resume: true });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await turns.next(0);
    fake.links[0]!.close();
    await settled();
    expect(runner.runs()[0]!.state).toBe('failed');

    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    (await turns.next(1)).release();
    await settled();
    expect(fake.links).toHaveLength(2);
    // The thread's session is resumed on the new process rather than started over.
    expect(fake.calls.resumed).toEqual(['session-1']);
    expect(fake.calls.newSessions).toHaveLength(1);
    expect(fake.calls.prompts[1]).toEqual({ sessionId: 'session-1', text: 'again:t1' });
  });
});

describe('subscribe', () => {
  it('reports each state a run goes through', async () => {
    const { runner, seen, settled } = setup();
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    const states = seen.map((runs) => runs[0]!.state);
    expect(states.filter((state, index) => state !== states[index - 1])).toMatchInlineSnapshot(`
      [
        "queued",
        "starting",
        "working",
        "done",
      ]
    `);
  });
});

describe('agents without HTTP MCP', () => {
  it('gives the session no MCP servers and says so to the prompt', async () => {
    const prompt = vi.fn(async () => 'go');
    const { fake, runner, settled } = setup({ httpMcp: false }, { prompt });
    await runner.send({ collectionId: 'review', threadIds: ['t1'] });
    await settled();
    expect(fake.calls.newSessions[0]!.mcpServers).toEqual([]);
    expect(prompt).toHaveBeenCalledWith([expect.objectContaining({ threadId: 't1' })], {
      continued: false,
      mcp: false,
    });
  });
});
