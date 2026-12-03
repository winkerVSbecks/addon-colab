import React from 'react';

import { STORY_INDEX_INVALIDATED } from 'storybook/internal/core-events';
import { addons, types } from 'storybook/manager-api';

import { type ChannelLike, onCanvasChanged } from './channel';
import { ADDON_ID } from './constants';
import { CanvasTool } from './manager/CanvasTool';
import { registerAddStories } from './manager/add-stories';
import { trackBrokenCanvases } from './manager/broken-status';
import { installCanvasLayout } from './manager/layout';
import { leaveCanvas, leaveRemovedCanvas } from './manager/navigation';
import { installManagerTheme } from './manager/theme';

const CANVAS_TOOL_ID = `${ADDON_ID}/collections`;

/**
 * Collections live on the dev server (`storybook dev`). A static build (`storybook build`) has no collection
 * server and no collection entries, so the addon adds nothing to its manager.
 */
const hasCanvasServer = (globalThis as { CONFIG_TYPE?: string }).CONFIG_TYPE !== 'PRODUCTION';

// No addon panel on collection pages: the collection page fills the preview.
if (hasCanvasServer) installCanvasLayout(addons);

addons.register(ADDON_ID, (api) => {
  if (!hasCanvasServer) return;

  // Collections toolbar menu: new, rename, delete, and the list of collections.
  addons.add(CANVAS_TOOL_ID, {
    type: types.TOOL,
    title: 'Collections',
    match: ({ viewMode }) => viewMode === 'story' || viewMode === 'docs',
    render: () => <CanvasTool />,
  });

  // A collection deleted elsewhere (another tab, an MCP agent, a hand edit) while it is open: leave its
  // page. The store's event usually comes first; the index check catches deletes it does not see.
  const channel = addons.getChannel();
  // Collection pages follow the manager's theme, not the system colour scheme.
  installManagerTheme(channel as ChannelLike);
  // A warning icon on broken collection files in the sidebar.
  trackBrokenCanvases(channel as ChannelLike);
  onCanvasChanged(channel as ChannelLike, (event) => {
    if (event.type === 'deleted') void leaveCanvas(api, event.id);
  });
  channel.on(STORY_INDEX_INVALIDATED, () => void leaveRemovedCanvas(api));

  // Adding stories: drag them from the sidebar onto a collection page, or "Add to collection" in the toolbar.
  registerAddStories(api);
});
