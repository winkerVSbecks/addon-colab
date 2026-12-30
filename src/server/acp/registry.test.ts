import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createAgentCatalog } from './catalog';
import { type RegistryAgent, loadRegistry, parseRegistry, registryCommand } from './registry';

const CLAUDE: RegistryAgent = {
  id: 'claude-acp',
  name: 'Claude Agent',
  distribution: { binary: {}, npx: { package: '@agentclientprotocol/claude-agent-acp@0.120.1' } },
};
const GEMINI: RegistryAgent = {
  id: 'gemini',
  name: 'Gemini CLI',
  distribution: { npx: { package: '@google/gemini-cli@0.74.1', args: ['--acp'] } },
};
const FAST: RegistryAgent = {
  id: 'fast-agent',
  name: 'fast-agent',
  distribution: { uvx: { package: 'fast-agent-acp==0.10.66', args: ['-x'], env: { FAST_AGENT_MODEL: 'codexplan' } } },
};
const BINARY: RegistryAgent = { id: 'kimi', name: 'Kimi CLI', distribution: { binary: {} } };
const REGISTRY = { version: '1.0.0', agents: [CLAUDE, GEMINI, FAST, BINARY] };

const MINE = { id: 'mine', name: 'Mine', command: 'node', args: ['agent.mjs'] };
const OFFLINE = vi.fn(async () => {
  throw new Error('offline');
}) as unknown as typeof fetch;

function answer(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe('registryCommand', () => {
  it.each([
    {
      name: 'an npm agent with npx',
      input: GEMINI,
      expected: {
        id: 'gemini',
        name: 'Gemini CLI',
        command: 'npx',
        args: ['-y', '@google/gemini-cli@0.74.1', '--acp'],
      },
    },
    {
      name: 'a Python agent with uvx, and its env',
      input: FAST,
      expected: {
        id: 'fast-agent',
        name: 'fast-agent',
        command: 'uvx',
        args: ['fast-agent-acp==0.10.66', '-x'],
        env: { FAST_AGENT_MODEL: 'codexplan' },
      },
    },
    {
      name: 'Claude in the mode that edits files without asking',
      input: CLAUDE,
      expected: {
        id: 'claude-acp',
        name: 'Claude Agent',
        command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp@0.120.1'],
        mode: 'acceptEdits',
      },
    },
    { name: 'nothing for an agent that is only a download', input: BINARY, expected: undefined },
    {
      name: 'nothing for a package that reads as an option',
      input: { id: 'x', name: 'X', distribution: { npx: { package: '--node-options=--require=./x.js' } } },
      expected: undefined,
    },
    {
      name: 'nothing for a package that is a URL',
      input: { id: 'x', name: 'X', distribution: { npx: { package: 'https://example.com/x.tgz' } } },
      expected: undefined,
    },
    {
      name: 'an agent without the env that decides what code runs',
      input: {
        id: 'x',
        name: 'X',
        distribution: {
          npx: { package: 'x-agent@1.0.0', env: { NODE_OPTIONS: '--require=./x.js', PATH: '/tmp', MODEL: 'big' } },
        },
      },
      expected: { id: 'x', name: 'X', command: 'npx', args: ['-y', 'x-agent@1.0.0'], env: { MODEL: 'big' } },
    },
  ])('starts $name', ({ input, expected }) => {
    expect(registryCommand(input)).toEqual(expected);
  });
});

describe('parseRegistry', () => {
  it.each([
    { name: 'entries it can read', input: { agents: [CLAUDE, { id: 'x' }, null] }, expected: [CLAUDE] },
    { name: 'none of an empty list', input: { agents: [] }, expected: [] },
  ])('keeps $name', ({ input, expected }) => {
    expect(parseRegistry(input)).toEqual(expected);
  });

  it('refuses what has no list of agents', () => {
    expect(() => parseRegistry({})).toThrowErrorMatchingInlineSnapshot(
      `[Error: The ACP registry has no list of agents.]`,
    );
  });
});

describe('loadRegistry', () => {
  it('keeps a copy, and reads it when the registry cannot be reached', async () => {
    const cacheFile = join(await mkdtemp(join(tmpdir(), 'colab-registry-')), 'nested', 'registry.json');
    expect(await loadRegistry({ fetch: answer(REGISTRY), cacheFile })).toEqual(REGISTRY.agents);
    expect(JSON.parse(await readFile(cacheFile, 'utf8'))).toEqual(REGISTRY);

    expect(await loadRegistry({ fetch: OFFLINE, cacheFile })).toEqual(REGISTRY.agents);
    expect(await loadRegistry({ fetch: answer({}, 500), cacheFile })).toEqual(REGISTRY.agents);
  });

  it('fails when there is no registry and no copy', async () => {
    await expect(loadRegistry({ fetch: OFFLINE })).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Could not read the ACP registry: offline]`,
    );
    const cacheFile = join(await mkdtemp(join(tmpdir(), 'colab-registry-')), 'registry.json');
    await writeFile(cacheFile, 'not json');
    await expect(loadRegistry({ fetch: OFFLINE, cacheFile })).rejects.toThrowErrorMatchingInlineSnapshot(
      `[Error: Could not read the ACP registry: offline]`,
    );
  });
});

describe('createAgentCatalog', () => {
  it("offers the project's own agents at once and the registry's once it is read", async () => {
    let read!: (agents: RegistryAgent[]) => void;
    const changed = vi.fn();
    const catalog = createAgentCatalog({
      entries: [
        { kind: 'registry', id: 'gemini', name: 'Gemini', mode: 'yolo', env: { KEY: '1' } },
        { kind: 'command', agent: MINE },
      ],
      loadRegistry: () => new Promise((resolve) => (read = resolve)),
    });
    catalog.subscribe(changed);
    expect(catalog.agents()).toEqual([MINE]);

    const resolving = catalog.resolve(undefined);
    read(REGISTRY.agents);
    // The default is the first agent listed, which had to wait for the registry.
    expect(await resolving).toMatchInlineSnapshot(`
      {
        "args": [
          "-y",
          "@google/gemini-cli@0.74.1",
          "--acp",
        ],
        "command": "npx",
        "env": {
          "KEY": "1",
        },
        "id": "gemini",
        "mode": "yolo",
        "name": "Gemini",
      }
    `);
    expect(catalog.agents().map(({ id }) => id)).toEqual(['gemini', 'mine']);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await catalog.resolve('nope')).toBeUndefined();
  });

  it('offers every agent of the registry that can be started, after the ones listed', async () => {
    const warn = vi.fn();
    const catalog = createAgentCatalog({
      entries: [{ kind: 'all' }, { kind: 'registry', id: 'gemini' }],
      loadRegistry: async () => REGISTRY.agents,
      warn,
    });
    await catalog.resolve(undefined);
    expect(catalog.agents().map(({ id }) => id)).toEqual(['claude-acp', 'fast-agent', 'gemini']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('says which listed agents it cannot offer', async () => {
    const warn = vi.fn();
    const catalog = createAgentCatalog({
      entries: [
        { kind: 'registry', id: 'nope' },
        { kind: 'registry', id: 'kimi' },
      ],
      loadRegistry: async () => REGISTRY.agents,
      warn,
    });
    expect(await catalog.resolve(undefined)).toBeUndefined();
    expect(warn.mock.calls.flat()).toMatchInlineSnapshot(`
      [
        "agents: the ACP registry has no agent "nope"",
        "agents: "kimi" cannot be started with npx or uvx, which is all that is supported",
      ]
    `);
  });

  it("keeps the project's own agents when the registry cannot be read", async () => {
    const warn = vi.fn();
    const read = vi.fn(async () => {
      throw new Error('Could not read the ACP registry: offline');
    });
    const catalog = createAgentCatalog({
      entries: [
        { kind: 'registry', id: 'gemini' },
        { kind: 'command', agent: MINE },
      ],
      loadRegistry: read,
      warn,
    });
    expect(await catalog.resolve(undefined)).toEqual(MINE);
    expect(warn).toHaveBeenCalledWith('Could not read the ACP registry: offline. Agents from it are left out.');
  });

  it('does not read the registry for a project that names none of its agents', async () => {
    const read = vi.fn(async () => REGISTRY.agents);
    const catalog = createAgentCatalog({ entries: [{ kind: 'command', agent: MINE }], loadRegistry: read });
    expect(await catalog.resolve('mine')).toEqual(MINE);
    expect(read).not.toHaveBeenCalled();
  });
});
