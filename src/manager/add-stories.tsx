/**
 * Manager side of adding stories to a collection: stories in the sidebar become drag sources (dropped
 * on a collection page), and the toolbar gets "Add to collection" while a story is open. Called from `src/manager.tsx`.
 */
import React from 'react';

import { type API, addons, types } from 'storybook/manager-api';

import { ADDON_ID, STORY_DRAG_EVENT } from '../constants';
import { AddToCollectionTool } from './AddToCollectionTool';
import { installSidebarDrag } from './sidebar-drag';

const ADD_TO_COLLECTION_TOOL_ID = `${ADDON_ID}/add-to-collection`;

export function registerAddStories(api: API) {
  addons.add(ADD_TO_COLLECTION_TOOL_ID, {
    type: types.TOOL,
    title: 'Add to collection',
    match: ({ viewMode }) => viewMode === 'story',
    render: () => <AddToCollectionTool />,
  });

  if (typeof document !== 'undefined') {
    installSidebarDrag({
      selectStory: (storyId, ref) => api.selectStory(storyId, undefined, { ref }),
      getData: (storyId, ref) => api.getData(storyId, ref) as { type?: string; tags?: string[] } | undefined,
      onDragChange: (dragging) => addons.getChannel().emit(STORY_DRAG_EVENT, dragging),
    });
  }
}
