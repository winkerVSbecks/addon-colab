import { describe, expect, it } from 'vitest';

import type { AgentRun } from '../../../agent-runs';
import { chatOrder } from './AgentChats';

const RUN: AgentRun = {
  id: 'run',
  collectionId: 'review',
  threadId: 't1',
  agentId: 'claude',
  chatId: 'a',
  state: 'done',
  createdAt: '2026-01-01T00:00:00.000Z',
  endedAt: '2026-01-01T00:01:00.000Z',
};

describe('chatOrder', () => {
  it.each([
    {
      name: 'chats going on first, then queued ones, then ended ones latest first',
      input: [
        { ...RUN, chatId: 'old', endedAt: '2026-01-01T00:01:00.000Z' },
        { ...RUN, chatId: 'queued', state: 'queued' as const, endedAt: undefined },
        { ...RUN, chatId: 'new', endedAt: '2026-01-01T00:05:00.000Z' },
        { ...RUN, chatId: 'working', state: 'working' as const, endedAt: undefined },
      ],
      expected: ['working:working', 'queued:queued', 'new:done', 'old:done'],
    },
    {
      name: 'a shared chat by its run that is still going',
      input: [
        { ...RUN, threadId: 't1', state: 'done' as const },
        { ...RUN, threadId: 't2', state: 'working' as const, endedAt: undefined },
      ],
      expected: ['a:working'],
    },
    {
      name: 'an ended shared chat by the run that ended last',
      input: [
        { ...RUN, threadId: 't1', state: 'done' as const, endedAt: '2026-01-01T00:01:00.000Z' },
        { ...RUN, threadId: 't2', state: 'failed' as const, endedAt: '2026-01-01T00:09:00.000Z' },
      ],
      expected: ['a:failed'],
    },
    { name: 'nothing', input: [], expected: [] },
  ])('lists $name', ({ input, expected }) => {
    expect(chatOrder(input).map((chat) => `${chat.id}:${chat.runs[0]!.state}`)).toEqual(expected);
  });
});
