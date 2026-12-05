import React from 'react';

import { STORY_CHANGED, STORY_INDEX_INVALIDATED, STORY_SPECIFIED } from 'storybook/internal/core-events';
import { addons, types } from 'storybook/manager-api';

import { type ChannelLike, onCollectionChanged } from './channel';
import { ADDON_ID } from './constants';
import { CollectionTool } from './manager/CollectionTool';
import { registerAddStories } from './manager/add-stories';
import { trackBrokenCollections } from './manager/broken-status';
import { installCollectionLayout, resetStorybookZoomOnCollections } from './manager/layout';
import { leaveCollection, leaveRemovedCollection } from './manager/navigation';
import { installManagerTheme } from './manager/theme';

const COLLECTION_TOOL_ID = `${ADDON_ID}/collections`;

/**
 * Collections live on the dev server (`storybook dev`). A static build (`storybook build`) has no collection
 * server and no collection entries, so the addon adds nothing to its manager.
 */
const hasCollectionServer = (globalThis as { CONFIG_TYPE?: string }).CONFIG_TYPE !== 'PRODUCTION';

// No addon panel and no Storybook toolbar on collection pages: the collection page has its own toolbar.
if (hasCollectionServer) installCollectionLayout(addons);

addons.register(ADDON_ID, (api) => {
  if (!hasCollectionServer) return;

  // Collections toolbar menu: new, rename, delete, and the list of collections.
  addons.add(COLLECTION_TOOL_ID, {
    type: types.TOOL,
    title: 'Collections',
    match: ({ viewMode }) => viewMode === 'story' || viewMode === 'docs',
    render: () => <CollectionTool />,
  });

  // A collection deleted elsewhere (another tab, an MCP agent, a hand edit) while it is open: leave its
  // page. The store's event usually comes first; the index check catches deletes it does not see.
  const channel = addons.getChannel();
  // Collection pages follow the manager's theme, not the system colour scheme.
  installManagerTheme(channel as ChannelLike);
  // A warning icon on broken collection files in the sidebar.
  trackBrokenCollections(channel as ChannelLike);
  onCollectionChanged(channel as ChannelLike, (event) => {
    if (event.type === 'deleted') void leaveCollection(api, event.id);
  });
  channel.on(STORY_INDEX_INVALIDATED, () => void leaveRemovedCollection(api));

  // Storybook's zoom is at 100% on collection pages, where its toolbar is hidden.
  resetStorybookZoomOnCollections(api, [STORY_CHANGED, STORY_SPECIFIED]);

  // Adding stories: drag them from the sidebar onto a collection page, or "Add to collection" in the toolbar.
  registerAddStories(api);
});
