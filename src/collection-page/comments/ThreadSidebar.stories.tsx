import React, { useState } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import { type Anchor, type Author, MAX_MESSAGE_LENGTH, type StoryItem, type Thread } from '../../collection-file';
import type { AgentInboxView } from '../../agent-inbox';
import type { ColabLink } from '../../colab-links';
import { withLightAndDark } from '../../stories-support';
import { AgentInboxContext } from './AgentBar';
import { LONG_AGENT_REPLY, LONG_DRAFT, LONG_URL, LONG_USER_COMMENT, URL_COMMENT } from './long-comment-text';
import { LinkProvider, commentLabel } from './MessageText';
import { ImagesIn } from './message-images';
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
  replies: Thread['replies'] = [],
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
  thread(
    't-collection',
    { type: 'collection' },
    'agent',
    'I grouped the checkout stories here. Anything missing?',
    180,
  ),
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
    'This story was removed from the collection; keeping the note for later.',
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

/** Threads whose messages are 3–4 paragraphs of review, from you and from the agent, and a long URL. */
const longThreads: Thread[] = [
  thread(
    't-long-user',
    { type: 'story', itemId: 'item-page', storyId: 'example-page--logged-out' },
    'user',
    LONG_USER_COMMENT,
    240,
    [message('long-r1', 'agent', LONG_AGENT_REPLY, 60)],
  ),
  thread('t-long-agent', logIn, 'agent', LONG_AGENT_REPLY, 200, [message('long-r2', 'user', LONG_DRAFT, 30)]),
  thread(
    't-long-url',
    { type: 'story', itemId: 'item-button', storyId: 'example-button--primary' },
    'user',
    LONG_URL,
    100,
    [message('long-r3', 'agent', URL_COMMENT, 20)],
  ),
];

const sidebars = (canvasElement: HTMLElement) => [
  ...canvasElement.querySelectorAll<HTMLElement>('[data-colab-thread-sidebar]'),
];

/** Even a very long message flows in the one list, with the composer reachable. */
async function expectLongConversation(canvasElement: HTMLElement) {
  for (const sidebar of sidebars(canvasElement)) {
    const pane = sidebar.querySelector<HTMLElement>('[data-colab-thread-messages]')!;
    const list = sidebar.querySelector<HTMLElement>('[data-colab-thread-list]')!;
    await waitFor(() => expect(list.scrollHeight).toBeGreaterThan(list.clientHeight));
    for (const body of sidebar.querySelectorAll<HTMLElement>(
      '[data-colab-message] p, [data-colab-thread] [data-colab-thread-excerpt]',
    )) {
      await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);
      await expect(body.scrollHeight).toBeLessThanOrEqual(body.clientHeight + 1);
    }
    await expect(pane.scrollHeight).toBeLessThanOrEqual(pane.clientHeight + 1);
  }
}

const Frame = styled.div({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  justifyContent: 'center',
  '& > aside': { maxWidth: '100%' },
});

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
        onEdit={async (id, messageId, body) => {
          if (!(await props.onEdit?.(id, messageId, body))) return false;
          const change = { body, editedAt: ago(0) };
          update(id, (entry) =>
            messageId === id
              ? { ...entry, ...change }
              : { ...entry, replies: entry.replies.map((r) => (r.id === messageId ? { ...r, ...change } : r)) },
          );
          return true;
        }}
        onDelete={async (id, messageId) => {
          if (!(await props.onDelete?.(id, messageId))) return false;
          if (messageId === id) setThreads((list) => list.filter((entry) => entry.id !== id));
          else update(id, (entry) => ({ ...entry, replies: entry.replies.filter((r) => r.id !== messageId) }));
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
    onEdit: fn(async () => true),
    onDelete: fn(async () => true),
    onResolve: fn(),
    onReopen: fn(),
  },
} satisfies Meta<typeof ThreadSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A collection without threads: how to start one. */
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
    await expect(groups).toEqual(['collection', 'item-button', 'item-header', 'removed']);
    await userEvent.click(sidebar.getByRole('radio', { name: 'Waiting on me: 3' }));
    await expect(light!.querySelectorAll('[data-colab-thread-row]')).toHaveLength(3);
    await userEvent.click(sidebar.getByRole('radio', { name: 'Resolved: 1' }));
    await expect(light!.querySelector('[data-colab-thread-row]')).toHaveAttribute('data-colab-thread-row', 't-header');
    await userEvent.click(sidebar.getByRole('radio', { name: 'Open: 4' }));
    await userEvent.click(light!.querySelector<HTMLElement>('[data-colab-thread-row="t-logout"]')!);
    await expect(args.onJump).toHaveBeenCalledWith('t-logout');
    await waitFor(() => expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(3));
    const row = light!.querySelector<HTMLElement>('[data-colab-thread-row="t-logout"]')!;
    await expect(row).toHaveFocus();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await expect(light!.querySelectorAll('[data-colab-thread-row]')).toHaveLength(4);
    await userEvent.type(sidebar.getByRole('textbox'), 'Keep jk');
    await userEvent.click(sidebar.getByRole('button', { name: 'Next comment' }));
    const last = light!.querySelector('[data-colab-thread-row="t-removed"]');
    await expect(last).toHaveFocus();
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar.getByRole('textbox')).toHaveValue('');
    await userEvent.keyboard('j');
    await expect(last).toHaveFocus();
    await userEvent.keyboard('k');
    await expect(row).toHaveFocus();
    await expect(sidebar.getByRole('textbox')).toHaveValue('Keep jk');
    await userEvent.keyboard('{Escape}');
    await expect(row).toHaveFocus();
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await userEvent.keyboard('{Enter}');
    await expect(sidebar.getByRole('textbox')).toHaveValue('Keep jk');
    await userEvent.click(row);
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(args.onReply).not.toHaveBeenCalled();
    await expect(args.onResolve).not.toHaveBeenCalled();
  },
};

export const InlineThreads: Story = {
  parameters: { paneHeight: 720 },
  args: {
    openId: 't-collection',
    threads: [
      {
        ...populated[0]!,
        replies: [
          message('check-payment', 'user', 'Can we include the failed payment state?', 160),
          message('retry', 'agent', 'Added the declined card and retry flows.', 145),
          message('address', 'user', 'Does retry keep the billing address?', 110),
          message('confirm', 'agent', 'Yes, only the card details reset.', 90),
          message('narrow', 'user', 'Please check the narrow layout too.', 64),
          message('result', 'agent', 'The error now wraps above the retry button at 320 px.', 48),
        ],
      },
      ...populated.slice(1),
    ],
  },
};
export const ReadOnly: Story = { args: { readOnly: true, openId: 't-logout' } };

/** A thread whose element can no longer be identified: the row says so, and the open thread offers Re-pin. */
export const Detached: Story = {
  args: {
    openId: 't-logout',
    matches: new Map([['t-logout', { state: 'missing' as const }]]),
    onRepin: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await expect(ui.getAllByText(/Not found in its story/).length).toBeGreaterThan(0);
    await userEvent.click(ui.getByRole('button', { name: 'Re-pin' }));
    await expect(args.onRepin).toHaveBeenCalledWith('t-logout');
  },
};

/** While re-pinning: what to do, and Cancel. The thread's Re-pin is not offered again. */
export const Repinning: Story = {
  args: {
    openId: 't-logout',
    matches: new Map([['t-logout', { state: 'missing' as const }]]),
    onRepin: fn(),
    repinning: 't-logout',
    onCancelRepin: fn(),
  },
  play: async ({ canvasElement, args }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await expect(ui.queryByRole('button', { name: 'Re-pin' })).toBeNull();
    await userEvent.click(ui.getByRole('button', { name: 'Cancel' }));
    await expect(args.onCancelRepin).toHaveBeenCalled();
  },
};

/** A conversation open, with Resolve, the agent's messages set apart, and the reply box. */
export const Conversation: Story = { args: { openId: 't-logout' } };

/** A comment's buttons show while its thread is pointed at or has focus. */
const pressOwn = async (pane: HTMLElement, name: string) => {
  const button = within(pane).getByRole('button', { name });
  button.focus();
  await userEvent.click(button);
};

const HERE = new URL('./', document.baseURI).href;
const board = (query: string) => `${HERE}?path=/story/colab-collection-board--collection${query}`;
const linkActions = {
  describe: (link: ColabLink) => {
    if (link.threadId === 't-gone') return { label: 'Deleted comment', missing: true };
    if (link.threadId) return { label: commentLabel('Header height jumps between logged in and out.') };
    if (link.sectionId) return { label: 'Checkout' };
    return { label: 'Button / Primary' };
  },
  open: fn(),
};

/** Links to a comment, a frame, a section and another site, in the first comment and in a reply. */
export const Links: Story = {
  args: {
    openId: 't-links',
    linkTo: (id) => board(`&thread=${id}`),
    threads: [
      thread(
        't-links',
        logIn,
        'user',
        `Same problem as ${board('&thread=t-header')}. Compare ${board('&frame=item-button')} in ${board('&section=s1')}.`,
        90,
        [message('l1', 'agent', `See https://example.com/spec, and ${board('&thread=t-gone')}`, 60)],
      ),
    ],
  },
  render: (args) => (
    <LinkProvider value={linkActions}>
      <Stateful {...args} />
    </LinkProvider>
  ),
  play: async ({ canvasElement }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await userEvent.click(ui.getByRole('link', { name: /Header height/ }));
    await expect(linkActions.open).toHaveBeenCalledWith(expect.objectContaining({ threadId: 't-header' }));
    await expect(ui.getByRole('link', { name: 'Checkout' })).toHaveAttribute('href', board('&section=s1'));
    await expect(ui.getByRole('link', { name: 'https://example.com/spec' })).toHaveAttribute('target', '_blank');
    // Links can't be in the row, which is a button.
    await expect(light!.querySelector('[data-colab-thread-row] a')).toBeNull();
  },
};

/** Code, a code block and a quote. Collapsed, a thread shows the start of its words. */
export const Formatting: Story = {
  args: {
    openId: 't-format',
    threads: [
      thread(
        't-format',
        logIn,
        'user',
        'Use `gap: 8px` here, as in `Card`:\n```css\n.actions {\n  gap: 8px;\n}\n```',
        90,
        [
          message(
            'f1',
            'agent',
            '> Use `gap: 8px` here\n\nDone. The buttons now sit closer together, and `.actions` wraps on a phone.',
            60,
          ),
        ],
      ),
      thread('t-quote', logIn, 'user', '> It wraps on a phone\n\nIt should not wrap in `compact` mode.', 30),
    ],
  },
  play: async ({ canvasElement }) => {
    for (const pane of sidebars(canvasElement)) {
      const open = pane.querySelector<HTMLElement>('[data-colab-thread="t-format"]')!;
      await expect(open.querySelector('[data-colab-code="block"]')).toHaveTextContent('.actions { gap: 8px; }');
      await expect(within(open).getByRole('blockquote')).toHaveTextContent('Use gap: 8px here');
      // The row is a button: what can be selected or scrolled is under it.
      await expect(pane.querySelector('[data-colab-thread-row] [data-colab-code="block"]')).toBeNull();
      await expect(pane.querySelector('[data-colab-thread-row="t-quote"]')).toHaveAccessibleName(
        /It wraps on a phone It should not wrap in compact mode/,
      );
    }
  },
};

/** The user's own comment being changed in place. Only their messages have Edit and Delete. */
export const EditComment: Story = {
  args: { openId: 't-logout' },
  play: async ({ canvasElement, args }) => {
    for (const pane of sidebars(canvasElement)) {
      const ui = within(pane);
      await expect(ui.getAllByRole('button', { name: 'Edit reply' })).toHaveLength(1);
      await pressOwn(pane, 'Edit comment');
      const box = ui.getByRole('textbox', { name: 'Edit comment' });
      await expect(box).toHaveFocus();
      await userEvent.type(box, ' Like Cancel is.');
    }
    await expect(args.onEdit).not.toHaveBeenCalled();
  },
};

/** Enter saves the change, marks the comment as edited and goes back to its Edit button; Escape drops it. */
export const SaveEdit: Story = {
  args: { openId: 't-logout' },
  play: async ({ canvasElement, args }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await pressOwn(light!, 'Edit comment');
    await userEvent.type(ui.getByRole('textbox', { name: 'Edit comment' }), ' Dropped.{Escape}');
    await expect(ui.queryByText(/Dropped/)).toBeNull();
    await expect(ui.getByRole('button', { name: 'Edit comment' })).toHaveFocus();
    await expect(light!.querySelector('[data-colab-thread="t-logout"]')).not.toBeNull();

    await pressOwn(light!, 'Edit comment');
    const box = ui.getByRole('textbox', { name: 'Edit comment' });
    await userEvent.clear(box);
    await expect(ui.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(box, 'Log out is a secondary button.{Enter}');
    await waitFor(() => expect(ui.getByText('(edited)')).toBeVisible());
    await expect(args.onEdit).toHaveBeenCalledWith('t-logout', 't-logout', 'Log out is a secondary button.');
    await expect(ui.getByText('Log out is a secondary button.')).toBeVisible();
    await waitFor(() => expect(ui.getByRole('button', { name: 'Edit comment' })).toHaveFocus());
  },
};

/** A change that was not saved says so and keeps the text. */
export const EditFails: Story = {
  args: {
    openId: 't-logout',
    onEdit: fn(async () => {
      throw new Error("Couldn't save the change: The dev server is not answering");
    }),
  },
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await pressOwn(light!, 'Edit comment');
    await userEvent.type(ui.getByRole('textbox', { name: 'Edit comment' }), ' More.{Enter}');
    await waitFor(() => expect(ui.getByText(/not answering/)).toBeVisible());
    await expect(ui.getByRole('textbox', { name: 'Edit comment' })).toHaveValue(
      'Log out should be a secondary button. More.',
    );
  },
};

/** Deleting the first comment deletes the thread, so it says how many replies go with it. */
export const DeleteComment: Story = {
  args: { openId: 't-logout' },
  play: async ({ canvasElement, args }) => {
    const [light, dark] = sidebars(canvasElement);
    await pressOwn(dark!, 'Delete comment');
    const ui = within(light!);
    await pressOwn(light!, 'Delete comment');
    const question = within(ui.getByRole('group', { name: /^Delete this comment and its/ }));
    await expect(question.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await expect(args.onDelete).not.toHaveBeenCalled();
  },
};

/** Confirmed, a reply goes and its thread stays; the first comment takes the thread with it. */
export const DeleteConfirmed: Story = {
  args: { openId: 't-logout' },
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement, args }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    await userEvent.type(ui.getByRole('textbox', { name: 'Reply' }), 'Never mind.{Enter}');
    await waitFor(() => expect(ui.getAllByRole('button', { name: 'Delete reply' })).toHaveLength(2));
    await userEvent.click(ui.getAllByRole('button', { name: 'Delete reply' })[1]!);
    await userEvent.click(ui.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(ui.queryByText('Never mind.')).toBeNull());
    await pressOwn(light!, 'Delete comment');
    await userEvent.click(ui.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(light!.querySelector('[data-thread-id="t-logout"]')).toBeNull());
    await expect(args.onDelete).toHaveBeenCalledTimes(2);
  },
};

const drawing = (width: number, height: number, colour: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${colour}"/><rect x="24" y="24" width="${width / 2}" height="20" rx="4" fill="#fff"/><rect x="24" y="64" width="${width / 3}" height="12" rx="4" fill="#fff" opacity=".6"/></svg>`;
const drawings = [
  { file: `${'a'.repeat(20)}.png`, width: 640, height: 400, name: 'mockup.png', colour: '#1f6feb' },
  { file: `${'b'.repeat(20)}.png`, width: 320, height: 640, name: 'mobile.png', colour: '#0a7d5a' },
];
const [wide, tall] = drawings.map(({ file, width, height, name }) => ({ file, width, height, name }));

/** Images in a comment and in a reply without words, and one whose file is gone. */
export const WithImages: Story = {
  args: {
    openId: 't-images',
    threads: [
      {
        ...thread('t-images', logIn, 'user', 'Can it look more like this?', 40, [
          { ...message('image-r1', 'user', '[image]', 30), images: [tall!] },
          { ...message('image-r2', 'user', 'And this one.', 20), images: [{ ...wide!, name: 'lost.png' }] },
        ]),
        images: [wide!],
      },
      { ...thread('t-image-only', logIn, 'user', '[image]', 90), images: [wide!, tall!] },
    ],
  },
  parameters: { paneHeight: 900 },
  render: (args) => (
    <ImagesIn
      collectionId="story"
      urlOf={({ file, name }) => {
        const found = name !== 'lost.png' && drawings.find((entry) => entry.file === file);
        return found
          ? `data:image/svg+xml,${encodeURIComponent(drawing(found.width, found.height, found.colour))}`
          : 'data:image/png;base64,';
      }}
    >
      <Stateful {...args} />
    </ImagesIn>
  ),
  play: async ({ canvasElement }) => {
    for (const sidebar of sidebars(canvasElement)) {
      const ui = within(sidebar);
      await waitFor(() => expect(ui.getByText('lost.png (file not found)')).toBeVisible());
      await expect(ui.getAllByRole('img', { name: /mockup|mobile/ })).toHaveLength(2);
      await expect(ui.queryByText('[image]')).toBeNull();
      // Every image stays inside its thread's card.
      const card = sidebar.querySelector('[data-colab-thread="t-images"]')!.getBoundingClientRect();
      for (const image of ui.getAllByRole('img', { name: /mockup|mobile/ }))
        await expect(image.getBoundingClientRect().bottom).toBeLessThan(card.bottom);
    }
  },
};

/** An image waiting in the reply box: it can be sent without words. */
export const ReplyWithImage: Story = {
  args: { openId: 't-logout' },
  play: async ({ canvasElement, args }) => {
    const canvas = new OffscreenCanvas(120, 80);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#1f6feb';
    context.fillRect(0, 0, 120, 80);
    const file = new File([await canvas.convertToBlob()], 'mockup.png', { type: 'image/png' });
    for (const sidebar of sidebars(canvasElement)) {
      const ui = within(sidebar);
      await expect(ui.getByRole('button', { name: 'Reply' })).toBeDisabled();
      await userEvent.upload(sidebar.querySelector<HTMLInputElement>('input[type="file"]')!, file);
      await waitFor(() => expect(ui.getByRole('button', { name: 'Remove mockup.png' })).toBeVisible());
      await expect(ui.getByRole('button', { name: 'Reply' })).toBeEnabled();
    }
    await expect(args.onReply).not.toHaveBeenCalled();
  },
};

/** Sending with the button returns focus to the thread. */
export const SendWithButton: Story = {
  args: { openId: 't-logout' },
  // Looks like `Conversation`; only the focus matters.
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement, args }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    const box = ui.getByRole('textbox', { name: 'Reply' });
    const row = ui.getByRole('button', { name: /Log out should be/ });
    await userEvent.type(box, 'Looks right now.');
    await userEvent.click(ui.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(ui.getByText('Looks right now.')).toBeVisible());
    await expect(args.onReply).toHaveBeenCalledTimes(1);
    await expect(box).toHaveValue('');
    await expect(row).toHaveFocus();
  },
};

/** Larger histories can be expanded and folded without leaving the list. */
export const LongThread: Story = {
  args: { threads: [long, ...populated], openId: 't-long' },
  play: async ({ canvasElement }) => {
    const [light] = sidebars(canvasElement);
    const ui = within(light!);
    const toggle = ui.getByRole('button', { name: 'Show 36 earlier replies' });
    await expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(4);
    await expect(ui.getByText(/^Message 40:/)).toBeVisible();
    await userEvent.click(toggle);
    await expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(40);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    await expect(light!.querySelectorAll('[data-colab-message]')).toHaveLength(4);
    await expect(toggle).toHaveFocus();
  },
};

/** Threads whose first message is 3–4 paragraphs or one long URL: each row shows two lines of it. */
export const LongFirstComments: Story = {
  args: { threads: longThreads },
  parameters: { paneHeight: 600 },
  play: async ({ canvasElement }) => {
    for (const sidebar of sidebars(canvasElement)) {
      for (const id of ['t-long-user', 't-long-agent', 't-long-url']) {
        const row = sidebar.querySelector<HTMLElement>(`[data-colab-thread-row="${id}"]`)!;
        const excerpt = row.querySelector<HTMLElement>('[data-colab-thread-excerpt]')!;
        const lineHeight = parseFloat(getComputedStyle(excerpt).lineHeight);
        await expect(Math.round(excerpt.getBoundingClientRect().height / lineHeight)).toBe(2);
        await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
        await expect(row.getAttribute('aria-label')!.length).toBeLessThan(300);
      }
    }
  },
};

/** Your long review comment and the agent's long answer: the list provides the only scroll area. */
export const LongConversation: Story = {
  args: { threads: longThreads, openId: 't-long-user' },
  play: async ({ canvasElement }) => expectLongConversation(canvasElement),
};

/** The agent's long question and your long answer. */
export const LongConversationFromAgent: Story = {
  args: { threads: longThreads, openId: 't-long-agent' },
  play: async ({ canvasElement }) => expectLongConversation(canvasElement),
};

/** A 500-character URL with no break in it, as the first message and inside a reply: it wraps. */
export const LongUrl: Story = {
  args: { threads: longThreads, openId: 't-long-url' },
  play: async ({ canvasElement }) => {
    for (const sidebar of sidebars(canvasElement)) {
      const pane = sidebar.querySelector<HTMLElement>('[data-colab-thread-messages]')!;
      for (const body of pane.querySelectorAll<HTMLElement>('[data-colab-message] p')) {
        await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
      }
      await expect(sidebar.scrollWidth).toBeLessThanOrEqual(sidebar.clientWidth);
    }
  },
};

/**
 * The reply box holding a three-paragraph answer to the agent: it grows to six lines, then scrolls;
 * Reply stays in view.
 */
export const LongReplyDraft: Story = {
  args: { threads: longThreads, openId: 't-long-user' },
  play: async ({ canvasElement }) => {
    for (const sidebar of sidebars(canvasElement)) {
      const box = sidebar.querySelector<HTMLElement>('[data-colab-reply-box]')!;
      const field = within(box).getByRole('textbox');
      await userEvent.click(field);
      await userEvent.paste(LONG_DRAFT);
      await waitFor(() => expect(field.scrollHeight).toBeGreaterThan(field.clientHeight));
      const button = within(box).getByRole('button', { name: 'Reply' });
      await expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(sidebar.getBoundingClientRect().bottom);
      field.scrollTop = 0;
      field.blur();
    }
  },
};

/**
 * A reply past the 10,000-character limit: the box says by how much, and Reply is off, for a press and
 * for Ctrl+Enter. The text is kept, and the message and the button stay inside the box.
 */
export const ReplyOverLimit: Story = {
  args: { threads: longThreads, openId: 't-long-user' },
  play: async ({ canvasElement, args }) => {
    for (const sidebar of sidebars(canvasElement)) {
      const box = sidebar.querySelector<HTMLElement>('[data-colab-reply-box]')!;
      const field = within(box).getByRole<HTMLTextAreaElement>('textbox');
      const draft = 'y'.repeat(MAX_MESSAGE_LENGTH + 50);
      await userEvent.click(field);
      await userEvent.paste(draft);
      const message = await within(box).findByText('50 characters over the 10,000 limit');
      const button = within(box).getByRole<HTMLButtonElement>('button', { name: 'Reply' });
      await expect(button.disabled || button.getAttribute('aria-disabled') === 'true').toBe(true);
      await userEvent.keyboard('{Control>}{Enter}{/Control}');
      button.click();
      await expect(field.value).toBe(draft);
      const area = box.getBoundingClientRect();
      for (const element of [message, button]) {
        const inner = element.getBoundingClientRect();
        await expect(inner.left >= area.left && inner.right <= area.right + 1).toBe(true);
        await expect(inner.top >= area.top && inner.bottom <= area.bottom + 1).toBe(true);
      }
      field.scrollTop = 0;
      field.blur();
    }
    await expect(args.onReply).not.toHaveBeenCalled();
  },
};

/** An inbox whose state is given: pressing Batch and Send changes nothing by itself. */
const inboxOf = (state: Partial<AgentInboxView>) => {
  const view: AgentInboxView = { agent: 'listening', batching: false, held: 0, threads: {}, ...state };
  return { getState: () => view, subscribe: () => () => {}, send: fn(), setBatching: fn(), flush: fn() };
};
function withInbox(inbox: ReturnType<typeof inboxOf>) {
  return function WithInbox(args: ThreadSidebarProps) {
    return (
      <AgentInboxContext.Provider value={inbox}>
        <Stateful {...args} />
      </AgentInboxContext.Provider>
    );
  };
}

/** An agent gets each comment as it is sent: the last reply on "Log out" has been picked up. */
export const AgentListening: Story = {
  args: { collectionId: 'review' },
  render: withInbox(inboxOf({ agent: 'working', threads: { 'review/t-logout': 'picked-up' } })),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Agent working')).toHaveLength(2);
    await expect(page.getAllByText(/Picked up/)).toHaveLength(2);
  },
};

const batch = inboxOf({ batching: true, held: 3, threads: { 'review/t-logout': 'held' } });
/** Comments held back, to send together. */
export const Batching: Story = {
  args: { collectionId: 'review' },
  render: withInbox(batch),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(page.getAllByRole('button', { name: 'Send 3' })[0]!);
    await expect(batch.flush).toHaveBeenCalled();
    await userEvent.click(page.getAllByRole('switch', { name: 'Batch' })[0]!);
    await expect(batch.setBatching).toHaveBeenCalledWith(false);
  },
};

/** Nobody listens: the comment waits. The last one could not be sent. */
export const NoAgentListening: Story = {
  args: { collectionId: 'review' },
  render: withInbox(
    inboxOf({
      agent: 'away',
      threads: { 'review/t-logout': 'sent' },
      error: 'Your comment is saved, but was not sent to the agent.',
    }),
  ),
};
