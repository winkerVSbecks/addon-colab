import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import type { AgentRun, TranscriptEntry } from '../../../agent-runs';
import type { StoryItem, Thread } from '../../../collection-file';
import { withLightAndDark } from '../../../stories-support';
import { ThreadSidebar } from '../ThreadSidebar';
import type { AgentRuns } from './use-agent-runs';

const ITEMS: StoryItem[] = [{ id: 'item-button', storyId: 'example-button--primary' }];
const THREADS = [
  thread('t-idle', 'Make it less round.', 50),
  thread('t-queued', 'Use the dark theme here.', 40),
  thread('t-working', 'The label should be sentence case.', 30),
  thread('t-asking', 'Check that the tests still pass.', 20),
  thread('t-failed', 'Tighten the padding.', 10),
];

const RUNS = [
  run('t-queued', { state: 'queued' }),
  run('t-working', { state: 'working', activity: 'Edit src/stories/Button.tsx' }),
  run('t-asking', {
    state: 'needs_permission',
    permission: {
      requestId: 'request-1',
      title: 'Run `pnpm test`',
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    },
  }),
  run('t-failed', {
    state: 'failed',
    error: 'The agent needs you to sign in. Start it once in a terminal, sign in, then try again.',
  }),
];

const TRANSCRIPTS: Record<string, TranscriptEntry[]> = {
  'chat-t-working': [
    { at: at(50), kind: 'sent', text: 'Sent the thread to Claude' },
    { at: at(45), kind: 'message', text: 'The label is set in Button.stories.ts. I will change it there.' },
    { at: at(40), kind: 'tool', text: 'Read src/stories/Button.stories.ts' },
    { at: at(30), kind: 'tool', text: 'Edit src/stories/Button.tsx' },
  ],
  'chat-t-failed': [
    { at: at(90), kind: 'sent', text: 'Sent the thread to Claude' },
    { at: at(89), kind: 'end', text: 'Failed: The agent needs you to sign in.' },
  ],
};

const AGENTS = {
  enabled: true,
  together: false,
  choices: [{ id: 'claude', name: 'Claude' }],
  chosen: 'claude',
  choose: fn(),
  agentName: () => 'Claude',
  runs: RUNS,
  transcript: async (chatId: string) => TRANSCRIPTS[chatId] ?? [],
  runOf: (threadId: string) => RUNS.find((entry) => entry.threadId === threadId),
  errorOf: () => undefined,
  sendError: undefined,
  ask: fn(),
  stop: fn(),
  stopAll: fn(),
  answer: fn(),
} satisfies AgentRuns;

const SEVERAL = {
  ...AGENTS,
  runs: [],
  runOf: () => undefined,
  choices: [
    { id: 'claude', name: 'Claude' },
    { id: 'codex', name: 'Codex CLI' },
    { id: 'gemini', name: 'Gemini CLI' },
  ],
};

const TOGETHER = ['t-idle', 't-queued', 't-working'].map((threadId) =>
  run(threadId, { chatId: 'chat-shared', state: 'working', activity: 'Edit src/stories/Button.tsx' }),
);

const Frame = styled.div({ position: 'absolute', inset: 0, display: 'flex', justifyContent: 'center' });

const meta = {
  title: 'Addon/Thread sidebar/Agent runs',
  component: ThreadSidebar,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 620 },
  render: (args) => (
    <Frame>
      <ThreadSidebar {...args} />
    </Frame>
  ),
  args: {
    threads: THREADS,
    items: ITEMS,
    openId: null,
    zoom: 1,
    agents: AGENTS,
    onJump: fn(),
    onClose: fn(),
    onReply: fn(async () => true),
    onResolve: fn(),
    onReopen: fn(),
  },
} satisfies Meta<typeof ThreadSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each thread says where its run is: none yet, queued, working, asking permission, failed. */
export const States: Story = {
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByText(/Queued/)).toBeVisible();
    await expect(sidebar.getByText(/Agent working/)).toBeVisible();
    await expect(sidebar.getByText(/Needs approval/)).toBeVisible();
    await expect(sidebar.getByText(/Agent failed/)).toBeVisible();
    // The permission request waits on the user, like an agent's reply would.
    await expect(sidebar.getByRole('radio', { name: 'Waiting on me: 1' })).toBeVisible();
    // Threads with a run in progress show its mark in place of the Ask button.
    await expect(sidebar.getAllByRole('button', { name: /^Ask agent/ })).toHaveLength(1);
  },
};

/** A thread without a run: the button beside Resolve sends it to the agent. */
export const AskAgent: Story = {
  play: async ({ canvasElement }) => {
    const ask = light(canvasElement).getByRole('button', { name: /^Ask agent/ });
    // Like Resolve, it shows when the thread is pointed at or has focus.
    ask.focus();
    await userEvent.click(ask);
    await expect(AGENTS.ask).toHaveBeenCalledWith(['t-idle']);
  },
};

/** Open, a working thread says what the agent is doing and can be stopped. */
export const Working: Story = {
  args: { openId: 't-working' },
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByText('Edit src/stories/Button.tsx')).toBeVisible();
    await userEvent.click(sidebar.getByRole('button', { name: 'Stop' }));
    await expect(AGENTS.stop).toHaveBeenCalledWith(RUNS[1]);
  },
};

/** The agent asks before it acts: the thread shows what for, with the agent's own choices. */
export const NeedsApproval: Story = {
  args: { openId: 't-asking' },
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByText('Run `pnpm test`')).toBeVisible();
    await userEvent.click(sidebar.getByRole('button', { name: 'Allow' }));
    await expect(AGENTS.answer).toHaveBeenCalledWith(RUNS[2], 'allow');
  },
};

/** A failed run says why and offers to send the thread again. */
export const Failed: Story = {
  args: { openId: 't-failed' },
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByText(/could not finish/)).toBeVisible();
    await userEvent.click(sidebar.getByRole('button', { name: 'Try again' }));
    await expect(AGENTS.ask).toHaveBeenCalledWith(['t-failed']);
  },
};

/** Nothing running: one button sends every thread that waits on the agent. */
export const SendAll: Story = {
  args: { agents: { ...AGENTS, runs: [], runOf: () => undefined } },
  play: async ({ canvasElement }) => {
    await userEvent.click(light(canvasElement).getByRole('button', { name: 'Send 5 to Claude' }));
    // Several threads are sent only once confirmed.
    await expect(AGENTS.ask).not.toHaveBeenCalled();
    await userEvent.click(light(canvasElement).getByRole('button', { name: 'Send' }));
    await expect(AGENTS.ask).toHaveBeenCalledWith(['t-idle', 't-queued', 't-working', 't-asking', 't-failed']);
  },
};

/** While the agent works, the bar counts what it has, and everything can be stopped. */
export const WorkingSummary: Story = {
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByRole('status')).toHaveTextContent('1 working · 1 to approve · 1 queued');
    await userEvent.click(sidebar.getByRole('button', { name: 'Send 2 more to Claude' }));
    await userEvent.click(sidebar.getByRole('button', { name: 'Send' }));
    await expect(AGENTS.ask).toHaveBeenCalledWith(['t-idle', 't-failed']);
    await userEvent.click(sidebar.getByRole('button', { name: 'Stop all' }));
    await expect(AGENTS.stopAll).toHaveBeenCalled();
  },
};

/** Nothing to send: the bar still says who threads go to. */
export const NothingToSend: Story = {
  args: { threads: [], agents: { ...AGENTS, runs: [], runOf: () => undefined } },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-colab-agent-name]')).toHaveTextContent('Claude');
  },
};

/** Chats: every thread the agent was sent, the one going on open with what the agent said and did. */
export const Chats: Story = {
  play: async ({ canvasElement, args }) => {
    const sidebar = light(canvasElement);
    await userEvent.click(sidebar.getByRole('button', { name: 'Agent chats: 4' }));
    const chats = within(sidebar.getByRole('list', { name: 'Agent chats' }));
    await expect(chats.getAllByRole('listitem').length).toBeGreaterThanOrEqual(4);
    await expect(await chats.findByText('Read src/stories/Button.stories.ts')).toBeVisible();
    await userEvent.click(chats.getByRole('button', { name: 'Open thread' }));
    await expect(args.onJump).toHaveBeenCalledWith('t-working');
  },
};

/** In the open thread, a line opens its chat with the agent. */
export const ThreadActivity: Story = {
  args: { openId: 't-failed' },
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await userEvent.click(sidebar.getByRole('button', { name: 'Show agent activity' }));
    await expect(await sidebar.findByText('Sent the thread to Claude')).toBeVisible();
  },
};

/** A project with several agents: the menu says which one threads go to, and this browser remembers. */
export const PickAgent: Story = {
  args: { agents: SEVERAL },
  play: async ({ canvasElement }) => {
    const sidebar = light(canvasElement);
    await expect(sidebar.getByRole('button', { name: 'Send 5 to Claude' })).toBeVisible();
    await userEvent.selectOptions(sidebar.getByRole('combobox', { name: 'Agent to send threads to' }), 'Codex CLI');
    await expect(SEVERAL.choose).toHaveBeenCalledWith('codex');
  },
};

/** Threads sent together (`agentChats: 'shared'`): one chat, which names each of its threads. */
export const SharedChat: Story = {
  args: {
    agents: {
      ...AGENTS,
      together: true,
      runs: TOGETHER,
      runOf: (threadId: string) => TOGETHER.find((entry) => entry.threadId === threadId),
      transcript: async () => TRANSCRIPTS['chat-t-working']!,
    },
  },
  play: async ({ canvasElement, args }) => {
    const sidebar = light(canvasElement);
    await userEvent.click(sidebar.getByRole('button', { name: 'Agent chats: 1' }));
    const chats = within(sidebar.getByRole('list', { name: 'Agent chats' }));
    await expect(chats.getByText(/^3 threads:/)).toBeVisible();
    await userEvent.click(chats.getByRole('button', { name: 'Open “Use the dark theme here.”' }));
    await expect(args.onJump).toHaveBeenCalledWith('t-queued');
  },
};

function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function at(seconds: number): string {
  return new Date(Date.now() - seconds * 1000).toISOString();
}

function thread(id: string, body: string, minutes: number): Thread {
  return {
    id,
    author: 'user',
    body,
    status: 'open',
    anchor: { type: 'story', itemId: 'item-button', storyId: 'example-button--primary' },
    createdAt: ago(minutes),
    replies: [],
  };
}

function run(threadId: string, patch: Partial<AgentRun>): AgentRun {
  return {
    id: `run-${threadId}`,
    chatId: `chat-${threadId}`,
    collectionId: 'review',
    threadId,
    agentId: 'claude',
    state: 'queued',
    createdAt: ago(5),
    ...patch,
  };
}

function light(canvasElement: HTMLElement): ReturnType<typeof within> {
  return within(canvasElement.querySelector<HTMLElement>('[data-colab-thread-sidebar]')!);
}
