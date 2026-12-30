import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

  it('says which element the agent named, through edits and until it is done', () => {
    const selector = 'a.signup';
    activity.announce(HEADER.storyIds, 'working', 'Restyling', selector);
    activity.edited('src/Header.tsx', [HEADER]);
    expect(activity.presence()).toEqual([
      { storyId: 'header--default', state: 'working', label: 'Restyling', selector },
    ]);
    activity.announce(HEADER.storyIds, 'done', 'Done');
    expect(activity.presence()).toEqual([{ storyId: 'header--default', state: 'done', label: 'Done', selector }]);
    // New work without a selector is not at the old element.
    activity.announce(HEADER.storyIds, 'working', 'Working');
    expect(activity.presence()[0]).not.toHaveProperty('selector');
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
  const answer = (event: unknown) =>
    answerAgentHook(event, { activity, store: { ...store, get: vi.fn(), threadMatch: vi.fn(), dir: '' } });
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
