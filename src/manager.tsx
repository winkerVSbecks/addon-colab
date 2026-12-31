import React from 'react';

import {
  CURRENT_STORY_WAS_SET,
  SET_CURRENT_STORY,
  STORY_CHANGED,
  STORY_INDEX_INVALIDATED,
  STORY_SPECIFIED,
} from 'storybook/internal/core-events';
import { addons, types, useStorybookApi, useStorybookState } from 'storybook/manager-api';

import { agentInbox } from './agent-inbox';
import { REQUEST_REF, RESOLVED_REF, REFS_CHANGED, recoverPendingRefs, resolveRef, type RefStory } from './composition';
import { type ChannelLike, onCollectionChanged } from './channel';
import { ADDON_ID, COLLECTION_RETARGET, COMMENTS_PANEL_ID } from './constants';
import { isCollectionStoryId } from './collection-entry';
import { storyDocument } from './collection-page/comments/story-dom';
import { BackToCollectionTool } from './manager/BackToCollectionTool';
import { CommentsPanelHost, CommentsTitleHost } from './manager/CommentsPanelHost';
import { CollectionDialogHost, CollectionTool } from './manager/CollectionTool';
import { CommentTool, StoryCommentingHost } from './manager/StoryCommentingHost';
import { registerAddStories } from './manager/add-stories';
import { trackBrokenCollections } from './manager/broken-status';
import { installManagerChrome, isStorybookChromeHidden, StorybookChromeShortcut } from './manager/chrome';
import { holdStorybookZoomOnCollections, installCollectionLayout } from './manager/layout';
import { installFrameSelection } from './manager/frame-selection';
import { leaveCollection, leaveRemovedCollection } from './manager/navigation';
import { installThreadCounts } from './manager/sidebar-count';
import { installCollectionIcons } from './manager/sidebar-icon';
import { createRenderedStory } from './manager/rendered-story';
import { createStoryCommenting } from './manager/story-commenting';
import { createStoryMarks } from './manager/story-marks';
import { createStoryThreads, followStory } from './manager/story-threads';
import { installManagerTheme } from './manager/theme';

const COLLECTION_TOOL_ID = `${ADDON_ID}/collections`;
const COMMENT_TOOL_ID = `${ADDON_ID}/comment`;
const COMMENTING_ID = `${ADDON_ID}/story-commenting`;
const COLLECTION_PREVIEW_ID = `${ADDON_ID}/collection-dialogs`;
const BACK_TO_COLLECTION_ID = `${ADDON_ID}/back-to-collection`;

const previewIframe = () => document.querySelector<HTMLIFrameElement>('#storybook-preview-iframe');

/** Installs the manager shortcut and lets the collection menu open its dialogs without native chrome. */
function WithCollectionManager({ children }: { children?: React.ReactNode }) {
  const { refs } = useStorybookState();
  const api = useStorybookApi();
  const attempts = React.useRef(new Map<string, number>());
  React.useEffect(() => {
    addons.getChannel().emit(REFS_CHANGED);
    return recoverPendingRefs(api, attempts.current);
  }, [api, refs]);
  return (
    <>
      {children}
      <StorybookChromeShortcut />
      {hasCollectionServer && <CollectionDialogHost />}
    </>
  );
}

/**
 * Collections live on the dev server (`storybook dev`). A static build (`storybook build`) has no collection
 * server: its collection entries (unless `publishCollections` is false) are read-only pages, so the manager
 * gets their layout, icons and theme, and none of the tools that change collections.
 */
const hasCollectionServer = (globalThis as { CONFIG_TYPE?: string }).CONFIG_TYPE !== 'PRODUCTION';

// No addon panel and no Storybook toolbar on collection pages: the collection page has its own toolbar.
installCollectionLayout(addons, isStorybookChromeHidden);
// Collection icons on the "Collections" row and each collection row in the sidebar.
installCollectionIcons();

addons.register(ADDON_ID, (api) => {
  const channel = addons.getChannel();
  channel.on(REQUEST_REF, (target: RefStory) => channel.emit(RESOLVED_REF, resolveRef(api, target)));
  installManagerChrome(channel);
  // The preview receives the selection asynchronously. If the user changes
  // their mind during a handoff, veto the abandoned reveal before the next
  // paint. Storybook still owns navigation, history and the actual mount.
  channel.on(SET_CURRENT_STORY, (selection?: { storyId?: string; viewMode?: string }) => {
    if (selection?.viewMode !== 'story' || !isCollectionStoryId(selection.storyId)) return;
    const frame = document.querySelector<HTMLIFrameElement>('#storybook-preview-iframe');
    const cover = frame?.contentDocument?.querySelector('[data-colab-handoff]');
    cover?.dispatchEvent(new CustomEvent(COLLECTION_RETARGET, { detail: selection.storyId }));
  });
  // Collection pages follow the manager's theme, not the system colour scheme.
  installManagerTheme(channel as ChannelLike);
  // Storybook's zoom stays at 100% on collection pages, where its toolbar is hidden. A collection opened
  // before the preview has started is only announced by CURRENT_STORY_WAS_SET.
  holdStorybookZoomOnCollections(api, [STORY_CHANGED, STORY_SPECIFIED, CURRENT_STORY_WAS_SET]);

  // The selected frame on a collection page is in the URL (`frame`); a story opened from a frame gets
  // "Back to <collection>" in the toolbar. Both only navigate, so read-only pages have them too.
  const selection = installFrameSelection(api, channel as ChannelLike);
  channel.on(STORY_CHANGED, () => selection.storyChanged());
  addons.add(BACK_TO_COLLECTION_ID, {
    type: types.TOOL,
    title: 'Back to collection',
    match: ({ viewMode }) => viewMode === 'story' || viewMode === 'docs',
    render: () => <BackToCollectionTool selection={selection} />,
  });

  // Keep the chrome shortcut available in static previews; only the collection dialogs need a server.
  addons.add(COLLECTION_PREVIEW_ID, {
    type: types.PREVIEW,
    render: WithCollectionManager,
  });

  // The story's threads, in a panel next to Controls. In a static build they are read from the published
  // collections (`src/published-collections.ts`) and cannot be changed.
  const inbox = agentInbox(channel as ChannelLike);
  const storyThreads = createStoryThreads(channel as ChannelLike);
  followStory(storyThreads, api, channel as ChannelLike);
  const renderedStory = createRenderedStory(channel as ChannelLike, () => storyDocument(previewIframe()));
  // And where they point on the story, while the panel is showing.
  const storyMarks = createStoryMarks({
    threads: storyThreads,
    channel: channel as ChannelLike,
    rendered: renderedStory,
    openPanel: () => api.setSelectedPanel(COMMENTS_PANEL_ID),
    // So the agent tools can say whether a thread's pin found its element, as on the canvas.
    reportMatches: hasCollectionServer,
  });
  // And starting one from the story. Comments are saved by the dev server.
  const commenting = hasCollectionServer
    ? createStoryCommenting({
        threads: storyThreads,
        openPanel: () => {
          void api.togglePanel(true);
          api.setSelectedPanel(COMMENTS_PANEL_ID);
        },
      })
    : null;
  addons.add(COMMENTS_PANEL_ID, {
    type: types.PANEL,
    title: () => <CommentsTitleHost threads={storyThreads} />,
    match: ({ viewMode }) => viewMode === 'story',
    render: ({ active }) => (
      <CommentsPanelHost
        active={!!active}
        threads={storyThreads}
        marks={storyMarks}
        commenting={commenting}
        inbox={inbox}
        onOpenCollection={selection.open}
      />
    ),
  });

  if (!commenting) return;

  addons.add(COMMENT_TOOL_ID, {
    type: types.TOOL,
    title: 'Comment',
    match: ({ viewMode }) => viewMode === 'story',
    render: () => <CommentTool commenting={commenting} />,
  });
  addons.add(COMMENTING_ID, {
    type: types.PREVIEW,
    render: ({ children }: { children?: React.ReactNode }) => (
      <>
        {children}
        <StoryCommentingHost
          commenting={commenting}
          inbox={inbox}
          threads={storyThreads}
          rendered={renderedStory}
          getIframe={previewIframe}
        />
      </>
    ),
  });

  // Collections toolbar menu: new, rename, delete, and the list of collections.
  addons.add(COLLECTION_TOOL_ID, {
    type: types.TOOL,
    title: 'Collections',
    match: ({ viewMode }) => viewMode === 'story' || viewMode === 'docs',
    render: () => <CollectionTool />,
  });

  // A collection deleted elsewhere (another tab, an MCP agent, a hand edit) while it is open: leave its
  // page. The store's event usually comes first; the index check catches deletes it does not see.
  // A warning icon on broken collection files in the sidebar.
  trackBrokenCollections(channel as ChannelLike);
  // The number of open threads on each collection row in the sidebar.
  installThreadCounts(addons, api, channel as ChannelLike);
  onCollectionChanged(channel as ChannelLike, (event) => {
    if (event.type === 'deleted') void leaveCollection(api, event.id);
  });
  channel.on(STORY_INDEX_INVALIDATED, () => void leaveRemovedCollection(api));

  // Adding stories: drag them from the sidebar onto a collection page, or "Add to collection" in the toolbar.
  registerAddStories(api);
});
