/**
 * An HTTP hook for coding agents that can call one (Claude Code: `"type": "http"`), next to the MCP
 * endpoint. Any event says an agent is active. When the agent is about to stop (`Stop`) with changes it
 * has not commented on, the answer blocks the stop and says what to write, so the comments get written
 * even when nobody asked. It asks once per change: the agent may decide that a change needs no comment.
 */
import type { AgentActivity, UncommentedChange } from './agent-activity';
import type { CollectionStore } from './collection-store';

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

/** The hook's JSON answer to one event. */
export async function answerAgentHook(
  event: unknown,
  { activity, store }: { activity: AgentActivity; store: Pick<CollectionStore, 'findStory'> },
): Promise<{ decision?: 'block'; reason?: string }> {
  const { hook_event_name: name, stop_hook_active: again } = (event ?? {}) as Record<string, unknown>;
  if (name === 'Stop') {
    // `stop_hook_active`: this stop follows a blocked one. Never block twice in a row.
    const changes = again === true ? [] : await activity.uncommented(store, { remind: true });
    if (changes.length === 0) {
      activity.endTurn();
      return {};
    }
    activity.contact();
    return { decision: 'block', reason: describeUncommented(changes) };
  }
  activity.contact();
  return {};
}
