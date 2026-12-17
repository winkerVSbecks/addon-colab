import { STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';
import { describe, expect, it, vi } from 'vitest';

import { createRenderedStory } from './rendered-story';

function setup() {
  let doc = {} as Document;
  let handler: (event: { newPhase: string; storyId: string }) => void = () => {};
  const channel = { on: (_: string, next: typeof handler) => (handler = next), off: vi.fn(), emit: vi.fn() };
  const rendered = createRenderedStory(channel as never, () => doc);
  const changes: string[] = [];
  rendered.subscribe((change) => changes.push(change));
  return {
    rendered,
    channel,
    changes,
    phase: (newPhase: string, storyId = 'a') => handler({ newPhase, storyId }),
    reload: () => (doc = {} as Document),
    doc: () => doc,
  };
}

describe('the rendered story', () => {
  it('is on the page from its first phase after loading', () => {
    const { rendered, changes, phase, doc } = setup();
    phase('loading');
    phase('rendering');
    expect([rendered.documentOf('a'), rendered.shows('a')]).toEqual([null, false]);
    phase('playing');
    phase('completed');
    expect(rendered.documentOf('a')).toBe(doc());
    expect(rendered.shows('a')).toBe(true);
    expect([rendered.documentOf('b'), rendered.documentOf(undefined)]).toEqual([null, null]);
    expect(changes).toEqual(['loading', 'rendered', 'updated']);
  });

  it('still shows while it renders again, but not after another story or a reload', () => {
    const { rendered, phase, reload } = setup();
    phase('loading');
    phase('completed');
    phase('loading');
    expect([rendered.documentOf('a'), rendered.shows('a')]).toEqual([null, true]);
    phase('loading', 'b');
    phase('loading');
    expect(rendered.shows('a')).toBe(false);
    phase('completed');
    reload();
    expect([rendered.documentOf('a'), rendered.shows('a')]).toEqual([null, false]);
  });

  it('stops listening', () => {
    const { rendered, channel } = setup();
    rendered.dispose();
    expect(channel.off).toHaveBeenCalledWith(STORY_RENDER_PHASE_CHANGED, expect.any(Function));
  });
});
