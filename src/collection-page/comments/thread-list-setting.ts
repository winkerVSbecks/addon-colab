/**
 * Whether the thread sidebar shows while Comments is on. A viewing preference of the person at this
 * browser, not part of the collection: it is kept in localStorage (`addon-colab/thread-sidebar`), so it
 * applies to every collection, lasts across reloads and tabs, and changes in one tab show in the others
 * at once. Closed, pins and the threads at them still show. Every collection page shares the one value
 * (`useThreadListShown`).
 */
import { useSyncExternalStore } from 'react';

export const THREAD_LIST_STORAGE_KEY = 'addon-colab/thread-sidebar';

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The stored choice. Shown unless it was closed: nothing stored, or something not understood, is shown. */
export function readThreadListShown(): boolean {
  try {
    return storage()?.getItem(THREAD_LIST_STORAGE_KEY) !== 'closed';
  } catch {
    return true;
  }
}

let current: boolean | undefined;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= readThreadListShown());

function change(next: boolean) {
  if (next === snapshot()) return;
  current = next;
  listeners.forEach((notify) => notify());
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === THREAD_LIST_STORAGE_KEY || event.key === null) change(readThreadListShown());
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Shows or closes the sidebar on every collection page here, and remembers it. */
export function setThreadListShown(shown: boolean) {
  try {
    storage()?.setItem(THREAD_LIST_STORAGE_KEY, shown ? 'open' : 'closed');
  } catch {
    // Storage unavailable: the choice lasts while the page is open.
  }
  change(shown);
}

/** Forgets the value read from storage, so the next read starts again (tests, stories). */
export function resetThreadListCache() {
  current = undefined;
  listeners.forEach((notify) => notify());
}

export function useThreadListShown(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => true);
}
