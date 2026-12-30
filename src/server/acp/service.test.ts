import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Channel } from 'storybook/internal/channels';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentRunsRequestError, type AgentRunsState, followAgentRuns, requestAgentRuns } from '../../agent-runs';
import { type AgentActivity, createAgentActivity } from '../agent-activity';
import { type CollectionStore, createCollectionStore } from '../collection-store';
import { registerAgentRuns } from './channel';
import { type AgentService, createAgentService, disabledAgentService } from './service';
import { createFakeAgent, type FakeAgent, type FakeAgentScript } from './testing/fake-agent';

const STORY = 'example-button--primary';
const MCP_URL = 'http://localhost:6006/colab/mcp';

interface Started {
  fake: FakeAgent;
  /** Resolves once every run has finished. */
  settled: () => Promise<void>;
}

let dir: string;
let store: CollectionStore;
let activity: AgentActivity;
let service: AgentService;
let itemId: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-acp-'));
  store = createCollectionStore({ dir });
  activity = createAgentActivity();
  await store.create({ name: 'Review' });
  const { items } = await store.addItems({ collectionId: 'review', items: [{ storyId: STORY }] });
  itemId = items[0]!.id;
});

afterEach(async () => {
  service?.close();
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

async function thread(body: string): Promise<string> {
  const { thread } = await store.addThread({
    collectionId: 'review',
    thread: { author: 'user', body, anchor: { type: 'story', itemId, storyId: STORY } },
  });
  return thread.id;
}

function start(script: FakeAgentScript = {}, chats?: 'per-thread' | 'shared'): Started {
  const fake = createFakeAgent(script);
  service = createAgentService({
    agents: [
      { id: 'fake', name: 'Fake', command: 'fake' },
      { id: 'other', name: 'Other', command: 'other' },
    ],
    cwd: '/project',
    mcpUrl: MCP_URL,
    store,
    activity,
    stories: async () => ({
      [STORY]: {
        title: 'Example/Button',
        name: 'Primary',
        importPath: './src/Button.stories.ts',
      },
    }),
    clientInfo: { name: 'test', version: '0' },
    connect: fake.connect,
    chats,
  });
  const settled = (): Promise<void> =>
    vi.waitFor(() => {
      const { runs } = service.state();
      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((run) => ['done', 'stopped', 'failed'].includes(run.state))).toBe(true);
    });
  return { fake, settled };
}

async function replyBodies(threadId: string): Promise<string[]> {
  const { threads } = await store.get({ id: 'review' });
  return threads.find(({ id }) => id === threadId)!.replies.map((reply) => `${reply.author}: ${reply.body}`);
}

describe('createAgentService', () => {
  it('lists its agents and no runs to begin with', () => {
    start();
    expect(service.state()).toMatchInlineSnapshot(`
      {
        "agents": [
          {
            "id": "fake",
            "name": "Fake",
          },
          {
            "id": "other",
            "name": "Other",
          },
        ],
        "enabled": true,
        "runs": [],
        "together": false,
      }
    `);
  });

  it('gives the agent the CoLab MCP endpoint and the thread with where it is pinned', async () => {
    const { fake, settled } = start();
    const id = await thread('make it less round');
    await service.send({ collectionId: 'review', threadIds: [id] });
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
    const { text } = fake.calls.prompts[0]!;
    expect(text).toContain('"body": "make it less round"');
    expect(text).toContain('"storyFile": "./src/Button.stories.ts"');
    expect(text).toContain(`threadId "${id}"`);
  });

  it("posts the agent's last words in the thread when it did not reply there itself", async () => {
    const { settled } = start({ onPrompt: (turn) => turn.say('Corners are 4px now.') });
    const id = await thread('make it less round');
    await service.send({ collectionId: 'review', threadIds: [id] });
    await settled();
    await vi.waitFor(async () => expect(await replyBodies(id)).toEqual(['agent: Corners are 4px now.']));
  });

  it('adds nothing when the agent replied in the thread during its turn', async () => {
    const id = await thread('make it less round');
    const { settled } = start({
      async onPrompt(turn) {
        await store.addReply({ collectionId: 'review', threadId: id, reply: { author: 'agent', body: 'Done: 4px.' } });
        await turn.say('All done.');
      },
    });
    await service.send({ collectionId: 'review', threadIds: [id] });
    await settled();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await replyBodies(id)).toEqual(['agent: Done: 4px.']);
  });

  it.each([
    {
      name: 'a thread that does not exist',
      input: { threadIds: ['thread-nope'] },
      expected: 'There is no thread "thread-nope" in collection "review".',
    },
    {
      name: 'an agent that does not exist',
      input: { threadIds: [], agentId: 'nope' },
      expected: 'There is no agent "nope".',
    },
  ])('refuses $name, and starts nothing', async ({ input, expected }) => {
    const { fake } = start();
    const request = { collectionId: 'review', ...input, threadIds: [await thread('one'), ...input.threadIds] };
    await expect(service.send(request)).rejects.toMatchObject({ code: 'NOT_FOUND', message: expected });
    expect(service.state().runs).toEqual([]);
    expect(fake.links).toEqual([]);
  });

  it("counts edits as the agent's while a run works, and not after", async () => {
    let during: boolean | undefined;
    const { settled } = start({
      onPrompt() {
        during = activity.active();
      },
    });
    await service.send({ collectionId: 'review', threadIds: [await thread('one')] });
    await settled();
    expect(during).toBe(true);
    expect(activity.active()).toBe(false);
  });

  it('asks the agent to comment on stories it changed without saying so, once', async () => {
    const { fake, settled } = start({
      onPrompt(turn) {
        // What the Vite plugin reports when the agent saves a file a story renders.
        if (turn.text.includes('make it less round')) {
          activity.edited('src/Button.tsx', [{ storyFile: './src/Button.stories.ts', storyIds: [STORY] }]);
        }
      },
    });
    await service.send({ collectionId: 'review', threadIds: [await thread('make it less round')] });
    await settled();
    expect(fake.calls.prompts).toHaveLength(2);
    expect(fake.calls.prompts[1]!.text).toContain('./src/Button.stories.ts, changed by edits to src/Button.tsx');
  });
});

describe('shared chats', () => {
  it('gives the agent the threads sent together in one turn, and each its own answer', async () => {
    const { fake, settled } = start({ onPrompt: (turn) => turn.say('Made the button square and blue.') }, 'shared');
    expect(service.state().together).toBe(true);
    const ids = [await thread('make it square'), await thread('make it blue')];
    const runs = await service.send({ collectionId: 'review', threadIds: ids });
    expect(runs[0]!.chatId).toBe(runs[1]!.chatId);
    await settled();

    expect(fake.calls.prompts).toHaveLength(1);
    const { text } = fake.calls.prompts[0]!;
    expect(text).toContain('these 2 threads');
    expect(text).toContain('make it square');
    expect(text).toContain('make it blue');
    // Its last words answer no thread in particular, so each gets a note instead.
    const { threads } = await store.get({ id: 'review' });
    expect(threads.map((entry) => entry.replies.at(-1)?.body)).toEqual([
      'The agent finished without replying in this thread. Its chat says what it did.',
      'The agent finished without replying in this thread. Its chat says what it did.',
    ]);
  });

  it('keeps a chat per thread by default', async () => {
    const { fake, settled } = start();
    expect(service.state().together).toBe(false);
    await service.send({ collectionId: 'review', threadIds: [await thread('one'), await thread('two')] });
    await settled();
    expect(fake.calls.prompts).toHaveLength(2);
  });
});

describe('over the channel', () => {
  let channel: Channel;
  beforeEach(() => {
    channel = new Channel({});
  });

  it('sends threads, reports every change, and stops a run', async () => {
    const { settled } = start({
      async onPrompt(turn) {
        await turn.cancelled;
        return 'cancelled' as const;
      },
    });
    registerAgentRuns(channel, service);
    const seen: AgentRunsState[] = [];
    followAgentRuns(channel, (state) => seen.push(state));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ enabled: true, runs: [] });

    const ids = [await thread('one'), await thread('two')];
    const { runs } = await requestAgentRuns(channel, 'send', { collectionId: 'review', threadIds: ids });
    expect(runs.map((run) => run.threadId)).toEqual(ids);
    await vi.waitFor(() => expect(seen.at(-1)!.runs.map((run) => run.state)).toEqual(['working', 'queued']));

    expect(await requestAgentRuns(channel, 'stop', { runId: runs[1]!.id })).toEqual({ stopped: true });
    expect(await requestAgentRuns(channel, 'stopAll', { collectionId: 'review' })).toEqual({ stopped: true });
    await settled();
    expect(seen.at(-1)!.runs.map((run) => run.state)).toEqual(['stopped', 'stopped']);
  });

  it('relays a permission request and its answer', async () => {
    const answers: (string | null)[] = [];
    const { settled } = start({
      async onPrompt(turn) {
        answers.push(await turn.ask('Run pnpm test'));
      },
    });
    registerAgentRuns(channel, service);
    const { runs } = await requestAgentRuns(channel, 'send', {
      collectionId: 'review',
      threadIds: [await thread('one')],
    });
    await vi.waitFor(() => expect(service.state().runs[0]!.permission).toBeDefined());
    const { requestId } = service.state().runs[0]!.permission!;
    expect(
      await requestAgentRuns(channel, 'answerPermission', { runId: runs[0]!.id, requestId, optionId: null }),
    ).toEqual({ answered: true });
    await settled();
    expect(answers).toEqual([null]);
  });

  it.each([
    {
      name: 'no threads',
      input: { op: 'send', args: { collectionId: 'review', threadIds: [] } },
      expected: { code: 'INVALID_INPUT', message: 'threadIds: expected one or more thread ids' },
    },
    {
      name: 'threads that are not a list',
      input: { op: 'send', args: { collectionId: 'review', threadIds: 'thread-1' } },
      expected: { code: 'INVALID_INPUT', message: 'threadIds: expected one or more thread ids' },
    },
    {
      name: 'a collection id that is not text',
      input: { op: 'send', args: { collectionId: 7, threadIds: ['a'] } },
      expected: { code: 'INVALID_INPUT', message: 'collectionId: expected a collection id' },
    },
    {
      name: 'an operation it does not have',
      input: { op: 'explode', args: undefined },
      expected: { code: 'UNKNOWN_OPERATION', message: 'Unknown agent operation "explode"' },
    },
  ])('rejects a request with $name without reaching the service', async ({ input, expected }) => {
    start();
    registerAgentRuns(channel, service);
    await expect(requestAgentRuns(channel, input.op as never, input.args as never)).rejects.toMatchObject(expected);
    expect(service.state().runs).toEqual([]);
  });

  it('says it is disabled and refuses to run when no agent is set up', async () => {
    service = disabledAgentService();
    registerAgentRuns(channel, service);
    expect(await requestAgentRuns(channel, 'state')).toEqual({ enabled: false, agents: [], runs: [] });
    const refused = requestAgentRuns(channel, 'send', { collectionId: 'review', threadIds: ['a'] });
    await expect(refused).rejects.toBeInstanceOf(AgentRunsRequestError);
    await expect(refused).rejects.toMatchObject({ code: 'DISABLED' });
  });

  it('treats a dev server that never answers as one without agents', async () => {
    vi.useFakeTimers();
    try {
      const seen: AgentRunsState[] = [];
      followAgentRuns(channel, (state) => seen.push(state));
      await vi.advanceTimersByTimeAsync(5000);
      expect(seen).toEqual([{ enabled: false, agents: [], runs: [] }]);
    } finally {
      vi.useRealTimers();
    }
  });
});
