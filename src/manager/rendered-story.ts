/**
 * Which story the preview has on the page. The manager's selection runs ahead of the preview, which shows
 * the previous story until the new one has rendered, so whatever reads a story's DOM asks here first.
 * One instance per manager, made in `manager.tsx`.
 */
import { STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';

import type { ChannelLike } from '../channel';

/** Render phases in which the story is on the page. `loading` comes before them, on every render. */
const ON_PAGE = new Set(['playing', 'played', 'completing', 'completed', 'afterEach', 'finished', 'errored']);

/** `loading`: a story started to render. `rendered`: it is on the page. `updated`: a later phase of that render. */
export type RenderChange = 'loading' | 'rendered' | 'updated';

export interface RenderedStory {
  /** The preview's document while `storyId` is on the page and not rendering again, else null. */
  documentOf: (storyId: string | undefined) => Document | null;
  /** Whether `storyId` is what the page shows, also while it renders again (new args, a remount). */
  shows: (storyId: string | undefined) => boolean;
  subscribe: (listener: (change: RenderChange) => void) => () => void;
  dispose: () => void;
}

export function createRenderedStory(channel: ChannelLike, getDocument: () => Document | null): RenderedStory {
  let last: { storyId: string; doc: Document | null; onPage: boolean; shown: boolean } | undefined;
  const listeners = new Set<(change: RenderChange) => void>();
  const tell = (change: RenderChange) => {
    for (const listener of [...listeners]) listener(change);
  };
  const is = (storyId: string | undefined) => !!storyId && last?.storyId === storyId && last.doc === getDocument();
  const onPhase = ({ newPhase, storyId }: { newPhase: string; storyId: string }) => {
    if (newPhase === 'loading') {
      last = { storyId, doc: getDocument(), onPage: false, shown: is(storyId) && last!.shown };
      tell('loading');
    } else if (ON_PAGE.has(newPhase) && last?.storyId === storyId) {
      const first = !last.onPage;
      last.onPage = last.shown = true;
      tell(first ? 'rendered' : 'updated');
    }
  };
  channel.on(STORY_RENDER_PHASE_CHANGED, onPhase);
  return {
    documentOf: (storyId) => (is(storyId) && last!.onPage ? last!.doc : null),
    shows: (storyId) => is(storyId) && last!.shown,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => {
      channel.off(STORY_RENDER_PHASE_CHANGED, onPhase);
      listeners.clear();
    },
  };
}
