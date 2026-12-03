/**
 * Viewports for the stories on a canvas: which ones there are, which one a story renders at, and how
 * the story's own preview is told about it. Pure, so the page, the store and the MCP tools share it.
 *
 * - The list is the project's Storybook viewport list (`parameters.viewport.options`), the one the
 *   viewport toolbar shows, or Storybook's defaults (`MINIMAL_VIEWPORTS`) when none is configured.
 *   Only viewports with a pixel width are offered; a canvas also takes a custom width in pixels.
 * - A story's own viewport is Storybook's `viewport` global as the story sees it: set on the story or
 *   its component (`globals`), else for the whole project (`initialGlobals`).
 * - Order of precedence for one story: the item's own choice (per-story override), then the story's
 *   own viewport, then the canvas-wide choice, then the view's default.
 * - The frame tells the nested preview with the `globals` URL parameter
 *   (`globals=viewport.value:mobile1`), as Storybook's own URLs do, so the story's tooling (anything
 *   reading `globals.viewport`) agrees with the width it is drawn at.
 */
import type { ViewportChoice } from './canvas-file';

/**
 * Storybook's default viewport list (`MINIMAL_VIEWPORTS` from `storybook/viewport`; the same in
 * 11.0.0-rc.0 and 11.0.1), used when the project configures none. Copied rather than imported:
 * importing `storybook/viewport` in the preview makes Vite find a new dependency on the first page
 * load after its dependency cache was built, and reload every open page (still so in 11.0.1).
 * `viewports.test.ts` checks the copy still matches Storybook's.
 */
export const MINIMAL_VIEWPORTS = {
  mobile1: { name: 'Small mobile', styles: { height: '568px', width: '320px' }, type: 'mobile' },
  mobile2: { name: 'Large mobile', styles: { height: '896px', width: '414px' }, type: 'mobile' },
  tablet: { name: 'Tablet', styles: { height: '1112px', width: '834px' }, type: 'tablet' },
  desktop: { name: 'Desktop', styles: { height: '1024px', width: '1280px' }, type: 'desktop' },
} as const;

/** One entry of the viewport list, in CSS px. */
export interface ViewportOption {
  /** The key in `parameters.viewport.options`, e.g. `mobile1`; what the canvas file stores. */
  key: string;
  /** Display name, e.g. "Small mobile". */
  name: string;
  width: number;
  /** Absent when the viewport's height is not in pixels. */
  height?: number;
  /** Storybook's viewport type: mobile, tablet, desktop, watch or other. */
  type?: string;
}

/** Storybook's viewport configuration shape (`parameters.viewport.options`). */
export type StorybookViewportMap = Record<
  string,
  { name?: unknown; styles?: { width?: unknown; height?: unknown } | unknown; type?: unknown } | undefined
>;

/** A pixel length from a Storybook viewport style ('320px', or a bare number); undefined for %, vw… */
export function pixels(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined;
  if (typeof value !== 'string') return undefined;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(px)?$/);
  if (!match) return undefined;
  const number = Math.round(Number(match[1]));
  return number > 0 ? number : undefined;
}

/** The list for a Storybook viewport map, in its order; entries without a pixel width are left out. */
export function viewportOptions(map: StorybookViewportMap | undefined | null): ViewportOption[] {
  const source = map && typeof map === 'object' && Object.keys(map).length ? map : MINIMAL_VIEWPORTS;
  const options: ViewportOption[] = [];
  for (const [key, entry] of Object.entries(source as StorybookViewportMap)) {
    if (!entry || typeof entry !== 'object') continue;
    const styles = (entry.styles ?? {}) as { width?: unknown; height?: unknown };
    const width = pixels(styles.width);
    if (width === undefined) continue;
    const height = pixels(styles.height);
    options.push({
      key,
      name: typeof entry.name === 'string' && entry.name ? entry.name : key,
      width,
      ...(height !== undefined ? { height } : {}),
      ...(typeof entry.type === 'string' ? { type: entry.type } : {}),
    });
  }
  return options;
}

/** Storybook's default list, used where the project's list is not known. */
export const DEFAULT_VIEWPORT_OPTIONS: readonly ViewportOption[] = viewportOptions(undefined);

/** Storybook's `{width}-{height}` global value, e.g. `390-844` or `390px-100pct`. */
const SIZE_VALUE = /^([0-9]{1,4})([a-z]{0,4})-([0-9]{1,4})([a-z]{0,4})$/;

/** A story's own viewport, as resolved from Storybook's `viewport` global. */
export interface OwnViewport {
  /** The option's key when the global names one. */
  key?: string;
  /** "Small mobile", or "390px" for a size. */
  label: string;
  width: number;
  height?: number;
}

/**
 * The viewport a story renders at on its own Storybook page, from its `viewport` global (a string or
 * `{ value, isRotated }`) and the options it sees. Undefined when it has none, it is responsive, or
 * its width is not in pixels. Follows Storybook's `resolveViewport`: an unknown name falls back to
 * the first option, and rotation swaps width and height.
 */
export function ownViewport(
  global: unknown,
  options: StorybookViewportMap | undefined | null,
  { disabled = false }: { disabled?: boolean } = {},
): OwnViewport | undefined {
  if (disabled) return undefined;
  const { value, isRotated } =
    typeof global === 'string'
      ? { value: global, isRotated: false }
      : global && typeof global === 'object'
        ? (global as { value?: unknown; isRotated?: unknown })
        : { value: undefined, isRotated: false };
  if (typeof value !== 'string' || !value) return undefined;
  const rotated = isRotated === true;

  const size = value.match(SIZE_VALUE);
  if (size) {
    const [, x, ux, y, uy] = size;
    if (ux && ux !== 'px') return undefined;
    const width = Math.max(Number(x), 40);
    const height = uy && uy !== 'px' ? undefined : Math.max(Number(y), 40);
    if (rotated && height === undefined) return undefined;
    const [w, h] = rotated ? [height!, width] : [width, height];
    return { label: `${w}px`, width: w, ...(h !== undefined ? { height: h } : {}) };
  }

  const list = viewportOptions(options);
  if (!list.length) return undefined;
  const option = list.find((entry) => entry.key === value) ?? list[0]!;
  if (rotated && option.height === undefined) return undefined;
  return {
    key: option.key,
    label: option.name,
    width: rotated ? option.height! : option.width,
    ...(option.height !== undefined ? { height: rotated ? option.width : option.height } : {}),
  };
}

/** Where a story's viewport came from. `view`: none applies; the view's default size is used. */
export type ViewportSource = 'item' | 'story' | 'canvas' | 'view';

export interface ResolvedViewport {
  source: ViewportSource;
  /** The option's key, for a named viewport. */
  key?: string;
  /** What the frame header shows: the viewport's name or the width, e.g. "Small mobile", "390px". */
  label?: string;
  /** Undefined for `view`: the view decides. */
  width?: number;
  /** Set when the viewport has a pixel height. */
  height?: number;
  /**
   * The value of Storybook's `viewport` global to load the story with, or undefined when the frame
   * needs none (the view default, or the story's own viewport, which its preview already applies).
   */
  global?: string;
}

/**
 * A stored choice as a viewport, or undefined when it names a viewport that is not in the list (the
 * project's list changed): the next level of precedence then applies.
 */
export function choiceViewport(
  choice: ViewportChoice | undefined,
  options: readonly ViewportOption[],
): Omit<ResolvedViewport, 'source'> | undefined {
  if (!choice) return undefined;
  if ('width' in choice) {
    return { label: `${choice.width}px`, width: choice.width, global: `${choice.width}-100pct` };
  }
  const option = options.find((entry) => entry.key === choice.name);
  if (!option) return undefined;
  return {
    key: option.key,
    label: option.name,
    width: option.width,
    ...(option.height !== undefined ? { height: option.height } : {}),
    global: option.key,
  };
}

/**
 * The viewport one story renders at. Order of precedence: the item's choice, the story's own
 * viewport, the canvas-wide choice, then the view's default (`source: 'view'`, no width).
 */
export function resolveStoryViewport({
  item,
  story,
  canvas,
  options,
}: {
  item?: ViewportChoice;
  story?: OwnViewport;
  canvas?: ViewportChoice;
  options: readonly ViewportOption[];
}): ResolvedViewport {
  const fromItem = choiceViewport(item, options);
  if (fromItem) return { source: 'item', ...fromItem };
  if (story) {
    return {
      source: 'story',
      ...(story.key ? { key: story.key } : {}),
      label: story.label,
      width: story.width,
      ...(story.height !== undefined ? { height: story.height } : {}),
    };
  }
  const fromCanvas = choiceViewport(canvas, options);
  if (fromCanvas) return { source: 'canvas', ...fromCanvas };
  return { source: 'view' };
}

/** The `globals` URL parameter value that sets the viewport global, e.g. `viewport.value:mobile1`. */
export function viewportGlobalsParam(global: string): string {
  return `viewport.value:${global}`;
}

/** How a choice reads in a menu or message: "Small mobile · 320 × 568", "390px wide". */
export function describeChoice(choice: ViewportChoice, options: readonly ViewportOption[]): string {
  if ('width' in choice) return `${choice.width}px wide`;
  const option = options.find((entry) => entry.key === choice.name);
  return option ? `${option.name} (${option.key})` : choice.name;
}

/** "320 × 568" or "320 wide". */
export function viewportSize({ width, height }: { width: number; height?: number }): string {
  return height !== undefined ? `${width} × ${height}` : `${width} wide`;
}

/**
 * Reads a viewport choice as tools give it: a viewport key (a string), or a custom width (a number,
 * or a string such as "390" or "390px"). Throws a message naming the valid keys for an unknown name
 * or a width out of range.
 */
export function parseViewportInput(
  input: string | number,
  options: readonly ViewportOption[],
  { min, max }: { min: number; max: number },
): ViewportChoice {
  const width = typeof input === 'number' ? input : /^\d+(px)?$/.test(input.trim()) ? parseInt(input, 10) : undefined;
  if (width !== undefined) {
    if (!Number.isInteger(width) || width < min || width > max) {
      throw new Error(`a custom width must be a whole number of pixels from ${min} to ${max}; got ${input}`);
    }
    return { width };
  }
  const name = String(input).trim();
  if (options.some((option) => option.key === name)) return { name };
  const byName = options.find((option) => option.name.toLowerCase() === name.toLowerCase());
  if (byName) return { name: byName.key };
  throw new Error(
    `unknown viewport "${name}"; valid viewports: ${options
      .map((option) => `"${option.key}" (${option.name}, ${viewportSize(option)})`)
      .join(', ')}, or a width in pixels`,
  );
}
