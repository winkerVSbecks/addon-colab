import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { followAgentPresence } from '../agent-presence';
import {
  ACTIVE_WINDOW,
  type AgentActivity,
  createAgentActivity,
  DONE_HOLD,
  EDIT_HOLD,
  WORKING_HOLD,
} from './agent-activity';
import { answerAgentHook } from './agent-hook';

const BUTTON = { storyFile: './src/Button.stories.ts', storyIds: ['button--primary', 'button--large'] };
const HEADER = { storyFile: './src/Header.stories.ts', storyIds: ['header--default'] };

/** `button--primary` is in a collection; nothing else is. */
const store = {
  findStory: async ({ storyId }: { storyId: string }) => ({
    collections:
      storyId === 'button--primary' ? [{ id: 'review', name: 'Review', itemIds: ['item'], threads: [] }] : [],
  }),
};

let activity: AgentActivity;
beforeEach(() => {
  vi.useFakeTimers();
  activity = createAgentActivity();
});
afterEach(() => vi.useRealTimers());

describe('presence', () => {
  it('filters malformed channel entries without losing valid announcements', () => {
    const on = vi.fn(),
      seen = vi.fn();
    const entry = { storyId: 'button--primary', label: 'Editing', state: 'working' };
    const good = { ...entry, anchor: ['id', 'intro'] };
    const stop = followAgentPresence({ on, off: vi.fn(), emit: vi.fn() }, seen);
    on.mock.calls[0]![1](
      JSON.stringify([
        good,
        { ...entry, anchor: ['heading', '  '] },
        { ...entry, anchor: ['id', '#bad'] },
        { ...entry, state: 'other' },
      ]),
    );
    expect(seen).toHaveBeenCalledWith([good]);
    stop();
  });

  it('shows an edit until it runs out, and tells subscribers both times', () => {
    const seen = vi.fn();
    activity.subscribe(seen);
    activity.edited('src/Header.tsx', [HEADER]);
    expect(seen).toHaveBeenLastCalledWith([{ storyId: 'header--default', state: 'working', label: 'Editing' }]);
    vi.advanceTimersByTime(EDIT_HOLD);
    expect(seen).toHaveBeenLastCalledWith([]);
  });

  it("keeps the agent's own message through edits, which extend it", () => {
    activity.announce(HEADER.storyIds, 'working', 'Restyling');
    vi.advanceTimersByTime(WORKING_HOLD - 1);
    activity.edited('src/Header.tsx', [HEADER]);
    activity.flash(HEADER.storyIds, 'Commenting');
    vi.advanceTimersByTime(WORKING_HOLD - 1);
    expect(activity.presence()).toEqual([{ storyId: 'header--default', state: 'working', label: 'Restyling' }]);
    activity.announce(HEADER.storyIds, 'done', 'Done');
    vi.advanceTimersByTime(DONE_HOLD);
    expect(activity.presence()).toEqual([]);
  });

  it.each([
    ['working', WORKING_HOLD],
    ['done', DONE_HOLD],
  ] as const)('edits leave anchored %s and its deadline alone', async (state, hold) => {
    const storyId = BUTTON.storyIds[0]!;
    activity.announce([storyId], state, 'Restyling', ['id', 'intro']);
    if (state === 'working') vi.advanceTimersByTime(hold - 1);
    activity.edited('src/Button.tsx', [BUTTON]);
    expect(activity.presence()).toEqual([
      { storyId, state, label: 'Restyling', anchor: ['id', 'intro'] },
      { storyId: 'button--large', state: 'working', label: 'Editing' },
    ]);
    expect(await activity.uncommented(store)).toHaveLength(1);
    vi.advanceTimersByTime(state === 'working' ? 1 : hold);
    expect(activity.presence().map((entry) => entry.storyId)).toEqual(['button--large']);
  });

  it('counts an agent as active for a while after it is heard from, or until its turn ends', () => {
    expect(activity.active()).toBe(false);
    activity.contact();
    vi.advanceTimersByTime(ACTIVE_WINDOW - 1);
    expect(activity.active()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(activity.active()).toBe(false);
    activity.contact();
    activity.endTurn();
    expect(activity.active()).toBe(false);
  });
});

describe('the end-of-turn hook', () => {
  const answer = (event: unknown) => answerAgentHook(event, { activity, store });
  const stop = (again = false) => answer({ hook_event_name: 'Stop', stop_hook_active: again });

  it('asks once for a comment on a changed story in a collection', async () => {
    await answer({ hook_event_name: 'UserPromptSubmit' });
    expect(activity.active()).toBe(true);
    activity.edited('src/Button.tsx', [BUTTON]);
    const blocked = await stop();
    expect(blocked.decision).toBe('block');
    expect(blocked.reason).toContain('button--primary (in review)');
    expect(blocked.reason).not.toContain('button--large');
    expect(await stop(true)).toEqual({});
    expect(activity.active()).toBe(false);
    expect(await stop()).toEqual({});
    // Still listed for the agent, and asked about again after another edit.
    expect(await activity.uncommented(store)).toHaveLength(1);
    activity.edited('src/Button.tsx', [BUTTON]);
    expect((await stop()).decision).toBe('block');
  });

  it('lets the agent stop when it commented, or when no collection has the story', async () => {
    activity.edited('src/Button.tsx', [BUTTON]);
    activity.edited('src/Header.tsx', [HEADER]);
    activity.commented(['button--large']);
    expect(await stop()).toEqual({});
  });

  it('accepts any other body', async () => {
    expect(await answer(null)).toEqual({});
    expect(await answer({ hook_event_name: 'PostToolUse' })).toEqual({});
  });
});
