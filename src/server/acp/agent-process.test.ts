import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startAgent } from './agent-process';
import type { AgentCommand, AgentLink, AgentLinkHandlers, TurnUpdate } from './types';

const SCRIPT = fileURLToPath(new URL('./testing/stdio-agent.mjs', import.meta.url));
const OPTIONS = { cwd: process.cwd(), clientInfo: { name: 'test', version: '0' } };
const STDIO: AgentCommand = { id: 'stdio', name: 'Stdio agent', command: process.execPath, args: [SCRIPT] };

const updates: TurnUpdate[] = [];
const HANDLERS: AgentLinkHandlers = {
  onUpdate: (_sessionId, update) => void updates.push(update),
  onPermission: async () => null,
};

let link: AgentLink | undefined;
afterEach(() => {
  link?.close();
  link = undefined;
  updates.length = 0;
});

describe('startAgent', () => {
  it('starts the command, passes its env, and runs a turn over stdio', async () => {
    link = await startAgent({ ...STDIO, env: { FAKE_REPLY: 'hello from the child' } }, HANDLERS, OPTIONS);
    expect(link.features).toEqual({ httpMcp: false, resume: false });
    const { sessionId } = await link.newSession({ cwd: OPTIONS.cwd, mcpServers: [] });
    expect(sessionId).toMatch(/^pid-\d+$/);
    await expect(link.prompt(sessionId, 'hi')).resolves.toBe('end_turn');
    expect(updates).toEqual([{ type: 'message', text: 'hello from the child' }]);
  });

  it('ends the process when the link is closed', async () => {
    link = await startAgent(STDIO, HANDLERS, OPTIONS);
    const { sessionId } = await link.newSession({ cwd: OPTIONS.cwd, mcpServers: [] });
    const pid = Number(sessionId.slice(4));
    link.close();
    await link.closed;
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });

  it.each([
    {
      name: 'the agent exits before it is ready',
      input: { ...STDIO, args: [SCRIPT, 'crash'] },
      expected: "Stdio agent exited with code 3 before it was ready. Storybook's terminal has what it printed.",
    },
    {
      name: 'the command does not exist',
      input: { ...STDIO, command: 'colab-no-such-agent-binary' },
      expected: 'Could not start Stdio agent (`colab-no-such-agent-binary`): spawn colab-no-such-agent-binary ENOENT',
    },
  ])('says why when $name', async ({ input, expected }) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(startAgent(input, HANDLERS, OPTIONS)).rejects.toThrow(expected);
    logged.mockRestore();
  });

  it('prints what a failed agent said in the terminal only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(startAgent({ ...STDIO, args: [SCRIPT, 'crash'] }, HANDLERS, OPTIONS)).rejects.toThrow();
    expect(logged.mock.calls.flat().join('\n')).toContain('missing API key');
    logged.mockRestore();
  });

  it('ends a process that is still starting when aborted', async () => {
    const stop = new AbortController();
    const starting = startAgent({ ...STDIO, args: [SCRIPT, 'hang'] }, HANDLERS, { ...OPTIONS, signal: stop.signal });
    stop.abort();
    await expect(starting).rejects.toThrow('Stdio agent was stopped by SIGTERM before it was ready.');
  });
});
