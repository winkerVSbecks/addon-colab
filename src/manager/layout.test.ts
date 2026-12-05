import { describe, expect, it, vi } from 'vitest';

import { collectionStoryId } from '../collection-entry';
import {
  ZOOM_RESET_SHORTCUT,
  ZOOM_STEP_SHORTCUTS,
  hideOnCollections,
  holdStorybookZoomOnCollections,
  installCollectionLayout,
  isShowingCollection,
  resetStorybookZoom,
} from './layout';

type State = Parameters<ReturnType<typeof hideOnCollections>>[0];

const collectionId = collectionStoryId('board');
const state = (storyId: string | undefined, tags?: string[]) =>
  ({ storyId, index: storyId && tags ? { [storyId]: { id: storyId, tags } } : {} }) as unknown as State;

describe('addon panel and Storybook toolbar on collection pages', () => {
  it('recognises collection pages by tag, or by id once the entry has left the index', () => {
    expect(isShowingCollection(state(collectionId, ['colab-collection']))).toBe(true);
    expect(isShowingCollection(state(collectionId))).toBe(true);
    expect(isShowingCollection(state('example-button--primary', ['dev']))).toBe(false);
    expect(isShowingCollection(state(undefined))).toBe(false);
  });

  it('hides in collections and defers to Storybook (or a previous rule) elsewhere', () => {
    expect(hideOnCollections()(state(collectionId, ['colab-collection']), true)).toBe(false);
    expect(hideOnCollections()(state('example-button--primary', ['dev']), true)).toBeUndefined();
    const previous = vi.fn(() => false);
    expect(hideOnCollections(previous)(state('example-button--primary', ['dev']), true)).toBe(false);
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it("installs for the panel and the toolbar, keeping the project's own rules on other pages", () => {
    const showSidebar = () => true;
    const showPanel = vi.fn(() => false);
    const showToolbar = vi.fn(() => false);
    type Rule = (state: State, defaultValue: boolean) => boolean | undefined;
    const config: { layoutCustomisations?: Record<string, unknown> } = {
      layoutCustomisations: { showSidebar, showPanel, showToolbar },
    };
    installCollectionLayout({
      getConfig: () => config as never,
      setConfig: (next) => Object.assign(config, next),
    });
    const installed = config.layoutCustomisations as { showSidebar: unknown; showPanel: Rule; showToolbar: Rule };
    expect(installed.showSidebar).toBe(showSidebar);
    for (const rule of [installed.showPanel, installed.showToolbar]) {
      expect(rule(state(collectionId, ['colab-collection']), true)).toBe(false);
      expect(rule(state('example-button--primary', ['dev']), true)).toBe(false);
    }
    expect(showPanel).toHaveBeenCalledTimes(1);
    expect(showToolbar).toHaveBeenCalledTimes(1);
  });

  it('installs with no project rules: hidden in collections, Storybook decides elsewhere', () => {
    const config: { layoutCustomisations?: Record<string, unknown> } = {};
    installCollectionLayout({
      getConfig: () => config as never,
      setConfig: (next) => Object.assign(config, next),
    });
    const { showToolbar } = config.layoutCustomisations as { showToolbar: (s: State, d: boolean) => unknown };
    expect(showToolbar(state(collectionId, ['colab-collection']), true)).toBe(false);
    expect(showToolbar(state('example-button--primary', ['dev']), true)).toBeUndefined();
  });
});

describe("Storybook's zoom on collection pages", () => {
  it("is reset through the zoom tool's shortcut, and tolerates the shortcut being absent", () => {
    const action = vi.fn();
    expect(resetStorybookZoom({ getAddonsShortcuts: () => ({ [ZOOM_RESET_SHORTCUT]: { action } }) })).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
    expect(resetStorybookZoom({ getAddonsShortcuts: () => ({}) })).toBe(false);
  });

  it('is set back to 100% and held there whenever a collection page opens, and left alone on stories', () => {
    const reset = vi.fn();
    const zoomIn = vi.fn();
    const shortcut = (actionName: string, action: () => void) => ({
      label: actionName,
      defaultShortcut: [],
      actionName,
      action,
    });
    const shortcuts: Record<string, ReturnType<typeof shortcut> | undefined> = {
      [ZOOM_RESET_SHORTCUT]: shortcut('zoomReset', reset),
      'zoom-zoomIn': shortcut('zoomIn', zoomIn),
      'zoom-zoomOut': shortcut('zoomOut', zoomIn),
    };
    const listeners = new Map<string, (payload?: unknown) => void>();
    let urlStoryId = 'example-button--primary';
    holdStorybookZoomOnCollections(
      {
        getAddonsShortcuts: () => shortcuts,
        setAddonShortcut: (addon, next) => {
          shortcuts[`${addon}-${next.actionName}`] = { ...next, defaultShortcut: [] };
        },
        on: (event, listener) => listeners.set(event, listener),
        getUrlState: () => ({ storyId: urlStoryId }),
      },
      ['storyChanged', 'storySpecified'],
    );

    listeners.get('storyChanged')!('example-button--primary');
    expect(reset).not.toHaveBeenCalled();
    expect(shortcuts['zoom-zoomIn']!.action).toBe(zoomIn);

    listeners.get('storyChanged')!(collectionId);
    expect(reset).toHaveBeenCalledTimes(1);
    // Alt+= and Alt+- do nothing on the collection page; the zoom tool registers its own again on a story.
    for (const key of ZOOM_STEP_SHORTCUTS) {
      shortcuts[`zoom-${key}`]?.action?.();
    }
    expect(zoomIn).not.toHaveBeenCalled();
    expect(shortcuts['zoom-zoomPlus']).toBeUndefined();

    urlStoryId = collectionId;
    listeners.get('storySpecified')!({ storyId: collectionId, viewMode: 'story' });
    expect(reset).toHaveBeenCalledTimes(2);
  });
});
