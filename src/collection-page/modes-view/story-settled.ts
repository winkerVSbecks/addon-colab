/**
 * When the story under a "View modes" page (`ModesViewLayer`) has finished rendering and playing.
 *
 * The page's mode frames each load the story, and a story's play function in a frame can take the
 * keyboard focus (focusing an element in a frame focuses the frame), which breaks a play function on the
 * story underneath that checks focus or types. So the frames load only once that story has settled.
 */
import { useEffect, useLayoutEffect, useState } from 'react';

import { STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';

import type { ChannelLike } from '../../channel';

/** Storybook's render phases (`StoryRender`) before the play function has finished. */
const BUSY_PHASES = new Set(['preparing', 'loading', 'beforeEach', 'rendering', 'playing']);

/** Whether a story in this render phase has rendered and finished its play function (or has none). */
export function isSettledPhase(phase: string): boolean {
  return !BUSY_PHASES.has(phase);
}

/**
 * How long to wait for a render phase before deciding no render is running. The page normally mounts
 * during the story's own render, so the next phase follows at once.
 */
export const QUIET_MS = 1500;

/**
 * False until the story `storyId` settles: its next settled render phase, or no phase at all within
 * `QUIET_MS` (nothing was rendering). Stays true afterwards: the frames are loaded by then and a later
 * rerun of the story does not reload them.
 */
export function useStorySettled(channel: ChannelLike, storyId: string, quietMs = QUIET_MS): boolean {
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  // A layout effect, so the listener is there before Storybook moves on from the render that mounted it.
  useLayoutEffect(() => {
    if (settled) return;
    const onPhase = ({ newPhase, storyId: id }: { newPhase: string; storyId: string }) => {
      if (id !== storyId) return;
      if (isSettledPhase(newPhase)) setSettled(true);
      else setBusy(true);
    };
    channel.on(STORY_RENDER_PHASE_CHANGED, onPhase);
    return () => channel.off(STORY_RENDER_PHASE_CHANGED, onPhase);
  }, [channel, storyId, settled]);
  useEffect(() => {
    if (settled || busy) return;
    const timer = setTimeout(() => setSettled(true), quietMs);
    return () => clearTimeout(timer);
  }, [settled, busy, quietMs]);
  return settled;
}
