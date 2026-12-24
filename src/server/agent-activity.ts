/**
 * What the coding agent is doing, as far as the dev server can tell. Kept in memory, one per collection
 * directory. It answers two questions:
 *
 * - Where is the agent now? (`presence`, shown on the element it is changing, or the story's frame.) The agent
 *   says so itself (`show_presence`, and tools that act on a story), or a hot update touches a story's code.
 * - Which stories did it change without saying so? (`uncommented`, for the agent's own check and the
 *   end-of-turn hook.)
 *
 * A hot update does not say who saved the file. An edit counts as the agent's only while an agent is
 * active: it called a tool or a hook within `ACTIVE_WINDOW`, and has not ended its turn since. A person
 * saving a file in that time is taken for the agent.
 */
import { resolve } from 'node:path';

import type { AgentPresence } from '../agent-presence';
import type { CollectionStore } from './collection-store';

/** How long after it was last heard from an agent still counts as active. */
export const ACTIVE_WINDOW = 30 * 60_000;
/** How long one hot update shows as "Editing": agents pause between edits to think. */
export const EDIT_HOLD = 20_000;
/** How long an agent's own `working` lasts without news, in case it never says `done`. */
export const WORKING_HOLD = 5 * 60_000;
/** How long a finished or momentary action stays up. */
export const DONE_HOLD = 6_000;

export interface EditedStoryFile {
  /** As in the story index, e.g. `./src/stories/Button.stories.ts`. */
  storyFile: string;
  storyIds: string[];
}

interface PendingChange extends EditedStoryFile {
  /** The files whose edits changed the stories. */
  changedFiles: Set<string>;
  /** The end-of-turn hook has asked about it since its last edit. */
  reminded: boolean;
}

export interface UncommentedChange {
  storyFile: string;
  changedFiles: string[];
  stories: { storyId: string; collectionIds: string[] }[];
}

interface Entry extends AgentPresence {
  /** The agent said this itself; a hot update does not replace its label. */
  announced: boolean;
  timer: ReturnType<typeof setTimeout>;
}

export type AgentActivity = ReturnType<typeof createAgentActivity>;

export function createAgentActivity() {
  let lastContact = -Infinity;
  const entries = new Map<string, Entry>();
  const pending = new Map<string, PendingChange>();
  const listeners = new Set<(presence: AgentPresence[]) => void>();

  const presence = (): AgentPresence[] =>
    [...entries.values()].map(({ storyId, state, label, selector }) => ({
      storyId,
      state,
      label,
      ...(selector === undefined ? {} : { selector }),
    }));
  const publish = () => {
    const current = presence();
    for (const listener of listeners) listener(current);
  };
  const put = (storyId: string, next: Pick<Entry, 'state' | 'label' | 'selector' | 'announced'>, hold: number) => {
    clearTimeout(entries.get(storyId)?.timer);
    const timer = setTimeout(() => {
      entries.delete(storyId);
      publish();
    }, hold);
    // Presence must not keep the dev server's process alive.
    timer.unref?.();
    entries.set(storyId, { storyId, ...next, timer });
  };

  return {
    presence,
    subscribe(listener: (presence: AgentPresence[]) => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** An agent called a tool or a hook. */
    contact() {
      lastContact = Date.now();
    },
    /** The agent finished its turn: later edits are not its own until it is heard from again. */
    endTurn() {
      lastContact = -Infinity;
    },
    active: () => Date.now() - lastContact < ACTIVE_WINDOW,
    /** The agent says what it is doing at these stories, and to which element. Done is where it was working. */
    announce(storyIds: readonly string[], state: AgentPresence['state'], label: string, selector?: string) {
      for (const storyId of storyIds) {
        const at = selector ?? (state === 'done' ? entries.get(storyId)?.selector : undefined);
        const hold = state === 'done' ? DONE_HOLD : WORKING_HOLD;
        put(storyId, { state, label, selector: at, announced: true }, hold);
      }
      if (storyIds.length) publish();
    },
    /** A momentary action, such as leaving a comment. Leaves a longer announcement in place. */
    flash(storyIds: readonly string[], label: string, selector?: string) {
      const free = storyIds.filter((storyId) => !entries.get(storyId)?.announced);
      for (const storyId of free) put(storyId, { state: 'working', label, selector, announced: false }, DONE_HOLD);
      if (free.length) publish();
    },
    /** The agent edited `changedFile`, which these stories render. */
    edited(changedFile: string, files: readonly EditedStoryFile[]) {
      for (const { storyFile, storyIds } of files) {
        const known = pending.get(storyFile);
        pending.set(storyFile, {
          storyFile,
          storyIds,
          changedFiles: new Set([...(known?.changedFiles ?? []), changedFile]),
          reminded: false,
        });
        for (const storyId of storyIds) {
          const entry = entries.get(storyId);
          if (entry?.announced && entry.state === 'working') put(storyId, entry, WORKING_HOLD);
          else put(storyId, { state: 'working', label: 'Editing', announced: false }, EDIT_HOLD);
        }
      }
      if (files.length) publish();
    },
    /** The agent wrote about these stories. One comment covers every story in the same story file. */
    commented(storyIds: readonly string[]) {
      for (const [storyFile, change] of pending) {
        if (change.storyIds.some((storyId) => storyIds.includes(storyId))) pending.delete(storyFile);
      }
    },
    /**
     * Changes the agent has not written about, for stories that are in a collection. With `remind`, only
     * those not asked about since their last edit, which then count as asked.
     */
    async uncommented(
      store: Pick<CollectionStore, 'findStory'>,
      { remind = false }: { remind?: boolean } = {},
    ): Promise<UncommentedChange[]> {
      const changes: UncommentedChange[] = [];
      for (const change of [...pending.values()]) {
        if (remind && change.reminded) continue;
        const stories: UncommentedChange['stories'] = [];
        for (const storyId of change.storyIds) {
          const { collections } = await store.findStory({ storyId });
          const collectionIds = collections.filter(({ itemIds }) => itemIds.length).map(({ id }) => id);
          if (collectionIds.length) stories.push({ storyId, collectionIds });
        }
        if (!stories.length) continue;
        if (remind) change.reminded = true;
        changes.push({ storyFile: change.storyFile, changedFiles: [...change.changedFiles], stories });
      }
      return changes;
    },
  };
}

const activities = new Map<string, AgentActivity>();

/** The activity shared by the channel, the MCP endpoint and the Vite plugin of one dev server. */
export function getAgentActivity(dir: string): AgentActivity {
  const key = resolve(dir);
  let activity = activities.get(key);
  if (!activity) activities.set(key, (activity = createAgentActivity()));
  return activity;
}
