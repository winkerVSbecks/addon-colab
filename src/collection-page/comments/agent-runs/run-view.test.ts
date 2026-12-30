import { describe, expect, it } from 'vitest';

import type { AgentRun } from '../../../agent-runs';
import { activeRuns, runView } from './run-view';

const OPEN = { status: 'open' as const };
const RESOLVED = { status: 'resolved' as const };
const RUN: AgentRun = {
  id: 'run-1',
  collectionId: 'review',
  threadId: 't1',
  agentId: 'claude',
  state: 'queued',
  createdAt: '2026-01-01T00:00:00.000Z',
};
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

describe('activeRuns', () => {
  it("lists one collection's runs that are waiting or working", () => {
    const runs: AgentRun[] = [
      { ...RUN, id: 'a', state: 'working' },
      { ...RUN, id: 'b', state: 'done' },
      { ...RUN, id: 'c', state: 'queued', collectionId: 'other' },
      { ...RUN, id: 'd', state: 'needs_permission' },
    ];
    expect(activeRuns(runs, 'review').map(({ id }) => id)).toEqual(['a', 'd']);
  });
});
