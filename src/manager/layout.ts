/**
 * Manager layout on collection pages: no addon panel. Storybook's own toolbar zoom stays available and
 * scales the collection page like any story (the page lays out and places comment pins at any zoom),
 * except in the canvas view, which has its own zoom (`hideStorybookZoomOnCanvasView`).
 *
 * Hides the addon panel on collection pages. Uses Storybook's documented `layoutCustomisations.showPanel`
 * manager option (https://storybook.js.org/docs/configure/user-interface/features-and-behavior),
 * which Storybook asks on every render with the manager state, and keeps any `showPanel` already set.
 *
 * A project that sets `layoutCustomisations` in its own `.storybook/manager` (loaded after addons)
 * replaces this; the collection stub's parameters still disable Controls and Actions there.
 */
import type { API_LayoutCustomisations } from 'storybook/internal/types';

import { collectionStoryId, isCollectionEntry, isCollectionStoryId } from '../collection-entry';

type ShowPanel = NonNullable<API_LayoutCustomisations['showPanel']>;
type LayoutState = Parameters<ShowPanel>[0];

/** Whether the manager is showing a collection page. */
export function isShowingCollection(state: Pick<LayoutState, 'storyId' | 'index'>): boolean {
  const { storyId, index } = state;
  if (!storyId) return false;
  const entry = index?.[storyId];
  return entry ? isCollectionEntry(entry as { tags?: string[] }) : isCollectionStoryId(storyId);
}

/** `showPanel` that hides the panel on collection pages and otherwise defers to `previous`. */
export function hidePanelOnCollections(previous?: ShowPanel): ShowPanel {
  return (state, defaultValue) => (isShowingCollection(state) ? false : previous?.(state, defaultValue));
}

interface ConfigApi {
  getConfig: () => { layoutCustomisations?: API_LayoutCustomisations };
  setConfig: (config: { layoutCustomisations: API_LayoutCustomisations }) => void;
}

/** Installs `hidePanelOnCollections` into the manager config, keeping other layout customisations. */
export function installCollectionLayout(addons: ConfigApi): void {
  const current = addons.getConfig().layoutCustomisations ?? {};
  addons.setConfig({ layoutCustomisations: { ...current, showPanel: hidePanelOnCollections(current.showPanel) } });
}

/** The id of Storybook's toolbar zoom tool, and the key of its "Zoom to 100%" shortcut. */
export const ZOOM_TOOL_ID = 'zoom';
export const ZOOM_RESET_SHORTCUT = 'zoom-zoomReset';

interface ZoomApi {
  getAddonsShortcuts: () => Record<string, { action?: () => unknown } | undefined>;
}

/**
 * Sets Storybook's toolbar zoom back to 100%. The level has no API of its own; the zoom tool registers
 * its reset as an addon shortcut, which is called here. Does nothing if that shortcut is not there.
 */
export function resetStorybookZoom(api: ZoomApi): boolean {
  let action: (() => unknown) | undefined;
  try {
    action = api.getAddonsShortcuts()[ZOOM_RESET_SHORTCUT]?.action;
  } catch {
    return false;
  }
  if (typeof action !== 'function') return false;
  action();
  return true;
}

interface ToolbarItemConfig {
  hidden?: boolean;
}
type ToolbarConfig = Record<string, ToolbarItemConfig>;

interface ToolbarConfigApi {
  getConfig: () => { toolbar?: ToolbarConfig };
  setConfig: (config: { toolbar: ToolbarConfig }) => void;
}

interface CanvasZoomApi extends ZoomApi {
  on: (event: string, listener: (payload?: unknown) => void) => unknown;
  getUrlState: () => { storyId?: string };
}

/**
 * One zoom on the canvas view. Storybook's toolbar zoom scales the whole preview (the collection's
 * toolbar and thread sidebar too), while the canvas view pans and zooms its stories itself. So while a
 * collection page shows the canvas view (the page says so with `CANVAS_VIEW`), Storybook's zoom
 * buttons are hidden with the documented `toolbar.<id>.hidden` manager option
 * (https://storybook.js.org/docs/configure/user-interface/features-and-behavior) and its level is set
 * back to 100%; in the grid, rows and columns views, and on stories, it is shown and works as usual.
 * `canvasEvent` is the page's event; `storyEvents` are the manager events after which another page may
 * be open. Returns a function to apply a message by hand (tests).
 */
export function hideStorybookZoomOnCanvasView(
  api: CanvasZoomApi,
  addons: ToolbarConfigApi,
  canvasEvent: string,
  storyEvents: string[],
): (message: { collectionId: string; active: boolean }) => void {
  let hiding = false;
  let activeFor: string | null = null;
  let previous: ToolbarItemConfig | undefined;
  const apply = (hide: boolean) => {
    if (hide) resetStorybookZoom(api);
    if (hide === hiding) return;
    hiding = hide;
    const toolbar = addons.getConfig().toolbar ?? {};
    if (hide) {
      previous = toolbar[ZOOM_TOOL_ID];
      addons.setConfig({ toolbar: { ...toolbar, [ZOOM_TOOL_ID]: { ...previous, hidden: true } } });
    } else {
      addons.setConfig({ toolbar: { ...toolbar, [ZOOM_TOOL_ID]: { ...previous, hidden: previous?.hidden ?? false } } });
    }
  };
  const onCanvasView = (message: { collectionId: string; active: boolean }) => {
    if (message.active) activeFor = message.collectionId;
    else if (activeFor === message.collectionId) activeFor = null;
    else return;
    apply(activeFor !== null);
  };
  api.on(canvasEvent, (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const { collectionId, active } = payload as { collectionId?: unknown; active?: unknown };
    if (typeof collectionId !== 'string' || typeof active !== 'boolean') return;
    onCanvasView({ collectionId, active });
  });
  // Another page: the canvas is not showing any more, whatever the page said last.
  const onStory = (eventStoryId?: unknown) => {
    const storyId = typeof eventStoryId === 'string' ? eventStoryId : api.getUrlState().storyId;
    if (activeFor && storyId !== collectionStoryId(activeFor)) {
      activeFor = null;
      apply(false);
    }
  };
  for (const event of storyEvents) api.on(event, onStory);
  return onCanvasView;
}
