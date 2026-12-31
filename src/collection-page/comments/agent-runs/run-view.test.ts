import { describe, expect, it } from 'vitest';

import type { AgentRun } from '../../../agent-runs';
import type { Thread } from '../../../collection-file';
import { type RunSummary, runView, summarizeRuns, summaryLabel } from './run-view';

const OPEN = { status: 'open' as const };
const RESOLVED = { status: 'resolved' as const };
const RUN: AgentRun = {
  id: 'run-1',
  collectionId: 'review',
  threadId: 't1',
  agentId: 'claude',
  chatId: 'chat-1',
  state: 'queued',
  createdAt: '2026-01-01T00:00:00.000Z',
};
const THREAD: Thread = {
  id: 'mine',
  author: 'user',
  body: 'mine',
  status: 'open',
  anchor: { type: 'collection' },
  createdAt: '2026-01-01T00:00:00.000Z',
  replies: [],
};
const ANSWER = { id: 'reply-1', author: 'agent' as const, body: 'Done', createdAt: '2026-01-01T00:01:00.000Z' };
const NOTHING: RunSummary = { sendable: [], active: new Set(), asking: new Set(), running: 0, queued: 0 };

describe('runView', () => {
  it.each([
    {
      name: 'an open thread without a run',
      input: { run: undefined, thread: OPEN },
      expected: { active: false, waiting: false, ask: 'Ask agent' },
    },
    {
      name: 'a resolved thread without a run',
      input: { run: undefined, thread: RESOLVED },
      expected: { active: false, waiting: false, ask: undefined },
    },
    {
      name: 'a queued run',
      input: { run: { ...RUN, state: 'queued' as const }, thread: OPEN },
      expected: {
        active: true,
        waiting: false,
        chip: 'Queued',
        message: 'Waiting for Claude to be free.',
        stop: 'Cancel',
      },
    },
    {
      name: 'a starting run',
      input: { run: { ...RUN, state: 'starting' as const }, thread: OPEN },
      expected: { active: true, waiting: false, chip: 'Agent starting', message: 'Starting Claude…', stop: 'Stop' },
    },
    {
      name: 'a working run',
      input: { run: { ...RUN, state: 'working' as const, activity: 'Edit Button.tsx' }, thread: OPEN },
      expected: {
        active: true,
        waiting: false,
        chip: 'Agent working',
        message: 'Claude is working on this.',
        detail: 'Edit Button.tsx',
        stop: 'Stop',
      },
    },
    {
      name: 'a run that asks permission, which waits on the user',
      input: {
        run: {
          ...RUN,
          state: 'needs_permission' as const,
          permission: { requestId: 'r', title: 'Run pnpm test', options: [] },
        },
        thread: OPEN,
      },
      expected: {
        active: true,
        waiting: true,
        chip: 'Needs approval',
        message: 'Claude asks before it goes on:',
        detail: 'Run pnpm test',
        stop: 'Stop',
      },
    },
    {
      name: 'a failed run',
      input: { run: { ...RUN, state: 'failed' as const, error: 'It needs you to sign in.' }, thread: OPEN },
      expected: {
        active: false,
        waiting: false,
        chip: 'Agent failed',
        message: 'Claude could not finish. It needs you to sign in.',
        ask: 'Try again',
      },
    },
    {
      name: 'a stopped run',
      input: { run: { ...RUN, state: 'stopped' as const }, thread: OPEN },
      expected: { active: false, waiting: false, message: 'You stopped Claude.', ask: 'Ask again' },
    },
    {
      name: 'a run that ended well: the reply is in the thread',
      input: { run: { ...RUN, state: 'done' as const }, thread: OPEN },
      expected: { active: false, waiting: false, ask: 'Ask agent' },
    },
  ])('$name', ({ input, expected }) => {
    expect(runView(input.run, input.thread, 'Claude')).toEqual(expected);
  });

  it('calls the agent "The agent" when it has no name', () => {
    expect(runView({ ...RUN, state: 'starting' }, OPEN).message).toBe('Starting The agent…');
  });
});

describe('summarizeRuns', () => {
  it('tells what can be sent from what the agent already has', () => {
    const threads: Thread[] = [
      { ...THREAD, id: 'mine' },
      { ...THREAD, id: 'answered', replies: [ANSWER] },
      { ...THREAD, id: 'closed', status: 'resolved' },
      { ...THREAD, id: 'working' },
      { ...THREAD, id: 'queued' },
      { ...THREAD, id: 'asking' },
      { ...THREAD, id: 'failed' },
    ];
    const runs = new Map<string, AgentRun>([
      ['working', { ...RUN, threadId: 'working', state: 'working' }],
      ['queued', { ...RUN, threadId: 'queued', state: 'queued' }],
      ['asking', { ...RUN, threadId: 'asking', state: 'needs_permission' }],
      ['failed', { ...RUN, threadId: 'failed', state: 'failed' }],
    ]);
    expect(summarizeRuns(threads, (id) => runs.get(id))).toMatchInlineSnapshot(`
      {
        "active": Set {
          "working",
          "queued",
          "asking",
        },
        "asking": Set {
          "asking",
        },
        "queued": 1,
        "running": 2,
        "sendable": [
          "mine",
          "failed",
        ],
      }
    `);
  });
});

describe('summaryLabel', () => {
  it.each([
    {
      name: 'everything',
      input: { ...NOTHING, running: 2, asking: new Set(['asking']), queued: 1 },
      expected: '1 working · 1 to approve · 1 queued',
    },
    { name: 'only what there is', input: { ...NOTHING, running: 1 }, expected: '1 working' },
    { name: 'only requests', input: { ...NOTHING, running: 1, asking: new Set(['a']) }, expected: '1 to approve' },
    { name: 'nothing', input: NOTHING, expected: '' },
  ])('says $name', ({ input, expected }) => {
    expect(summaryLabel(input)).toBe(expected);
  });
});
