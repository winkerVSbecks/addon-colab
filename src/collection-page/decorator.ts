import React from 'react';

import { addons } from 'storybook/preview-api';
import type { DecoratorFunction, Renderer } from 'storybook/internal/types';

import { COLLECTION_PARAMETER, COLLECTION_PUBLISHED_PARAMETER } from '../collection-entry';
import type { CollectionFile } from '../collection-file';
import { collectionThemeParameters } from '../ui-theme';
import { CollectionRoute } from './CollectionRoute';
import { viewportConfigFromContext } from './collection/viewport-config';
import { KeptCollectionPage } from './keep-alive';

/**
 * Renders the collection page instead of the story for collection entries. Their CSF stub (see
 * `src/server/collection-index.ts`) cannot import anything, so the page comes from here. In a static
 * build the stub carries the collection (`colabPublishedCollection`), and the page shows it read-only.
 *
 * The page is kept alive while another story is shown (`keep-alive.tsx`), so coming back to it does not
 * reload the collection or boot its story frames again.
 */
export const withCollectionRoute: DecoratorFunction<Renderer> = (Story, context) => {
  const fileId = context.parameters[COLLECTION_PARAMETER];
  if (typeof fileId !== 'string') return Story();
  const published = context.parameters[COLLECTION_PUBLISHED_PARAMETER] as CollectionFile | undefined;
  const page = React.createElement(CollectionRoute, {
    fileId,
    published,
    channel: addons.getChannel(),
    viewports: viewportConfigFromContext(context),
    globals: { values: context.globals, initial: context.initialGlobals, types: context.globalTypes },
    ...collectionThemeParameters(context.parameters),
  });
  return React.createElement(KeptCollectionPage, { key: fileId, pageKey: fileId, page }) as unknown as ReturnType<
    typeof Story
  >;
};
