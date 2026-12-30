import { describe, expect, it } from 'vitest';

import { threadPrompt, threadsPrompt } from './prompt';

const THREAD = {
  collectionId: 'review',
  threadId: 'thread-1',
  body: 'make it less round',
  location: { type: 'story' },
};
const OTHER = { collectionId: 'review', threadId: 'thread-2', body: 'make it blue', location: { type: 'story' } };

describe('threadPrompt', () => {
  it('gives the whole thread and names the reply to write', () => {
    expect(threadPrompt({ thread: THREAD, continued: false, mcp: { name: 'storybook-colab' } })).toMatchInlineSnapshot(`
      "A reviewer is looking at Storybook stories in CoLab and asked for your help on this thread:

      {
        "collectionId": "review",
        "threadId": "thread-1",
        "body": "make it less round",
        "location": {
          "type": "story"
        }
      }

      Do what the last message from the user asks. "location" says where the thread is pinned: the story file, the story id and, for an element, its selector and markup. Find the code from it and change the code, not the story's appearance alone.

      When you are done, answer in the thread with reply_to_thread (collectionId "review", threadId "thread-1") from the storybook-colab MCP tools: say what now looks or behaves differently, in a sentence or two. If you cannot do it or need a decision, ask in the same thread instead of guessing.

      Leave the thread open: the reviewer resolves it after looking. Stay within what this thread asks, and do not touch other threads."
    `);
  });

  it.each([
    {
      name: 'a first turn',
      input: { continued: false },
      expected: 'A reviewer is looking at Storybook stories in CoLab and asked for your help on this thread:',
    },
    {
      name: 'a session that already worked on the thread',
      input: { continued: true },
      expected: 'The reviewer wrote again in the thread you worked on. Here it is as it stands now:',
    },
  ])('opens for $name', ({ input, expected }) => {
    expect(threadPrompt({ thread: THREAD, ...input }).split('\n')[0]).toBe(expected);
  });

  it.each([
    {
      name: 'the server the session was given',
      input: { name: 'storybook-colab' },
      expected: 'the storybook-colab MCP tools',
    },
    { name: 'no server', input: undefined, expected: 'the CoLab MCP tools, if you have them' },
  ])('names the tools with $name', ({ input, expected }) => {
    expect(threadPrompt({ thread: THREAD, continued: false, mcp: input })).toContain(`from ${expected}:`);
  });
});

describe('threadsPrompt', () => {
  it('gives every thread and asks for an answer in each', () => {
    expect(threadsPrompt({ threads: [THREAD, OTHER], mcp: { name: 'storybook-colab' } })).toMatchInlineSnapshot(`
      "A reviewer is looking at Storybook stories in CoLab and asked for your help on these 2 threads:

      [
        {
          "collectionId": "review",
          "threadId": "thread-1",
          "body": "make it less round",
          "location": {
            "type": "story"
          }
        },
        {
          "collectionId": "review",
          "threadId": "thread-2",
          "body": "make it blue",
          "location": {
            "type": "story"
          }
        }
      ]

      For each thread, do what its last message from the user asks. "location" says where a thread is pinned: the story file, the story id and, for an element, its selector and markup. Find the code from it and change the code, not the story's appearance alone. Read all the threads before you start: where two of them touch the same code, make one change that satisfies both, and if they contradict each other, ask in both instead of choosing.

      When you are done with a thread, answer in that thread with reply_to_thread (its collectionId and threadId) from the storybook-colab MCP tools: say what now looks or behaves differently, in a sentence or two. Every thread gets its own answer. If you cannot do what one asks or need a decision, ask in that thread instead of guessing, and carry on with the others.

      Leave the threads open: the reviewer resolves them after looking. Stay within what these threads ask, and do not touch other threads."
    `);
  });
});
