/**
 * The Comments panel and its tab, on the manager's state. Apart from `CommentsPanel.tsx` so that its
 * stories do not load Storybook's manager API.
 */
import React, { useEffect, useMemo, useSyncExternalStore } from 'react';

import { hasContent } from '../collection-page/comments/use-threads';
import { AddonPanel } from 'storybook/internal/components';
import { addons, useStorybookApi, useStorybookState } from 'storybook/manager-api';

import type { AgentInbox } from '../agent-inbox';
import { AgentInboxContext } from '../collection-page/comments/AgentBar';
import { COLLECTION_TITLE } from '../collection-entry';
import type { ChannelLike } from '../channel';
import { useAgentRunsByCollection } from '../collection-page/comments/agent-runs';
import { COMMENTS_PANEL_ID } from '../constants';
import { CommentsPanel, type CommentsPanelProps, CommentsTitle } from './CommentsPanel';
import { type StoryCommenting, type StoryCommentingState, commentingOf } from './story-commenting';
import type { StoryMarks } from './story-marks';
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

const never = () => () => {};
const NOT_COMMENTING = commentingOf({} as StoryCommentingState, undefined);

/** An index entry as links name it: a collection by its name, a story with its component. */
function nameOf(entry: { title?: string; name?: string } | undefined): string | undefined {
  if (!entry?.title || !entry.name) return undefined;
  return entry.title === COLLECTION_TITLE ? entry.name : `${entry.title.split('/').pop()} / ${entry.name}`;
}

/** The tab in the addon panel. */
export function CommentsTitleHost({ threads }: { threads: StoryThreads }) {
  return <CommentsTitle collections={useViewedThreads(threads).collections} />;
}

export function CommentsPanelHost({
  active,
  threads,
  marks,
  commenting,
  inbox,
  onOpenCollection,
}: {
  active: boolean;
  threads: StoryThreads;
  marks: StoryMarks;
  /** Null in a static build, where nothing can be saved. */
  commenting: StoryCommenting | null;
  inbox: AgentInbox;
} & Pick<CommentsPanelProps, 'onOpenCollection'>) {
  const state = useViewedThreads(threads);
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const agentsFor = useAgentRunsByCollection(channel, !!commenting);
  const { viewMode, refId } = useStorybookState();
  const { show, places } = useSyncExternalStore(marks.subscribe, marks.getState);
  const latest = useSyncExternalStore(commenting?.subscribe ?? never, commenting?.getState ?? (() => NOT_COMMENTING));
  const { picking, draft, saved, repinning, repinError } = commentingOf(latest, state.storyId);
  // Not `active`: Storybook keeps every panel mounted with `active` true, whichever is selected.
  const api = useStorybookApi();
  const showing = api.getIsPanelShown() && api.getSelectedPanel() === COMMENTS_PANEL_ID;
  useEffect(() => {
    // A mark takes the clicks on its element, which picking is about to use.
    marks.setActive(showing && !picking);
    return () => marks.setActive(false);
  }, [marks, showing, picking]);
  return (
    <AddonPanel active={active} hasScrollbar={false}>
      {active ? (
        <AgentInboxContext.Provider value={inbox}>
          <CommentsPanel
            state={state}
            agentsFor={agentsFor}
            marks={{ show, places, setShow: marks.setShow }}
            commenting={
              commenting && state.storyId
                ? {
                    picking,
                    draft: hasContent(draft) ? draft : null,
                    writing: !!draft,
                    saved,
                    toggle: commenting.toggle,
                    resumeDraft: commenting.resumeDraft,
                    discardDraft: commenting.discardDraft,
                    dismissSaved: commenting.dismissSaved,
                    repinning,
                    repinError,
                    repin: commenting.repin,
                    dismissRepinError: commenting.dismissRepinError,
                  }
                : undefined
            }
            readOnly={!commenting}
            composed={viewMode === 'story' && !!refId}
            onOpenCollection={onOpenCollection}
            onOpenStory={(id) => api.selectStory(id)}
            storyName={(id) => nameOf(api.getData(id))}
            {...threads}
          />
        </AgentInboxContext.Provider>
      ) : (
        <></>
      )}
    </AddonPanel>
  );
}
