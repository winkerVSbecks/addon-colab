/**
 * The Comments panel and its tab, on the manager's state. Apart from `CommentsPanel.tsx` so that its
 * stories do not load Storybook's manager API.
 */
import React, { useSyncExternalStore } from 'react';

import { AddonPanel } from 'storybook/internal/components';
import { useStorybookState } from 'storybook/manager-api';

import { CommentsPanel, type CommentsPanelProps, CommentsTitle } from './CommentsPanel';
import { type StoryThreads, type StoryThreadsState, threadsOf, viewedStory } from './story-threads';

/**
 * The threads of the story selected in the manager. The store follows the selection a moment after the
 * manager has rendered it, so until then this is that story's loading state, not the previous one's threads.
 */
function useViewedThreads(threads: StoryThreads): StoryThreadsState {
  const { storyId, viewMode, refId } = useStorybookState();
  const state = useSyncExternalStore(threads.subscribe, threads.getState);
  return threadsOf(state, viewedStory({ storyId, viewMode, refId }));
}

/** The tab in the addon panel. */
export function CommentsTitleHost({ threads }: { threads: StoryThreads }) {
  return <CommentsTitle collections={useViewedThreads(threads).collections} />;
}

export function CommentsPanelHost({
  active,
  threads,
  ...props
}: { active: boolean; threads: StoryThreads } & Pick<CommentsPanelProps, 'readOnly' | 'onOpenCollection'>) {
  const state = useViewedThreads(threads);
  return (
    <AddonPanel active={active} hasScrollbar={false}>
      {active ? <CommentsPanel state={state} {...threads} {...props} /> : <></>}
    </AddonPanel>
  );
}
