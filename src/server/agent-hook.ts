/**
 * An HTTP hook for coding agents that can call one (Claude Code: `"type": "http"`), next to the MCP
 * endpoint. Any event says an agent is active. When the agent is about to stop (`Stop`) with changes it
 * has not commented on, the answer blocks the stop and says what to write, so the comments get written
 * even when nobody asked. It asks once per change: the agent may decide that a change needs no comment.
 * Comments the user sent meanwhile are handed over the same way.
 */
import type { AgentActivity, UncommentedChange } from './agent-activity';
import type { ServerAgentInbox, TakenThread } from './agent-inbox';
import type { CollectionStore } from './collection-store';
import { imagePath } from './comment-images';
import { type StoryLookup, summarizeThread } from './mcp/format';

export const COLAB_AGENT_HOOK_ENDPOINT = '/colab/agent-hook';

export function describeUncommented(changes: readonly UncommentedChange[]): string {
  const lines = changes.map(({ storyFile, changedFiles, stories }) => {
    const shown = stories.map(({ storyId, collectionIds }) => `${storyId} (in ${collectionIds.join(', ')})`);
    return `- ${storyFile}, changed by edits to ${changedFiles.join(', ')}. Stories: ${shown.join('; ')}`;
  });
  return `These stories are in CoLab collections and changed since you last commented on them:
${lines.join('\n')}
The user may not have been watching. For each story file, leave one short comment with the storybook-colab MCP tools: reply_to_thread when an open thread asked for the change, otherwise start_thread on the story or element that changed most. Say what looks or behaves differently and why, not which lines you edited. If a change was not yours or cannot be seen in the story, skip it and finish.`;
}

/** Claude Code cuts longer hook output short. */
const MAX_COMMENTS_TEXT = 8_000;

/** What an agent is told when comments are handed to it outside a tool call. */
export function describeComments(
  taken: readonly TakenThread[],
  { lookup, store }: { lookup: StoryLookup; store: Pick<CollectionStore, 'threadMatch' | 'dir'> },
): string {
  const threads = JSON.stringify(
    taken.map(({ thread, collection }) =>
      summarizeThread(
        thread,
        collection,
        lookup,
        (id, threadId) => store.threadMatch(id, threadId),
        (id, file) => imagePath(store.dir, id, file),
      ),
    ),
  );
  const images = taken.some(({ thread }) =>
    [thread, ...thread.replies].some((message) => message.author === 'user' && message.images?.length),
  )
    ? ' They have images, often the design to build: look at them with view_thread_images first.'
    : '';
  const ids = taken.map(({ thread, collection }) => `${thread.id} (in ${collection.id})`).join(', ');
  return `The user sent ${taken.length === 1 ? 'a comment' : `comments in ${taken.length} threads`} from CoLab. Work through ${taken.length === 1 ? 'it' : 'them'} now with the storybook-colab MCP tools: find the code from the thread's location, make the change, say what changed with reply_to_thread, then resolve_thread when it is done.${images}
${threads.length > MAX_COMMENTS_TEXT ? `Read them with list_threads { waitingOn: "agent" }: ${ids}` : threads}`;
}

/** The hook's JSON answer to one event. */
export async function answerAgentHook(
  event: unknown,
  {
    activity,
    store,
    inbox,
    stories,
  }: {
    activity: AgentActivity;
    store: Pick<CollectionStore, 'findStory' | 'get' | 'threadMatch' | 'dir'>;
    inbox?: ServerAgentInbox;
    /** For the comments' titles and story files. */
    stories?: () => Promise<StoryLookup>;
  },
): Promise<{ decision?: 'block'; reason?: string }> {
  const { hook_event_name: name, stop_hook_active: again } = (event ?? {}) as Record<string, unknown>;
  if (name === 'Stop') {
    // Each comment is handed over once, so this cannot go on by itself.
    const taken = (await inbox?.take(store)) ?? [];
    // `stop_hook_active`: this stop follows a blocked one. Never block twice in a row over the same changes.
    const changes = again === true ? [] : await activity.uncommented(store, { remind: true });
    if (changes.length === 0 && taken.length === 0) {
      activity.endTurn();
      inbox?.endTurn();
      return {};
    }
    activity.contact();
    const lookup = taken.length ? await stories?.() : undefined;
    const reasons = [
      ...(taken.length ? [describeComments(taken, { lookup: lookup ?? (() => undefined), store })] : []),
      ...(changes.length ? [describeUncommented(changes)] : []),
    ];
    return { decision: 'block', reason: reasons.join('\n\n') };
  }
  activity.contact();
  inbox?.contact();
  return {};
}
