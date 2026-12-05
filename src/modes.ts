/**
 * A story's Chromatic modes, and the `globals` URL parameter that loads a story in one. Pure, so the
 * page and its tests share it.
 *
 * - Modes come from `parameters.chromatic.modes`, Chromatic's format: an object of mode name to the
 *   globals the story is rendered with, e.g. `{ dark: { theme: 'dark' }, mobile: { viewport: 'mobile1' } }`.
 *   Storybook merges parameters from the project, the component and the story (plain objects deeply),
 *   so a story can turn off a mode it inherits with `{ dark: { disable: true } }`, as in Chromatic.
 * - A mode's `viewport` is a viewport key, a width in pixels (`1200`, `'1200px'`), Storybook's
 *   `{ value, isRotated }` global, or `{ width }`. It becomes a viewport choice (see `src/viewports.ts`)
 *   rather than a global, so the frame is drawn at that width. Rotation is not supported.
 * - Every other key is a global, written to the frame's URL as Storybook does
 *   (`globals=theme:dark;locale:fr`). A value Storybook would refuse in the URL (a function, an array, a
 *   class instance, a string with characters outside `[a-zA-Z0-9 _-]` that is not a number or colour)
 *   is left out and listed in `skippedGlobals`.
 */
import { MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, type ViewportChoice } from './collection-file';
import { type StorybookViewportMap, type ViewportOption, pixels, viewportOptions } from './viewports';

/** One of a story's modes, in the order the story's parameters declare them. */
export interface StoryMode {
  /** The mode's key in `parameters.chromatic.modes`, e.g. "dark" or "Mobile dark". */
  name: string;
  /** The globals the mode sets, other than `viewport` and `disable`. */
  globals: Record<string, unknown>;
  /** The mode's viewport, when it sets one that maps to a viewport choice. */
  viewport?: ViewportChoice;
  /** Globals the frame cannot carry (`viewport` included when it maps to no viewport). */
  skippedGlobals?: string[];
}

/** The parts of a prepared story's parameters this reads. */
export interface ModeParameters {
  chromatic?: { modes?: unknown } | unknown;
  viewport?: { options?: StorybookViewportMap } | unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * A mode's viewport as a viewport choice, or undefined when it names no viewport in the list or its
 * width is out of range.
 */
export function modeViewport(value: unknown, options: readonly ViewportOption[]): ViewportChoice | undefined {
  if (isPlainObject(value)) {
    if ('value' in value) return modeViewport(value.value, options);
    if ('width' in value) return modeViewport(value.width, options);
    return undefined;
  }
  if (typeof value === 'string') {
    const key = value.trim();
    if (options.some((option) => option.key === key)) return { name: key };
    const byName = options.find((option) => option.name.toLowerCase() === key.toLowerCase());
    if (byName) return { name: byName.key };
    // Storybook's `{width}-{height}` global value, e.g. `390-100pct`.
    const size = key.match(/^(\d{1,4})(?:px)?-\d{1,4}[a-z]{0,4}$/);
    if (size) return modeViewport(Number(size[1]), options);
  }
  const width = pixels(value);
  if (width === undefined || width < MIN_VIEWPORT_WIDTH || width > MAX_VIEWPORT_WIDTH) return undefined;
  return { width };
}

/**
 * The modes of a story prepared with the preview's `loadStory`, in declared order, without the ones
 * turned off with `disable: true`. Empty when the story has none.
 */
export function storyModes(parameters: ModeParameters | undefined | null): StoryMode[] {
  const chromatic = parameters?.chromatic;
  const modes = isPlainObject(chromatic) ? chromatic.modes : undefined;
  if (!isPlainObject(modes)) return [];
  const viewport = parameters?.viewport;
  const options = viewportOptions(isPlainObject(viewport) ? (viewport.options as StorybookViewportMap) : undefined);

  const result: StoryMode[] = [];
  for (const [name, entry] of Object.entries(modes)) {
    if (!isPlainObject(entry) || entry.disable === true) continue;
    const globals: Record<string, unknown> = { ...entry };
    const viewportValue = globals.viewport;
    delete globals.disable;
    delete globals.viewport;
    const mode: StoryMode = { name, globals };
    const skipped = encodeGlobals(globals).skipped;
    if (viewportValue !== undefined) {
      const choice = modeViewport(viewportValue, options);
      if (choice) mode.viewport = choice;
      else skipped.unshift('viewport');
    }
    if (skipped.length) mode.skippedGlobals = skipped;
    result.push(mode);
  }
  return result;
}

// Storybook's rules for values in the `args` and `globals` URL parameters (storybook/internal/router).
const VALID = /^[a-zA-Z0-9 _-]*$/;
const NUMBER = /^-?[0-9]+(\.[0-9]+)?$/;
const HEX = /^#([a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i;
const COLOR = /^(rgba?|hsla?)\(([0-9]{1,3}),\s?([0-9]{1,3})%?,\s?([0-9]{1,3})%?,?\s?([0-9](\.[0-9]{1,2})?)?\)$/i;

/** `key:value` pairs for one global, or undefined when Storybook would refuse it in a URL. */
function encodeEntry(key: string, value: unknown): string[] | undefined {
  if (!key || !VALID.test(key)) return undefined;
  if (value === null) return [`${key}:!null`];
  if (value === undefined) return [`${key}:!undefined`];
  if (typeof value === 'boolean') return [`${key}:!${value}`];
  if (typeof value === 'number') return Number.isFinite(value) ? [`${key}:${value}`] : undefined;
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? undefined : [`${key}:!date(${value.toISOString()})`];
  if (typeof value === 'string') {
    if (HEX.test(value)) return [`${key}:!hex(${value.slice(1)})`];
    if (COLOR.test(value)) return [`${key}:!${value.replace(/[\s%]/g, '')}`];
    return VALID.test(value) || NUMBER.test(value) ? [`${key}:${value}`] : undefined;
  }
  if (isPlainObject(value)) {
    const parts: string[] = [];
    for (const [child, childValue] of Object.entries(value)) {
      if (!child || !VALID.test(child)) return undefined;
      const encoded = encodeEntry(child, childValue);
      if (!encoded) return undefined;
      parts.push(...encoded.map((part) => `${key}.${part}`));
    }
    return parts;
  }
  return undefined;
}

/**
 * Storybook's `globals` URL parameter for a set of globals (`theme:dark;viewport.value:mobile1`),
 * before URL encoding, and the keys left out because Storybook would refuse them. Spaces are kept as
 * spaces: `URLSearchParams` writes them as `+`, as Storybook's own URLs do.
 */
export function encodeGlobals(globals: Record<string, unknown>): { param: string; skipped: string[] } {
  const parts: string[] = [];
  const skipped: string[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const encoded = encodeEntry(key, value);
    if (encoded) parts.push(...encoded);
    else skipped.push(key);
  }
  return { param: parts.join(';'), skipped };
}
