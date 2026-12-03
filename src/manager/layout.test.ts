import { describe, expect, it, vi } from 'vitest';

import { collectionStoryId } from '../collection-entry';
import { hidePanelOnCollections, installCollectionLayout, isShowingCollection } from './layout';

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
