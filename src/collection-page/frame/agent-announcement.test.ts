import { describe, expect, it } from 'vitest';

import type { AgentPresence } from '../../agent-presence';
import { agentAnnouncement } from './agent-announcement';

const presence = (...entries: [storyId: string, state: AgentPresence['state'], label: string, selector?: string][]) =>
  new Map(entries.map(([storyId, state, label, selector]) => [storyId, { storyId, state, label, selector }]));
const nameOf = (storyId: string) => (storyId === 'elsewhere' ? undefined : storyId.toUpperCase());
const none = presence();

describe('agentAnnouncement', () => {
  it('says what the agent is doing, and on which story', () => {
    expect(agentAnnouncement(none, presence(['a', 'working', 'Editing']), nameOf)).toBe('Agent working on A: Editing.');
    expect(agentAnnouncement(none, presence(['a', 'done', 'Two fixes']), nameOf)).toBe('Agent done with A: Two fixes.');
  });

  it("does not repeat the server's own words", () => {
    expect(agentAnnouncement(none, presence(['a', 'working', 'Working']), nameOf)).toBe('Agent working on A.');
    expect(agentAnnouncement(none, presence(['a', 'done', 'Done']), nameOf)).toBe('Agent done with A.');
  });

  it('says one thing about every story of an edited component', () => {
    const editing = (...ids: string[]) =>
      agentAnnouncement(
        none,
        presence(...ids.map((id): [string, 'working', string] => [id, 'working', 'Editing'])),
        nameOf,
      );
    expect(editing('a', 'b')).toBe('Agent working on A and B: Editing.');
    expect(editing('a', 'b', 'c')).toBe('Agent working on A, B and C: Editing.');
    expect(editing('a', 'b', 'c', 'd', 'e')).toBe('Agent working on A, B and 3 more: Editing.');
  });

  it('says only what changed', () => {
    const before = presence(['a', 'working', 'Editing'], ['b', 'working', 'Editing']);
    expect(agentAnnouncement(before, presence(['a', 'done', 'Done'], ['b', 'working', 'Editing']), nameOf)).toBe(
      'Agent done with A.',
    );
    expect(agentAnnouncement(before, before, nameOf)).toBeUndefined();
    // On another element of the same story, or run out: nothing to say.
    expect(agentAnnouncement(before, presence(['a', 'working', 'Editing', 'h1']), nameOf)).toBeUndefined();
    expect(agentAnnouncement(before, none, nameOf)).toBeUndefined();
  });

  it('leaves out stories that are not in the collection', () => {
    expect(agentAnnouncement(none, presence(['elsewhere', 'working', 'Editing']), nameOf)).toBeUndefined();
  });
});
