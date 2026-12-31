import { afterEach, describe, expect, it, vi } from 'vitest';

import { agentEntries, agentRunsBlocked, ANY_HOST_ENV, localMcpUrl } from './setup';

const DEV = { configType: 'DEVELOPMENT' as const, port: 6006 };

afterEach(() => vi.unstubAllEnvs());

describe('agentEntries', () => {
  it("reads the project's own agents, with an id from the name", () => {
    expect(
      agentEntries([
        { name: 'Claude Agent', command: 'npx', args: ['-y', 'some-agent'], mode: 'acceptEdits' },
        { name: 'Mine', id: 'mine', command: '/usr/local/bin/my-agent', env: { KEY: 'value' } },
      ]),
    ).toMatchInlineSnapshot(`
      {
        "entries": [
          {
            "agent": {
              "args": [
                "-y",
                "some-agent",
              ],
              "command": "npx",
              "id": "claude-agent",
              "mode": "acceptEdits",
              "name": "Claude Agent",
            },
            "kind": "command",
          },
          {
            "agent": {
              "args": [],
              "command": "/usr/local/bin/my-agent",
              "env": {
                "KEY": "value",
              },
              "id": "mine",
              "name": "Mine",
            },
            "kind": "command",
          },
        ],
        "errors": [],
      }
    `);
  });

  it('reads agents of the registry by id, with what the project changes, and "*" for all of them', () => {
    expect(agentEntries(['claude-acp', { registry: 'gemini', name: 'Gemini', mode: 'yolo' }, '*']))
      .toMatchInlineSnapshot(`
      {
        "entries": [
          {
            "id": "claude-acp",
            "kind": "registry",
          },
          {
            "id": "gemini",
            "kind": "registry",
            "mode": "yolo",
            "name": "Gemini",
          },
          {
            "kind": "all",
          },
        ],
        "errors": [],
      }
    `);
  });

  it.each([
    { name: 'no command', input: { name: 'No command' }, expected: 'agents[0].command: expected a program to run' },
    { name: 'no name', input: { command: 'x' }, expected: 'agents[0].name: expected text' },
    {
      name: 'args that are not a list',
      input: { name: 'Bad args', command: 'x', args: 'not-a-list' },
      expected: 'agents[0].args: expected a list of strings',
    },
    { name: 'nothing', input: null, expected: 'agents[0]: expected a registry id or an object' },
    { name: 'an empty registry id', input: { registry: '' }, expected: 'agents[0].registry: expected a registry id' },
    {
      name: 'env values that are not text',
      input: { name: 'Bad env', command: 'x', env: { KEY: 1 } },
      expected: 'agents[0].env: expected text values',
    },
  ])('leaves out an entry with $name and says why', ({ input, expected }) => {
    expect(agentEntries([input])).toEqual({ entries: [], errors: [expected] });
  });

  it.each([
    { name: 'a command with the same name', input: { name: 'ok', command: 'again' } },
    { name: 'a registry id', input: 'ok' },
  ])('keeps the first of two agents with one id: $name', ({ input }) => {
    expect(agentEntries([{ name: 'Ok', command: 'ok' }, input])).toEqual({
      entries: [{ kind: 'command', agent: { id: 'ok', name: 'Ok', command: 'ok', args: [] } }],
      errors: ['agents[1]: another agent already has the id "ok"'],
    });
  });

  it.each([
    { name: 'an absent option', input: undefined, expected: { entries: [], errors: [] } },
    {
      name: 'an option that is not a list',
      input: 'claude-acp',
      expected: { entries: [], errors: ['agents: expected a list'] },
    },
  ])('has no agents for $name', ({ input, expected }) => {
    expect(agentEntries(input)).toEqual(expected);
  });
});

describe('agentRunsBlocked', () => {
  it.each([
    { name: 'no host', input: { ...DEV }, expected: undefined },
    { name: 'localhost', input: { ...DEV, host: 'localhost' }, expected: undefined },
    { name: '127.0.0.1', input: { ...DEV, host: '127.0.0.1' }, expected: undefined },
    { name: '::1', input: { ...DEV, host: '::1' }, expected: undefined },
    {
      name: 'a build',
      input: { ...DEV, configType: 'PRODUCTION' as const },
      expected: 'agents run from the development server only',
    },
    { name: 'no port', input: { configType: 'DEVELOPMENT' as const }, expected: 'the dev server has no port' },
    {
      name: 'every interface',
      input: { ...DEV, host: '0.0.0.0' },
      expected:
        'the dev server listens on 0.0.0.0, which other machines can reach. Start Storybook without --host, or set COLAB_AGENTS_ANY_HOST=1 if you trust everything that can reach it',
    },
    {
      name: 'a name on the network',
      input: { ...DEV, host: 'my-laptop.local' },
      expected:
        'the dev server listens on my-laptop.local, which other machines can reach. Start Storybook without --host, or set COLAB_AGENTS_ANY_HOST=1 if you trust everything that can reach it',
    },
    {
      name: 'every host name allowed',
      input: { ...DEV, allowedHosts: true as const },
      expected:
        'core.allowedHosts lets the dev server be reached under other names. Remove it, or set COLAB_AGENTS_ANY_HOST=1 if you trust everything that can reach it',
    },
    {
      name: 'another host name allowed',
      input: { ...DEV, allowedHosts: ['my.tunnel.dev'] },
      expected:
        'core.allowedHosts lets the dev server be reached under other names. Remove it, or set COLAB_AGENTS_ANY_HOST=1 if you trust everything that can reach it',
    },
    { name: 'no other host name allowed', input: { ...DEV, allowedHosts: [] }, expected: undefined },
  ])('with $name', ({ input, expected }) => {
    expect(agentRunsBlocked(input)).toBe(expected);
  });

  it('allows any host when the user says they trust the network', () => {
    vi.stubEnv(ANY_HOST_ENV, '1');
    expect(agentRunsBlocked({ ...DEV, host: '0.0.0.0' })).toBeUndefined();
  });
});

describe('localMcpUrl', () => {
  it.each([
    { name: 'no host', input: { ...DEV }, expected: 'http://localhost:6006/colab/mcp' },
    {
      name: 'https on loopback',
      input: { ...DEV, host: '127.0.0.1', https: true },
      expected: 'https://127.0.0.1:6006/colab/mcp',
    },
    { name: 'every interface', input: { ...DEV, host: '0.0.0.0' }, expected: 'http://localhost:6006/colab/mcp' },
    { name: 'IPv6 loopback', input: { ...DEV, host: '::1' }, expected: 'http://[::1]:6006/colab/mcp' },
  ])('with $name', ({ input, expected }) => {
    expect(localMcpUrl(input)).toBe(expected);
  });
});
