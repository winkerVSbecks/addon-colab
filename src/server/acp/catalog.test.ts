import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAgentCatalog } from './catalog';

const REGISTRY = [{ id: 'claude-acp', name: 'Claude', distribution: { npx: { package: 'claude-acp@1.0.0' } } }];
const MINE = { id: 'mine', name: 'Mine', command: 'my-agent' };

afterEach(() => {
  vi.useRealTimers();
});

describe('createAgentCatalog', () => {
  it('gives an agent of the project without waiting for the registry', async () => {
    const catalog = createAgentCatalog({
      entries: [{ kind: 'command', agent: MINE }, { kind: 'all' }],
      loadRegistry: () => new Promise(() => {}),
    });
    expect([await catalog.resolve(undefined), await catalog.resolve('mine')]).toEqual([MINE, MINE]);
  });

  it('reads the registry again when asked a while after it failed', async () => {
    vi.useFakeTimers();
    const loadRegistry = vi.fn().mockRejectedValueOnce(new Error('Registry unreachable')).mockResolvedValue(REGISTRY);
    const warn = vi.fn();
    const catalog = createAgentCatalog({ entries: [{ kind: 'registry', id: 'claude-acp' }], loadRegistry, warn });

    expect(await catalog.resolve('claude-acp')).toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Registry unreachable. Agents from it are left out.');
    // Too soon: the failure stands.
    expect(await catalog.resolve('claude-acp')).toBeUndefined();
    expect(loadRegistry).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    expect((await catalog.resolve('claude-acp'))?.name).toBe('Claude');
    expect(catalog.agents().map((agent) => agent.id)).toEqual(['claude-acp']);
  });
});
