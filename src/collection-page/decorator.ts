import React from 'react';

import { addons } from 'storybook/preview-api';
import { UPDATE_GLOBALS } from 'storybook/internal/core-events';
import type { DecoratorFunction, Renderer } from 'storybook/internal/types';

import { COLLECTION_PARAMETER } from '../collection-entry';
import { MODES_GLOBAL, isModesViewOf } from '../modes-view';
import { storyModes } from '../modes';
import { collectionThemeParameters } from '../ui-theme';
import { CollectionRoute } from './CollectionRoute';
import { viewportConfigFromContext } from './collection/viewport-config';
import { ModesViewLayer } from './modes-view/ModesViewLayer';

/**
 * Collections live on the dev server; a static build has none, so a modes view there cannot be saved.
 */
const hasCollectionServer = (globalThis as { CONFIG_TYPE?: string }).CONFIG_TYPE !== 'PRODUCTION';

/**
 * Renders the collection page instead of the story for collection entries. Their CSF stub (see
 * `src/server/collection-index.ts`) cannot import anything, so the page comes from here.
 *
 * Also shows a story's "View modes" page (`src/modes-view.ts`) while the `colabModes` global names this
 * story and it has modes. Only on the story's own page, never in docs. The page goes over the story, in
 * its own element outside the story's root (`ModesViewLayer`), and the story still renders: its play
 * function then runs on the story, never on the page, also when a link or a reload starts with the view on.
 */
export const withCollectionRoute: DecoratorFunction<Renderer> = (Story, context) => {
  const fileId = context.parameters[COLLECTION_PARAMETER];
  if (typeof fileId === 'string') {
    return React.createElement(CollectionRoute, {
      key: fileId,
      fileId,
      channel: addons.getChannel(),
      viewports: viewportConfigFromContext(context),
      ...collectionThemeParameters(context.parameters),
    }) as unknown as ReturnType<typeof Story>;
  }
  const showModes =
    context.viewMode === 'story' &&
    isModesViewOf(context.globals, context.id) &&
    storyModes(context.parameters).length > 0;
  const channel = addons.getChannel();
  // Always the same shape, so turning the view on or off never remounts the story.
  return React.createElement(
    React.Fragment,
    null,
    Story(),
    showModes
      ? React.createElement(ModesViewLayer, {
          key: context.id,
          story: { id: context.id, title: context.title, name: context.name },
          channel,
          canSave: hasCollectionServer,
          // What the preview's own `useGlobals` does; the manager updates its URL and toolbar from it.
          onClose: () => channel.emit(UPDATE_GLOBALS, { globals: { [MODES_GLOBAL]: '' } }),
          viewports: viewportConfigFromContext(context),
          ...collectionThemeParameters(context.parameters),
        })
      : null,
  ) as unknown as ReturnType<typeof Story>;
};
