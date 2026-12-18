import { describe, expect, it, vi } from 'vitest';

import { claimAddonShortcut, type ShortcutApi } from './addon-shortcut';

/** Storybook's shortcut module, as far as `claimAddonShortcut` meets it: a registry object and the persisted keys. */
function fakeStorybook() {
  const registry: ReturnType<ShortcutApi['getAddonsShortcuts']> = {};
  const keys: Record<string, string[]> = {};
  const api = {
    getAddonsShortcuts: () => registry,
    setAddonShortcut: vi.fn((addon: string, shortcut: Parameters<ShortcutApi['setAddonShortcut']>[1]) => {
      const id = `${addon}-${shortcut.actionName}`;
      const previous = registry[id];
      registry[id] = shortcut;
      // As Storybook does: anything but a re-registration of the same defaults resets the keys.
      if (!previous || previous.defaultShortcut.join() !== shortcut.defaultShortcut.join())
        keys[id] = shortcut.defaultShortcut;
      return Promise.resolve(shortcut);
    }),
  };
  return { api, registry, keys };
}

const shortcut = (action = () => {}, defaultShortcut = ['C']) => ({
  label: 'Comment on the story',
  defaultShortcut,
  actionName: `comment-${Math.random()}`,
  showInMenu: false,
  action,
});

describe('claimAddonShortcut', () => {
  it('registers the shortcut, and the release takes it out of the registry', () => {
    const { api, registry } = fakeStorybook();
    const s = shortcut();
    const release = claimAddonShortcut(api, 'colab', s);
    expect(api.setAddonShortcut).toHaveBeenCalledWith('colab', s);
    expect(registry[`colab-${s.actionName}`]).toBe(s);
    release();
    expect(`colab-${s.actionName}` in registry).toBe(false);
  });

  it('puts a released shortcut back without resetting the keys chosen in the settings', () => {
    const { api, registry, keys } = fakeStorybook();
    const first = shortcut();
    const id = `colab-${first.actionName}`;
    claimAddonShortcut(api, 'colab', first)();
    keys[id] = ['X'];
    const action = vi.fn();
    const again = { ...first, action };
    const release = claimAddonShortcut(api, 'colab', again);
    expect(api.setAddonShortcut).toHaveBeenCalledTimes(1);
    expect(registry[id]).toBe(again);
    expect(keys[id]).toEqual(['X']);
    release();
    expect(id in registry).toBe(false);
  });

  it('registers through Storybook again when the default keys changed', () => {
    const { api, keys } = fakeStorybook();
    const first = shortcut();
    claimAddonShortcut(api, 'colab', first)();
    claimAddonShortcut(api, 'colab', { ...first, defaultShortcut: ['K'] });
    expect(api.setAddonShortcut).toHaveBeenCalledTimes(2);
    expect(keys[`colab-${first.actionName}`]).toEqual(['K']);
  });

  it('a stale release leaves a newer claim in place', () => {
    const { api, registry } = fakeStorybook();
    const first = shortcut();
    const id = `colab-${first.actionName}`;
    const releaseFirst = claimAddonShortcut(api, 'colab', first);
    const second = { ...first };
    void api.setAddonShortcut('colab', second);
    releaseFirst();
    expect(registry[id]).toBe(second);
  });
});
