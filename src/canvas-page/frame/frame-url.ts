/**
 * URLs and messages for a story frame: the nested preview it loads, the manager page its title opens,
 * and the size messages Storybook's preview posts to its parent in embed mode.
 */

/** Storybook's `iframe.resize` message context (`src/shared/constants/iframe-resize.ts`). */
export const IFRAME_RESIZE_CONTEXT = 'iframe.resize';
export const IFRAME_RESIZE_REQUEST_CONTEXT = 'iframe.resize.request';

/**
 * The preview URL for one story, relative to `base` (the page the frame is on; defaults to the
 * current document). `embed=true` makes the preview post its content size to the parent;
 * `freeze=finished` finishes and pauses animations and blocks interaction once the story has
 * rendered. A live frame drops `freeze` so it is interactive and hot-reloads.
 */
export function storyFrameUrl(storyId: string, { live = false, base }: { live?: boolean; base?: string } = {}) {
  const params = new URLSearchParams({ id: storyId, viewMode: 'story', embed: 'true' });
  if (!live) params.set('freeze', 'finished');
  const path = `iframe.html?${params.toString()}`;
  return base ? new URL(path, base).href : path;
}

/**
 * The manager's page for a story. The preview (`…/iframe.html`) and the manager (`…/`) are served
 * from the same folder, so `./?path=…` resolved against the preview's URL is the manager.
 */
export function storyManagerUrl(storyId: string, base?: string) {
  const path = `./?path=/story/${encodeURIComponent(storyId)}`;
  return base ? new URL(path, base).href : path;
}

export interface FrameSize {
  width: number;
  height: number;
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** The content size from an `iframe.resize` message, or null for any other message. */
export function parseResizeMessage(data: unknown): FrameSize | null {
  try {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (!parsed || typeof parsed !== 'object') return null;
    const { context, width, height } = parsed as Record<string, unknown>;
    if (context !== IFRAME_RESIZE_CONTEXT || !positive(width) || !positive(height)) return null;
    return { width, height };
  } catch {
    return null;
  }
}

/** Asks the preview to measure and post its size again. */
export const RESIZE_REQUEST = JSON.stringify({ context: IFRAME_RESIZE_REQUEST_CONTEXT });
