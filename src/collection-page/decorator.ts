import React from 'react';

import { addons } from 'storybook/preview-api';
import type { DecoratorFunction, Renderer } from 'storybook/internal/types';

import { COLLECTION_PARAMETER } from '../collection-entry';
import { collectionThemeParameters } from '../ui-theme';
import { CollectionRoute } from './CollectionRoute';
import { viewportConfigFromContext } from './collection/viewport-config';

/**
 * Renders the collection page instead of the story for collection entries. Their CSF stub (see
 * `src/server/collection-index.ts`) cannot import anything, so the page comes from here.
 */
export const withCollectionRoute: DecoratorFunction<Renderer> = (Story, context) => {
  const fileId = context.parameters[COLLECTION_PARAMETER];
  if (typeof fileId !== 'string') return Story();
  return React.createElement(CollectionRoute, {
    key: fileId,
    fileId,
    channel: addons.getChannel(),
    viewports: viewportConfigFromContext(context),
    ...collectionThemeParameters(context.parameters),
  }) as unknown as ReturnType<typeof Story>;
};
