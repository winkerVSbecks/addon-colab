/**
 * The canvas background: whether the dot grid shows, and the colour behind the stories. A viewing
 * preference of the person at this browser, not part of the collection: it is kept in localStorage
 * (`addon-colab/canvas-background`), so it applies to every collection, lasts across reloads and
 * tabs, and changes in one tab show in the others at once. It is never written to the collection
 * file or sent over the channel, so teammates and the agent keep their own. Every canvas on the page
 * shares the one value (`useCanvasBackground`).
 *
 * `theme` follows Storybook's theme (its app background, light or dark); the others are fixed colours,
 * whatever the theme, with dots that show on them. On a fixed colour, what is drawn on the canvas (story
 * titles, the zoom panel) uses the light or dark theme that reads on it (`canvasScheme`).
 */
import { useSyncExternalStore } from 'react';

export const CANVAS_FILLS = ['theme', 'white', 'light', 'dark', 'black'] as const;
export type CanvasFill = (typeof CANVAS_FILLS)[number];

export interface CanvasBackground {
  dots: boolean;
  fill: CanvasFill;
}

export const DEFAULT_CANVAS_BACKGROUND: CanvasBackground = { dots: true, fill: 'theme' };

export const CANVAS_FILL_LABELS: Record<CanvasFill, string> = {
  theme: 'Theme',
  white: 'White',
  light: 'Light grey',
  dark: 'Dark grey',
  black: 'Black',
};

/** The fixed colours: the background and a dot that shows on it. */
const FIXED: Record<Exclude<CanvasFill, 'theme'>, { color: string; dot: string }> = {
  white: { color: '#ffffff', dot: 'rgba(0, 0, 0, 0.2)' },
  light: { color: '#f1f3f5', dot: 'rgba(0, 0, 0, 0.2)' },
  dark: { color: '#222425', dot: 'rgba(255, 255, 255, 0.2)' },
  black: { color: '#000000', dot: 'rgba(255, 255, 255, 0.22)' },
};

/** The colour scheme that reads on a fill: undefined for `theme`, which keeps the page's theme. */
export function canvasScheme(fill: CanvasFill): 'light' | 'dark' | undefined {
  if (fill === 'theme') return undefined;
  return fill === 'dark' || fill === 'black' ? 'dark' : 'light';
}

/** The background and dot colours for a fill, given the theme's. */
export function canvasColors(fill: CanvasFill, theme: { color: string; dot: string }): { color: string; dot: string } {
  return fill === 'theme' ? theme : FIXED[fill];
}

/** A swatch colour for a fill in a menu (the theme's own for `theme`). */
export function fillSwatch(fill: CanvasFill, themeColor: string): string {
  return fill === 'theme' ? themeColor : FIXED[fill].color;
}

export const CANVAS_BACKGROUND_STORAGE_KEY = 'addon-colab/canvas-background';

function isFill(value: unknown): value is CanvasFill {
  return typeof value === 'string' && (CANVAS_FILLS as readonly string[]).includes(value);
}

/** A stored setting; anything missing or not understood falls back to the default, field by field. */
export function parseCanvasBackground(raw: string | null | undefined): CanvasBackground {
  if (!raw) return DEFAULT_CANVAS_BACKGROUND;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_CANVAS_BACKGROUND;
  }
  if (!value || typeof value !== 'object') return DEFAULT_CANVAS_BACKGROUND;
  const { dots, fill } = value as Record<string, unknown>;
  return {
    dots: typeof dots === 'boolean' ? dots : DEFAULT_CANVAS_BACKGROUND.dots,
    fill: isFill(fill) ? fill : DEFAULT_CANVAS_BACKGROUND.fill,
  };
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readCanvasBackground(store: Storage | undefined = storage()): CanvasBackground {
  try {
    return parseCanvasBackground(store?.getItem(CANVAS_BACKGROUND_STORAGE_KEY));
  } catch {
    return DEFAULT_CANVAS_BACKGROUND;
  }
}

export function writeCanvasBackground(value: CanvasBackground, store: Storage | undefined = storage()) {
  try {
    store?.setItem(CANVAS_BACKGROUND_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Storage unavailable: the setting lasts while the page is open.
  }
}

// Every canvas in this page shares one value, so a change shows in all of them at once.
let current: CanvasBackground | undefined;
const listeners = new Set<() => void>();

function snapshot(): CanvasBackground {
  return (current ??= readCanvasBackground());
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CANVAS_BACKGROUND_STORAGE_KEY && event.key !== null) return;
    const next = readCanvasBackground();
    if (current && next.dots === current.dots && next.fill === current.fill) return;
    current = next;
    listeners.forEach((notify) => notify());
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Changes part of the setting, stores it, and updates every canvas in the page. */
export function setCanvasBackground(change: Partial<CanvasBackground>) {
  const previous = snapshot();
  const next = { ...previous, ...change };
  if (next.dots === previous.dots && next.fill === previous.fill) return;
  current = next;
  writeCanvasBackground(next);
  listeners.forEach((notify) => notify());
}

/** Forgets the value read from storage, so the next read starts again (tests, stories). */
export function resetCanvasBackgroundCache() {
  current = undefined;
  listeners.forEach((notify) => notify());
}

/** The canvas background setting and a way to change part of it; kept in step with other tabs. */
export function useCanvasBackground(): [CanvasBackground, (change: Partial<CanvasBackground>) => void] {
  const value = useSyncExternalStore(subscribe, snapshot, () => DEFAULT_CANVAS_BACKGROUND);
  return [value, setCanvasBackground];
}
