/**
 * Manager layout on collection pages: no addon panel and no Storybook toolbar; the collection page has
 * its own toolbar. Uses Storybook's documented `layoutCustomisations.showPanel` and `showToolbar`
 * manager options (https://storybook.js.org/docs/configure/user-interface/features-and-behavior),
 * which Storybook asks on every render with the manager state, and keeps any rule already set.
 * Storybook's zoom still scales the preview with its toolbar hidden, so it is set back to 100% whenever
 * a collection page opens (`resetStorybookZoomOnCollections`).
 *
 * A project that sets `layoutCustomisations` in its own `.storybook/manager` (loaded after addons)
 * replaces this; the collection stub's parameters still disable Controls and Actions there.
 */
import type { API_LayoutCustomisations } from 'storybook/internal/types';

import { isCollectionEntry, isCollectionStoryId } from '../collection-entry';

/** `showPanel` and `showToolbar` share this signature. */
type ShowRule = NonNullable<API_LayoutCustomisations['showPanel']>;
type LayoutState = Parameters<ShowRule>[0];

/** Whether the manager is showing a collection page. */
export function isShowingCollection(state: Pick<LayoutState, 'storyId' | 'index'>): boolean {
  const { storyId, index } = state;
  if (!storyId) return false;
  const entry = index?.[storyId];
  return entry ? isCollectionEntry(entry as { tags?: string[] }) : isCollectionStoryId(storyId);
}

/** A `showPanel` or `showToolbar` rule: hidden on collection pages, otherwise defers to `previous`. */
export function hideOnCollections(previous?: ShowRule): ShowRule {
  return (state, defaultValue) => (isShowingCollection(state) ? false : previous?.(state, defaultValue));
}

interface ConfigApi {
  getConfig: () => { layoutCustomisations?: API_LayoutCustomisations };
  setConfig: (config: { layoutCustomisations: API_LayoutCustomisations }) => void;
}

/** Hides the panel and the toolbar on collection pages, keeping other layout customisations. */
export function installCollectionLayout(addons: ConfigApi): void {
  const current = addons.getConfig().layoutCustomisations ?? {};
  addons.setConfig({
    layoutCustomisations: {
      ...current,
      showPanel: hideOnCollections(current.showPanel),
      showToolbar: hideOnCollections(current.showToolbar),
    },
  });
}

/** The key of Storybook's "Zoom to 100%" shortcut, which its toolbar zoom tool registers. */
export const ZOOM_RESET_SHORTCUT = 'zoom-zoomReset';

interface ZoomApi {
  getAddonsShortcuts: () => Record<string, { action?: () => unknown } | undefined>;
}

/**
 * Sets Storybook's zoom back to 100%. The level has no API of its own; the zoom tool registers its
 * reset as an addon shortcut, which is called here. Does nothing if that shortcut is not there (the
 * zoom tool has not rendered yet, so the zoom is still 100%).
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

interface StoryEventsApi extends ZoomApi {
  on: (event: string, listener: (payload?: unknown) => void) => unknown;
  getUrlState: () => { storyId?: string };
}

/**
 * Sets Storybook's zoom back to 100% after each of `storyEvents` that leaves a collection page open. A
 * zoom set on a story would otherwise scale the collection page, with no toolbar there to undo it.
 */
export function resetStorybookZoomOnCollections(api: StoryEventsApi, storyEvents: string[]): void {
  const onStory = (payload?: unknown) => {
    const storyId = typeof payload === 'string' ? payload : api.getUrlState().storyId;
    if (isCollectionStoryId(storyId)) resetStorybookZoom(api);
  };
  for (const event of storyEvents) api.on(event, onStory);
}
