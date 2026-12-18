import type { API } from 'storybook/manager-api';

type AddonShortcut = Parameters<API['setAddonShortcut']>[1];

export interface ShortcutApi {
  getAddonsShortcuts: () => Record<string, AddonShortcut | undefined>;
  setAddonShortcut: (addon: string, shortcut: AddonShortcut) => unknown;
}

/** Shortcuts taken out by `claimAddonShortcut`, by id. */
const released = new Map<string, AddonShortcut>();

/**
 * Puts an addon shortcut in Storybook's registry until the returned function is called, which takes it out.
 *
 * Storybook calls `preventDefault()` on, and stops, every key that matches a registered shortcut, also when
 * the shortcut's action has nothing to do. Claim a shortcut only while it does something, so other listeners
 * (the collection page's `C`, the sidebar's type-ahead) get its keys the rest of the time. Storybook has no way to
 * take a shortcut out, so this deletes it from the registry object `getAddonsShortcuts()` returns (Storybook's own).
 *
 * The first claim goes through `setAddonShortcut`. Later claims of the same default keys put the entry back directly:
 * `setAddonShortcut` on a missing entry would also reset the keys a person chose in Storybook's settings.
 */
export function claimAddonShortcut(api: ShortcutApi, addon: string, shortcut: AddonShortcut): () => void {
  const id = `${addon}-${shortcut.actionName}`;
  const registry = api.getAddonsShortcuts();
  const previous = released.get(id);
  if (!registry[id] && previous && sameKeys(previous.defaultShortcut, shortcut.defaultShortcut)) {
    registry[id] = shortcut;
  } else {
    void api.setAddonShortcut(addon, shortcut);
  }
  return () => {
    const registered = api.getAddonsShortcuts();
    if (registered[id] !== shortcut) return;
    delete registered[id];
    released.set(id, shortcut);
  };
}

const sameKeys = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);
