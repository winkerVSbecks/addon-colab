import { useEffect, useState } from 'react';

import { type AgentPresence, followAgentPresence } from '../../agent-presence';
import type { ChannelLike } from '../../channel';

const NONE: ReadonlyMap<string, AgentPresence> = new Map();

/** Where the agent is, by story id. Unchanged entries keep their identity, so only the frames it moves between rerender. */
export function useAgentPresence(channel: ChannelLike, enabled: boolean): ReadonlyMap<string, AgentPresence> {
  const [presence, setPresence] = useState(NONE);
  useEffect(() => {
    if (!enabled) return;
    return followAgentPresence(channel, (entries) =>
      setPresence((current) => {
        if (!entries.length) return NONE;
        return new Map(
          entries.map((entry) => {
            const known = current.get(entry.storyId);
            return [
              entry.storyId,
              known?.state === entry.state &&
              known.label === entry.label &&
              known.anchor?.[0] === entry.anchor?.[0] &&
              known.anchor?.[1] === entry.anchor?.[1]
                ? known
                : entry,
            ];
          }),
        );
      }),
    );
  }, [channel, enabled]);
  return enabled ? presence : NONE;
}
