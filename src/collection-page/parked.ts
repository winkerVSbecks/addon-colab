/**
 * Whether the collection page is parked: kept alive but hidden while another story is shown
 * (`keep-alive.tsx`). A parked page is invisible and inert, but listeners it put on the preview's
 * `document` still hear the story's keys, so they check this first. A page that is shown again is not
 * mounted again either, so what it does on mount and must redo on return listens to `onCollectionShown`.
 * Kept on `globalThis`, so the page and the host agree even if a module is loaded twice (hot reload).
 */
const KEY = Symbol.for('storybook-addon-colab/collection-parked-state');

interface ParkedState {
  parked: boolean;
  shown: Set<() => void>;
}

type Store = { [KEY]?: ParkedState };

function state(): ParkedState {
  const store = globalThis as Store;
  store[KEY] ??= { parked: false, shown: new Set() };
  return store[KEY];
}

export function isCollectionParked(): boolean {
  return state().parked;
}

/**
 * `notify: false` when the page shown is not the one that was parked (another collection replaces it):
 * the parked page is about to unmount, and the new one does its mount work anyway.
 */
export function setCollectionParked(parked: boolean, { notify = true }: { notify?: boolean } = {}): void {
  const current = state();
  const wasParked = current.parked;
  current.parked = parked;
  if (notify && wasParked && !parked) for (const listener of [...current.shown]) listener();
}

/** Calls `listener` each time a parked page is shown again. Returns the unsubscribe function. */
export function onCollectionShown(listener: () => void): () => void {
  const { shown } = state();
  shown.add(listener);
  return () => shown.delete(listener);
}
