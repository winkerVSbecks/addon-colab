/**
 * URLs and measurements for a story frame: the nested preview it loads, the manager page its title
 * opens, and the height of the story rendered in it.
 */
import { encodeGlobals } from '../../modes';

/**
 * The preview URL for one story, relative to `base` (the page the frame is on; defaults to the
 * current document). A frozen frame uses `embed=true`, the mode Storybook's review page uses for its
 * thumbnails (no "preparing" screens, play functions do not run), and `freeze=finished`, which
 * finishes and pauses animations and blocks interaction once the story has rendered. A live frame
 * drops both: it is interactive, hot-reloads and runs the story's play function, as in Storybook.
 * `viewport` is the value of Storybook's `viewport` global to load the story with (a viewport key, or
 * `390-100pct` for a width); see `src/viewports.ts`. `globals` are any other globals to load it with,
 * such as a mode's (see `src/modes.ts`); values Storybook would refuse in a URL are left out
 * (`encodeGlobals` lists them).
 */
export function storyFrameUrl(
  storyId: string,
  {
    live = false,
    base,
    viewport,
    globals,
  }: { live?: boolean; base?: string; viewport?: string; globals?: Record<string, unknown> } = {},
) {
  const params = new URLSearchParams({ id: storyId, viewMode: 'story' });
  if (!live) {
    params.set('embed', 'true');
    params.set('freeze', 'finished');
  }
  // Storybook's `globals` parameter, as its own URLs write it (`globals=theme:dark;viewport.value:mobile1`).
  // The viewport global is set so the story's tooling agrees with the width the frame draws it at.
  const all: Record<string, unknown> = { ...globals };
  if (viewport) {
    delete all.viewport;
    all.viewport = { value: viewport };
  }
  const { param } = encodeGlobals(all);
  if (param) params.set('globals', param);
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

/** The parts of the preview document a story's height is measured from. */
interface MeasurableDocument {
  getElementById: (id: string) => Element | null;
  body: Element;
  defaultView: { getComputedStyle: (element: Element) => CSSStyleDeclaration } | null;
}

/**
 * The height the story needs: `#storybook-root` and anything inside it that sticks out below it
 * (margins included), plus the body's padding (Storybook's `padded` and `centered` layouts). Measuring
 * the root rather than the document keeps a `centered` story, whose body is at least as tall as the
 * iframe, from never shrinking. Null when there is no story root.
 */
export function measureStoryHeight(doc: MeasurableDocument): number | null {
  const root = doc.getElementById('storybook-root');
  const view = doc.defaultView;
  if (!root || !view) return null;
  const rootRect = root.getBoundingClientRect();
  let bottom = rootRect.bottom;
  for (const child of Array.from(root.children)) {
    const rect = child.getBoundingClientRect();
    const margin = parseFloat(view.getComputedStyle(child).marginBottom) || 0;
    bottom = Math.max(bottom, rect.bottom + margin);
  }
  const body = view.getComputedStyle(doc.body);
  const padding = (parseFloat(body.paddingTop) || 0) + (parseFloat(body.paddingBottom) || 0);
  const height = Math.ceil(bottom - rootRect.top + padding);
  return height > 0 ? height : null;
}
