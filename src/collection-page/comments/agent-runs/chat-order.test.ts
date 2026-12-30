import { describe, expect, it } from 'vitest';

import type { AgentRun } from '../../../agent-runs';
import { chatOrder } from './AgentChats';

const RUN: AgentRun = {
  id: 'run',
  collectionId: 'review',
  threadId: 't1',
  agentId: 'claude',
  state: 'done',
  createdAt: '2026-01-01T00:00:00.000Z',
  endedAt: '2026-01-01T00:01:00.000Z',
};

describe('chatOrder', () => {
  it.each([
    {
      name: 'chats going on first, then queued ones, then ended ones latest first',
      input: [
        { ...RUN, threadId: 'old', endedAt: '2026-01-01T00:01:00.000Z' },
        { ...RUN, threadId: 'queued', state: 'queued' as const, endedAt: undefined },
        { ...RUN, threadId: 'new', endedAt: '2026-01-01T00:05:00.000Z' },
        { ...RUN, threadId: 'working', state: 'working' as const, endedAt: undefined },
      ],
      expected: ['working:working', 'queued:queued', 'new:done', 'old:done'],
    },
    { name: 'nothing', input: [], expected: [] },
  ])('lists $name', ({ input, expected }) => {
    expect(chatOrder(input).map((run) => `${run.threadId}:${run.state}`)).toEqual(expected);
  });
});
