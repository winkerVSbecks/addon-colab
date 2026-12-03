import React, { useState } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import type { Anchor, Author, StoryItem, Thread } from '../../canvas-file';
import { withLightAndDark } from '../../stories-support';
import { ThreadSidebar, type ThreadSidebarProps } from './ThreadSidebar';

const items: StoryItem[] = [
  { id: 'item-button', storyId: 'example-button--primary' },
  { id: 'item-header', storyId: 'example-header--logged-in' },
  { id: 'item-page', storyId: 'example-page--logged-out' },
];

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function message(id: string, author: Author, body: string, minutesAgo: number) {
  return { id, author, body, createdAt: ago(minutesAgo) };
}

function thread(
  id: string,
  anchor: Anchor,
  author: Author,
  body: string,
  minutesAgo: number,
  replies: ReturnType<typeof message>[] = [],
  resolved = false,
): Thread {
  return {
    id,
    author,
    body,
    anchor,
    status: resolved ? 'resolved' : 'open',
    createdAt: ago(minutesAgo),
    ...(resolved ? { resolvedAt: ago(1) } : {}),
    replies,
  };
}

const logIn: Anchor = {
  type: 'element',
  itemId: 'item-header',
  target: {
    storyId: 'example-header--logged-in',
    title: 'Example/Header',
    importPath: './src/stories/Header.stories.ts',
    selector: 'button',
    html: '<button>Log out</button>',
    text: 'Log out',
    role: 'button',
    name: 'Log out',
  },
};

const populated: Thread[] = [
  thread('t-canvas', { type: 'canvas' }, 'agent', 'I grouped the checkout stories here. Anything missing?', 180),
  thread(
    't-button',
    { type: 'story', itemId: 'item-button', storyId: 'example-button--primary' },
    'user',
    'The primary button looks too saturated in dark mode.',
    120,
    [message('r1', 'agent', 'Toned it down to the 600 shade. Can you check again?', 30)],
  ),
  thread('t-logout', logIn, 'user', 'Log out should be a secondary button.', 90, [
    message('r2', 'agent', 'Done, it now uses the secondary variant.', 60),
    message('r3', 'user', 'Thanks! Also check the spacing next to the avatar.', 45),
  ]),
  thread(
    't-header',
    { type: 'story', itemId: 'item-header', storyId: 'example-header--logged-in' },
    'user',
    'Header height jumps between logged in and out.',
    300,
    [],
    true,
  ),
  thread(
    't-removed',
    { type: 'story', itemId: 'item-gone', storyId: 'example-page--logged-in' },
    'agent',
    'This story was removed from the canvas; keeping the note for later.',
    600,
  ),
];

const long: Thread = thread(
  't-long',
  logIn,
  'user',
  'Message 1: the Log out button wraps at small widths.',
  200,
  Array.from({ length: 39 }, (_, index) =>
    message(
      `long-${index + 2}`,
      index % 2 === 0 ? 'agent' : 'user',
      `Message ${index + 2}: ${index % 2 === 0 ? 'Tried another fix; take a look.' : 'Still wraps on the tablet viewport, see the screenshot in the PR.'}`,
      199 - index * 4,
    ),
  ),
);

const Frame = styled.div({ position: 'absolute', inset: 0, display: 'flex', justifyContent: 'flex-end' });

/** The sidebar with its state (open thread, replies) kept in the story, as the page keeps it. */
function Stateful(props: ThreadSidebarProps) {
  const [threads, setThreads] = useState(props.threads);
  const [openId, setOpenId] = useState(props.openId);
  const update = (id: string, change: (thread: Thread) => Thread) =>
    setThreads((list) => list.map((entry) => (entry.id === id ? change(entry) : entry)));
  return (
    <Frame>
      <ThreadSidebar
        {...props}
        threads={threads}
        openId={openId}
        onJump={(id) => {
          props.onJump(id);
          setOpenId(id);
        }}
        onClose={() => {
          props.onClose();
          setOpenId(null);
        }}
        onReply={async (id, body) => {
          await props.onReply(id, body);
          update(id, (entry) => ({
            ...entry,
            replies: [...entry.replies, message(`new-${entry.replies.length}`, 'user', body, 0)],
          }));
          return true;
        }}
        onResolve={(id) => {
          void props.onResolve(id);
          update(id, (entry) => ({ ...entry, status: 'resolved', resolvedAt: ago(0) }));
        }}
        onReopen={(id) => {
          void props.onReopen(id);
          update(id, (entry) => {
            const reopened = { ...entry, status: 'open' as const };
            delete reopened.resolvedAt;
            return reopened;
          });
        }}
      />
    </Frame>
  );
}

const meta = {
  title: 'Addon/Thread sidebar',
  component: ThreadSidebar,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 520 },
  render: (args) => <Stateful {...args} />,
  args: {
    threads: populated,
    items,
    openId: null,
    zoom: 1,
    onJump: fn(),
    onClose: fn(),
    onReply: fn(async () => true),
    onResolve: fn(),
    onReopen: fn(),
    onCollapse: fn(),
  },
} satisfies Meta<typeof ThreadSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A canvas without threads: how to start one. */
export const Empty: Story = {
  args: { threads: [] },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('No threads yet')).toHaveLength(2);
  },
};

/** Threads grouped by where they are, open first, with counts on the filters and groups. */
export const Populated: Story = {
  play: async ({ canvasElement, args }) => {
    const [light] = canvasElement.querySelectorAll<HTMLElement>('[data-colab-thread-sidebar]');
    const sidebar = within(light!);
    await expect(sidebar.getByRole('radio', { name: 'Open: 4' })).toHaveAttribute('aria-checked', 'true');
    const groups = [...light!.querySelectorAll('[data-colab-thread-group]')].map((group) =>
      group.getAttribute('data-colab-thread-group'),
    );
    await expect(groups).toEqual(['canvas', 'item-button', 'item-header', 'removed']);
    await userEvent.click(sidebar.getByRole('radio', { name: 'Waiting on me: 3' }));
    await expect(light!.querySelectorAll('[data-colab-thread-row]')).toHaveLength(3);
    await userEvent.click(sidebar.getByRole('radio', { name: 'Resolved: 1' }));
    await expect(light!.querySelector('[data-colab-thread-row]')).toHaveAttribute('data-colab-thread-row', 't-header');
    await userEvent.click(sidebar.getByRole('radio', { name: 'Open: 4' }));
    await userEvent.click(light!.querySelector<HTMLElement>('[data-colab-thread-row="t-logout"]')!);
    await expect(args.onJump).toHaveBeenCalledWith('t-logout');
    await waitFor(() => expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(3));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(light!.querySelector('[data-colab-thread]')).toBeNull());
  },
};

/** A conversation open, with Resolve, the agent's messages set apart, and the reply box. */
export const Conversation: Story = { args: { openId: 't-logout' } };

/**
 * A 40-message thread: the messages scroll between the header and the reply box, which stays in
 * view; the latest message is shown first, and a new one scrolls into view.
 */
export const LongThread: Story = {
  args: { threads: [long, ...populated], openId: 't-long' },
  play: async ({ canvasElement }) => {
    const [light] = canvasElement.querySelectorAll<HTMLElement>('[data-colab-thread-sidebar]');
    const pane = light!.querySelector<HTMLElement>('[data-colab-thread-messages]')!;
    const box = light!.querySelector<HTMLElement>('[data-colab-reply-box]')!;
    await expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(40);
    await expect(pane.scrollHeight).toBeGreaterThan(pane.clientHeight);
    await waitFor(() => expect(pane.scrollTop + pane.clientHeight).toBeGreaterThanOrEqual(pane.scrollHeight - 1));
    const sidebarRect = light!.getBoundingClientRect();
    await expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(sidebarRect.bottom + 1);
    await userEvent.type(within(box).getByRole('textbox'), 'Message 41: fixed now.');
    await userEvent.click(within(box).getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(41));
    await waitFor(() => expect(pane.scrollTop + pane.clientHeight).toBeGreaterThanOrEqual(pane.scrollHeight - 1));
  },
};
