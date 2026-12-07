/**
 * Whether the collection page is parked: kept alive but hidden while another story is shown
 * (`keep-alive.tsx`). A parked page is invisible and inert, but listeners it put on the preview's
 * `document` still hear the story's keys, so they check this first. Kept on `globalThis`, so the
 * page and the host agree even if a module is loaded twice (hot reload).
 */
const KEY = Symbol.for('storybook-addon-colab/collection-parked');

type Store = { [KEY]?: boolean };

export function isCollectionParked(): boolean {
  return (globalThis as Store)[KEY] === true;
}

export function setCollectionParked(parked: boolean): void {
  (globalThis as Store)[KEY] = parked;
}
