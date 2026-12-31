import { useSyncExternalStore } from 'react';

/** A preference of the person at this browser, not part of a collection. */
export const AGENT_CHOICE_STORAGE_KEY = 'addon-colab/agent';

let current: string | null | undefined;
const listeners = new Set<() => void>();

/** Remembers the agent with this id as the one to use. */
export function chooseAgent(id: string): void {
  if (id === snapshot()) return;
  current = id;
  try {
    globalThis.localStorage?.setItem(AGENT_CHOICE_STORAGE_KEY, id);
  } catch {
    // Kept for this page only.
  }
  listeners.forEach((notify) => notify());
}

/** The id of the agent chosen at this browser, or null when none was. It may no longer be offered. */
export function useAgentChoice(): string | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/** For tests: forget what was read. */
export function resetAgentChoice(): void {
  current = undefined;
}

function read(): string | null {
  try {
    return globalThis.localStorage?.getItem(AGENT_CHOICE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function snapshot(): string | null {
  return current === undefined ? (current = read()) : current;
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== AGENT_CHOICE_STORAGE_KEY) return;
    current = read();
    listener();
  };
  listeners.add(listener);
  globalThis.addEventListener?.('storage', onStorage);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener?.('storage', onStorage);
  };
}
