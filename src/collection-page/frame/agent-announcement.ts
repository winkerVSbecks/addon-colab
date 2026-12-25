/** What a screen reader says as the agent starts on, or finishes, stories of a collection. Pure. */
import type { AgentPresence } from '../../agent-presence';

type PresenceMap = ReadonlyMap<string, AgentPresence>;

/** "A", "A and B", "A, B and 3 more". */
function list(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/**
 * What is new between two presences, or undefined when nothing is. Stories with the same news are one sentence
 * (an edit to a component is at all of its stories). Where the icon is, and an entry running out, are not news.
 */
export function agentAnnouncement(
  before: PresenceMap,
  now: PresenceMap,
  nameOf: (storyId: string) => string | undefined,
): string | undefined {
  const news = new Map<string, { entry: AgentPresence; names: string[] }>();
  for (const [storyId, entry] of now) {
    const last = before.get(storyId);
    if (last && last.state === entry.state && last.label === entry.label) continue;
    const name = nameOf(storyId);
    if (!name) continue;
    const key = `${entry.state} ${entry.label}`;
    const same = news.get(key);
    if (same) same.names.push(name);
    else news.set(key, { entry, names: [name] });
  }
  if (!news.size) return undefined;
  return [...news.values()]
    .map(({ entry: { state, label }, names }) => {
      const what = state === 'done' ? 'Agent done with' : 'Agent working on';
      // The labels the server gives when the agent says nothing more.
      const said = label === (state === 'done' ? 'Done' : 'Working');
      return `${what} ${list(names)}${said ? '' : `: ${label}`}.`;
    })
    .join(' ');
}
