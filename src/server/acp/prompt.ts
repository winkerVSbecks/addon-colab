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

export interface ThreadsPromptInput {
  /** The threads sent together, as the agent tools return them. */
  threads: ThreadPromptInput['thread'][];
  mcp?: Pick<HttpMcpServer, 'name'>;
}

/** The prompt for one turn on several threads sent together. */
export function threadsPrompt({ threads, mcp }: ThreadsPromptInput): string {
  const tools = mcp ? `the ${mcp.name} MCP tools` : 'the CoLab MCP tools, if you have them';
  return `A reviewer is looking at Storybook stories in CoLab and asked for your help on these ${threads.length} threads:

${JSON.stringify(threads, null, 2)}

For each thread, do what its last message from the user asks. "location" says where a thread is pinned: the story file, the story id and, for an element, its selector and markup. Find the code from it and change the code, not the story's appearance alone. Read all the threads before you start: where two of them touch the same code, make one change that satisfies both, and if they contradict each other, ask in both instead of choosing.

When you are done with a thread, answer in that thread with reply_to_thread (its collectionId and threadId) from ${tools}: say what now looks or behaves differently, in a sentence or two. Every thread gets its own answer. If you cannot do what one asks or need a decision, ask in that thread instead of guessing, and carry on with the others.

Leave the threads open: the reviewer resolves them after looking. Stay within what these threads ask, and do not touch other threads.`;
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
