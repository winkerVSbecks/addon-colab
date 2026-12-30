/** The thread is given whole each turn, so a session that was lost knows as much as one that continued. */
import type { HttpMcpServer } from './types';

export interface ThreadPromptInput {
  /** The thread as the agent tools return it (`list_threads`): messages, location, who spoke last. */
  thread: { collectionId: string; threadId: string } & Record<string, unknown>;
  /** The session already had a turn on this thread. */
  continued: boolean;
  /** The CoLab MCP server the session was given, when the agent accepted it. */
  mcp?: Pick<HttpMcpServer, 'name'>;
}

/** The prompt for one turn on one thread. */
export function threadPrompt({ thread, continued, mcp }: ThreadPromptInput): string {
  const tools = mcp ? `the ${mcp.name} MCP tools` : 'the CoLab MCP tools, if you have them';
  const opening = continued
    ? 'The reviewer wrote again in the thread you worked on. Here it is as it stands now:'
    : 'A reviewer is looking at Storybook stories in CoLab and asked for your help on this thread:';
  return `${opening}

${JSON.stringify(thread, null, 2)}

Do what the last message from the user asks. "location" says where the thread is pinned: the story file, the story id and, for an element, its selector and markup. Find the code from it and change the code, not the story's appearance alone.

When you are done, answer in the thread with reply_to_thread (collectionId "${thread.collectionId}", threadId "${thread.threadId}") from ${tools}: say what now looks or behaves differently, in a sentence or two. If you cannot do it or need a decision, ask in the same thread instead of guessing.

Leave the thread open: the reviewer resolves it after looking. Stay within what this thread asks, and do not touch other threads.`;
}
