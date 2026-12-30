import { RequestError } from '@agentclientprotocol/sdk';
import { describe, expect, it } from 'vitest';

import { AgentError, describeAgentError } from './session';

describe('describeAgentError', () => {
  it.each([
    {
      name: 'an error written for the user',
      input: new AgentError('Could not start Claude.'),
      expected: 'Could not start Claude.',
    },
    {
      name: 'a sign-in request',
      input: new RequestError(-32000, 'Authentication required'),
      expected: 'The agent needs you to sign in. Start it once in a terminal, sign in, then try again.',
    },
    {
      name: 'the detail an agent puts in its data',
      input: new RequestError(-32603, 'Internal error', { details: 'Credit balance too low' }),
      expected: 'Internal error: Credit balance too low',
    },
    {
      name: 'data that is text',
      input: new RequestError(-32603, 'Internal error', 'Rate limited'),
      expected: 'Internal error: Rate limited',
    },
    { name: 'any other error', input: new Error('socket hang up'), expected: 'socket hang up' },
    { name: 'an error that says nothing', input: new Error(' '), expected: 'The agent failed without saying why.' },
  ])('describes $name', ({ input, expected }) => {
    expect(describeAgentError(input)).toBe(expected);
  });
});
