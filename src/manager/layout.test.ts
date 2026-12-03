import { describe, expect, it, vi } from 'vitest';

import { collectionStoryId } from '../collection-entry';
import {
  ZOOM_RESET_SHORTCUT,
  ZOOM_TOOL_ID,
  hidePanelOnCollections,
  hideStorybookZoomOnCanvasView,
  installCollectionLayout,
  isShowingCollection,
  resetStorybookZoom,
} from './layout';

type State = Parameters<ReturnType<typeof hidePanelOnCollections>>[0];

const collectionId = collectionStoryId('board');
const state = (storyId: string | undefined, tags?: string[]) =>
  ({ storyId, index: storyId && tags ? { [storyId]: { id: storyId, tags } } : {} }) as unknown as State;

describe('addon panel on collection pages', () => {
  it('recognises collection pages by tag, or by id once the entry has left the index', () => {
    expect(isShowingCollection(state(collectionId, ['colab-collection']))).toBe(true);
    expect(isShowingCollection(state(collectionId))).toBe(true);
    expect(isShowingCollection(state('example-button--primary', ['dev']))).toBe(false);
    expect(isShowingCollection(state(undefined))).toBe(false);
  });

  it('hides the panel in collections and defers to Storybook (or a previous rule) elsewhere', () => {
    expect(hidePanelOnCollections()(state(collectionId, ['colab-collection']), true)).toBe(false);
    expect(hidePanelOnCollections()(state('example-button--primary', ['dev']), true)).toBeUndefined();
    const previous = vi.fn(() => false);
    expect(hidePanelOnCollections(previous)(state('example-button--primary', ['dev']), true)).toBe(false);
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it('keeps other layout customisations when installed', () => {
    const showSidebar = () => true;
    const config: { layoutCustomisations?: Record<string, unknown> } = { layoutCustomisations: { showSidebar } };
    installCollectionLayout({
      getConfig: () => config as never,
      setConfig: (next) => Object.assign(config, next),
    });
    expect(config.layoutCustomisations!.showSidebar).toBe(showSidebar);
    expect(typeof config.layoutCustomisations!.showPanel).toBe('function');
  });
});

describe("Storybook's own zoom and the canvas view", () => {
  it("is reset through the zoom tool's shortcut, and tolerates the shortcut being absent", () => {
    const action = vi.fn();
    expect(resetStorybookZoom({ getAddonsShortcuts: () => ({ [ZOOM_RESET_SHORTCUT]: { action } }) })).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
    expect(resetStorybookZoom({ getAddonsShortcuts: () => ({}) })).toBe(false);
  });

  function setup(toolbar?: Record<string, { hidden?: boolean; title?: string }>) {
    const action = vi.fn();
    const listeners = new Map<string, (payload?: unknown) => void>();
    const config: { toolbar?: Record<string, { hidden?: boolean }> } = { toolbar };
    const setConfig = vi.fn((next: typeof config) => void Object.assign(config, next));
    let current = 'example-button--primary';
    hideStorybookZoomOnCanvasView(
      {
        getAddonsShortcuts: () => ({ [ZOOM_RESET_SHORTCUT]: { action } }),
        on: (event, listener) => listeners.set(event, listener),
        getUrlState: () => ({ storyId: current }),
      },
      { getConfig: () => config, setConfig },
      'canvas-view',
      ['storyChanged'],
    );
    return {
      action,
      config,
      setConfig,
      page: (collectionId: string, active: boolean) => {
        current = collectionStoryId(collectionId);
        listeners.get('canvas-view')!({ collectionId, active });
      },
      go: (storyId: string) => {
        current = storyId;
        listeners.get('storyChanged')!(storyId);
      },
    };
  }

  it('is hidden and reset to 100% while a collection shows the canvas view, and back in other views', () => {
    const t = setup();
    t.page('board', false);
    expect(t.setConfig).not.toHaveBeenCalled();
    t.page('board', true);
    expect(t.config.toolbar![ZOOM_TOOL_ID]).toEqual({ hidden: true });
    expect(t.action).toHaveBeenCalledTimes(1);
    t.page('board', false);
    expect(t.config.toolbar![ZOOM_TOOL_ID]).toEqual({ hidden: false });
  });

  it('comes back when another page opens, and ignores a stale message from a page that has gone', () => {
    const t = setup();
    t.page('board', true);
    t.go('example-button--primary');
    expect(t.config.toolbar![ZOOM_TOOL_ID]).toEqual({ hidden: false });
    t.page('other', true);
    t.page('board', false);
    expect(t.config.toolbar![ZOOM_TOOL_ID]).toEqual({ hidden: true });
  });

  it("keeps the project's own toolbar options", () => {
    const t = setup({ zoom: { hidden: true, title: 'Zoom' }, remount: { hidden: true } });
    t.page('board', true);
    t.page('board', false);
    expect(t.config.toolbar).toEqual({ zoom: { hidden: true, title: 'Zoom' }, remount: { hidden: true } });
  });
});
