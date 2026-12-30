import React, { useState, useSyncExternalStore } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import {
  COLLECTION_CHANGED,
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  type CollectionOperationArgs,
  type CollectionRequest,
  encodeCollectionMessage,
} from '../channel';
import {
  type Anchor,
  type Author,
  type CollectionFile,
  type Thread,
  reopenThread,
  resolveThread,
  storyInCollection,
} from '../collection-file';
import { LONG_AGENT_REPLY, LONG_URL, LONG_USER_COMMENT } from '../collection-page/comments/long-comment-text';
import { replyDraftsFor } from '../collection-page/comments/reply-drafts';
import type { FrameSelectionAnswer } from '../frame-selection';
import { withLightAndDark } from '../stories-support';
import { CommentsPanel, type CommentsPanelProps, CommentsTitle } from './CommentsPanel';
import type { StoryMarksState } from './story-marks';
import { type ThreadRef, createStoryThreads, threadKey } from './story-threads';

const STORY = 'example-header--logged-in';
const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const message = (id: string, author: Author, body: string, minutesAgo: number) => ({
  id,
  author,
  body,
  createdAt: ago(minutesAgo),
});

const wholeStory: Anchor = { type: 'story', itemId: 'item-header', storyId: STORY };
const logOut: Anchor = {
  type: 'element',
  itemId: 'item-header',
  target: {
    storyId: STORY,
    title: 'Example/Header',
    importPath: './src/stories/Header.stories.ts',
    selector: 'button',
    html: '<button>Log out</button>',
    text: 'Log out',
    role: 'button',
    name: 'Log out',
  },
};

function thread(
  id: string,
  author: Author,
  body: string,
  minutesAgo: number,
  {
    anchor = wholeStory,
    replies = [],
    resolved = false,
  }: Partial<Pick<Thread, 'anchor' | 'replies'>> & {
    resolved?: boolean;
  } = {},
): Thread {
  return {
    ...message(id, author, body, minutesAgo),
    anchor,
    status: resolved ? 'resolved' : 'open',
    ...(resolved ? { resolvedAt: ago(1) } : {}),
    replies,
  };
}

function collection(id: string, name: string, threads: Thread[], storyIds = [STORY]): CollectionFile {
  return {
    schemaVersion: 3,
    id,
    name,
    view: 'canvas',
    createdAt: ago(5000),
    updatedAt: ago(1),
    items: storyIds.map((storyId) => ({ id: 'item-header', storyId })),
    threads,
  };
}

const checkout = collection('checkout', 'Checkout review', [
  thread('t-height', 'user', 'Header height jumps between logged in and out.', 300, { resolved: true }),
  thread('t-logout', 'user', 'Log out should be a secondary button.', 90, {
    anchor: logOut,
    replies: [message('r1', 'agent', 'Done, it now uses the secondary variant.', 60)],
  }),
  thread('t-name', 'agent', 'Should a long name wrap, or be cut with an ellipsis?', 45),
]);
const navigation = collection('navigation', 'Navigation, second pass with the new illustrations', [
  thread('t-spacing', 'user', 'The buttons need 8px between them.', 30),
]);

/** The collection channel with a server behind it that keeps the collections in memory. */
function fakeServer(initial: readonly CollectionFile[], failing: readonly string[]): ChannelLike {
  const files = new Map(initial.map((file) => [file.id, file]));
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const send = (event: string, payload: unknown) =>
    listeners.get(event)?.forEach((listener) => listener(payload as never));
  const run = (op: string, args: unknown) => {
    if (failing.includes(op)) throw new Error('The dev server is not answering');
    if (op === 'findStory')
      return { collections: [...files.values()].flatMap((file) => storyInCollection(file, STORY) ?? []) };
    const { collectionId, threadId, replyId, reply } = args as CollectionOperationArgs<'addReply'>;
    const { messageId, body } = args as CollectionOperationArgs<'editMessage'>;
    const file = files.get(collectionId)!;
    const change = (entry: Thread): Thread => {
      if (op === 'resolveThread') return resolveThread(entry);
      if (op === 'reopenThread') return reopenThread(entry);
      if (op === 'editMessage') return { ...entry, body, editedAt: ago(0) };
      return { ...entry, replies: [...entry.replies, message(replyId!, reply.author, reply.body, 0)] };
    };

    const next = {
      ...file,
      threads: (op === 'deleteMessage' && messageId === threadId
        ? file.threads.filter((entry) => entry.id !== threadId)
        : file.threads
      ).map((entry) => (entry.id === threadId ? change(entry) : entry)),
    };
    files.set(collectionId, next);
    send(
      COLLECTION_CHANGED,
      encodeCollectionMessage({ type: 'changed', id: collectionId, collection: next, source: 'store' }),
    );
    return {};
  };
  return {
    on: (event: string, listener: (payload: never) => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    off: (event: string, listener: (payload: never) => void) => listeners.get(event)?.delete(listener),
    emit: (event: string, { id, payload }: CollectionRequest) => {
      if (event !== COLLECTION_REQUEST) return;
      const { op, args } = JSON.parse(payload);
      let body: unknown;
      try {
        body = { success: true, result: run(op, args) };
      } catch (error) {
        body = { success: false, code: 'INTERNAL', error: (error as Error).message };
      }
      queueMicrotask(() => send(COLLECTION_RESPONSE, { id, payload: encodeCollectionMessage(body) }));
    },
  } as unknown as ChannelLike;
}

const Frame = styled.div({ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' });
const Tab = styled.div(({ theme }) => ({
  flex: 'none',
  padding: '10px 15px',
  fontSize: 13,
  fontWeight: 700,
  borderBottom: `1px solid ${theme.appBorderColor}`,
}));
const Body = styled.div({ flex: '1 1 auto', minHeight: 0 });

interface PanelStoryProps {
  collections: CollectionFile[];
  selected?: ThreadRef;
  readOnly?: boolean;
  composed?: boolean;
  /** Operations the server refuses. */
  failing?: string[];
  /** Where the threads' elements are on the story; without it, the panel has no marks to switch. */
  places?: StoryMarksState['places'];
  /** Starting a thread; without it, the panel has no button for it. */
  commenting?: CommentsPanelProps['commenting'];
  onOpenCollection: (target: FrameSelectionAnswer) => void;
}

/** The panel under its tab title, on a real thread store. */
function PanelStory({
  collections,
  selected,
  readOnly,
  composed,
  failing = [],
  places,
  commenting,
  onOpenCollection,
}: PanelStoryProps) {
  const [threads] = useState(() => {
    const store = createStoryThreads(fakeServer(collections, failing));
    store.showStory(STORY);
    if (selected) store.select(selected);
    return store;
  });
  const [draftsFor] = useState(() => {
    const drafts = new Map<string, ReturnType<typeof replyDraftsFor>>();
    return (id?: string) => drafts.get(id!) ?? drafts.set(id!, replyDraftsFor()).get(id!)!;
  });
  const state = useSyncExternalStore(threads.subscribe, threads.getState);
  const [show, setShow] = useState(true);
  return (
    <Frame>
      <Tab>
        <CommentsTitle collections={state.collections} />
      </Tab>
      <Body>
        <CommentsPanel
          {...threads}
          state={state}
          readOnly={readOnly}
          composed={composed}
          onOpenCollection={onOpenCollection}
          marks={places && { show, places, setShow }}
          commenting={commenting}
          draftsFor={draftsFor}
        />
      </Body>
    </Frame>
  );
}

const meta = {
  title: 'Addon/Comments panel',
  component: PanelStory,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 460 },
  args: { collections: [checkout, navigation], onOpenCollection: fn() },
} satisfies Meta<typeof PanelStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const panes = async (canvasElement: HTMLElement) => {
  await waitFor(() => expect(canvasElement.querySelectorAll('[data-colab-comments-panel="ready"]')).toHaveLength(2));
  return [...canvasElement.querySelectorAll<HTMLElement>('[data-theme]')];
};
const rowIds = (pane: HTMLElement, collectionId: string) =>
  [...pane.querySelectorAll(`[data-colab-comments-collection="${collectionId}"] [data-colab-thread-row]`)].map((row) =>
    row.getAttribute('data-colab-thread-row'),
  );

/** Threads from two collections, open before resolved, with the open count in the tab. */
export const SeveralCollections: Story = {
  play: async ({ canvasElement, args }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    await expect(light!.querySelector('[data-colab-comments-count]')).toHaveTextContent('3');
    await expect(rowIds(light!, 'checkout')).toEqual(['t-logout', 't-name', 't-height']);
    await expect(rowIds(light!, 'navigation')).toEqual(['t-spacing']);
    // With no thread open, the link goes to the story in the collection; with one open, to the thread.
    await userEvent.click(ui.getByRole('button', { name: 'Open in Checkout review' }));
    await expect(args.onOpenCollection).toHaveBeenLastCalledWith({ collectionId: 'checkout', itemId: 'item-header' });
    await userEvent.click(ui.getByRole('button', { name: /Log out should be/ }));
    await userEvent.click(ui.getByRole('button', { name: 'Open in Checkout review' }));
    await expect(args.onOpenCollection).toHaveBeenLastCalledWith({
      collectionId: 'checkout',
      itemId: null,
      threadId: 't-logout',
    });
  },
};

/** Threads with a mark on the story carry its number; one whose element is not on the page says so. */
export const Marks: Story = {
  args: {
    collections: [
      collection('checkout', 'Checkout review', [
        thread('t-logout', 'user', 'Log out should be a secondary button.', 90, { anchor: logOut }),
        thread('t-gone', 'user', 'Same for this one.', 80, { anchor: logOut }),
        thread('t-name', 'agent', 'Should a long name wrap, or be cut with an ellipsis?', 45, { anchor: logOut }),
      ]),
    ],
    places: new Map([
      [threadKey({ collectionId: 'checkout', threadId: 't-logout' }), { number: 1, found: true, dark: false }],
      [threadKey({ collectionId: 'checkout', threadId: 't-gone' }), { number: 2, found: false, dark: false }],
      [threadKey({ collectionId: 'checkout', threadId: 't-name' }), { number: 3, found: true, dark: true }],
    ]),
  },
  parameters: { paneHeight: 340 },
  play: async ({ canvasElement }) => {
    const [light, dark] = await panes(canvasElement);
    const ui = within(light!);
    // A number has its mark's colour, whichever theme Storybook has.
    for (const pane of [light!, dark!])
      await expect(
        [...pane.querySelectorAll<HTMLElement>('[data-colab-mark-number]')].map((el) => el.style.background),
      ).toEqual(['rgb(0, 113, 194)', 'rgb(76, 179, 255)']);
    const numbers = () => [...light!.querySelectorAll('[data-colab-mark-number]')].map((el) => el.textContent);
    await expect(numbers()).toEqual(['1', '3']);
    // The number is in the row's spoken label too, while its mark is there.
    await expect(ui.getByRole('button', { name: /^Thread 1\. You: Log out should be/ })).toBeVisible();
    await expect(ui.getByRole('button', { name: /^You: Same for this one.*not found on this page/ })).toBeVisible();
    const toggle = ui.getByRole('switch', { name: 'Show marks' });
    await userEvent.click(toggle);
    await expect(toggle).not.toBeChecked();
    await expect(numbers()).toEqual([]);
    await expect(ui.getByRole('button', { name: /^You: Log out should be/ })).toBeVisible();
    await expect(ui.getByText(/Not found on this page/)).toBeVisible();
    await userEvent.click(toggle);
    await expect(numbers()).toEqual(['1', '3']);
  },
};

const commenting = (): NonNullable<CommentsPanelProps['commenting']> => ({
  picking: false,
  draft: null,
  saved: null,
  toggle: fn(),
  resumeDraft: fn(),
  discardDraft: fn(),
  dismissSaved: fn(),
});

/** Picking what to comment on: the button is on, and the panel says what to do. */
export const Picking: Story = {
  args: { commenting: { ...commenting(), picking: true } },
  parameters: { paneHeight: 340 },
  play: async ({ canvasElement, args }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    await expect(ui.getByRole('switch', { name: 'New comment' })).toBeChecked();
    await expect(ui.getByRole('status')).toHaveTextContent(/^Click an element/);
    await userEvent.click(ui.getByRole('switch', { name: 'New comment' }));
    await expect(args.commenting!.toggle).toHaveBeenCalledOnce();
  },
};

/** An unsent comment from an earlier visit to the story. */
export const UnsentComment: Story = {
  args: { commenting: { ...commenting(), draft: { label: 'button “Log out” in Header › Logged In' } } },
  parameters: { paneHeight: 340 },
  play: async ({ canvasElement, args }) => {
    const [light] = await panes(canvasElement);
    await userEvent.click(within(light!).getByRole('button', { name: 'Continue' }));
    await expect(args.commenting!.resumeDraft).toHaveBeenCalledOnce();
    await userEvent.click(within(light!).getByRole('button', { name: 'Discard' }));
    await expect(args.commenting!.discardDraft).toHaveBeenCalledOnce();
  },
};

/** The first comment on a story in no collection was saved to the Inbox. */
export const SavedToInbox: Story = {
  args: {
    collections: [collection('inbox', 'Inbox', [thread('t-new', 'user', 'Too much padding here.', 0)])],
    selected: { collectionId: 'inbox', threadId: 't-new' },
    commenting: {
      ...commenting(),
      saved: { collectionId: 'inbox', threadId: 't-new', collectionName: 'Inbox' },
    },
  },
  parameters: { paneHeight: 340 },
  play: async ({ canvasElement, args }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    await expect(ui.getByText('Saved to Inbox')).toBeVisible();
    await userEvent.click(ui.getByRole('button', { name: 'Open Inbox' }));
    await expect(args.onOpenCollection).toHaveBeenLastCalledWith({
      collectionId: 'inbox',
      itemId: null,
      threadId: 't-new',
    });
  },
};

/** Reply, resolve and reopen, from the keyboard where it matters. */
export const Answering: Story = {
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    const row = ui.getByRole('button', { name: /Log out should be/ });
    await userEvent.click(row);
    await userEvent.type(ui.getByRole('textbox', { name: 'Reply' }), 'Looks right now.{Enter}');
    await waitFor(() => expect(ui.getByText('Looks right now.')).toBeVisible());
    await expect(ui.getByRole('textbox', { name: 'Reply' })).toHaveValue('');

    const card = row.closest('li')!;
    const resolve = within(card).getByRole('button', { name: 'Resolve' });
    await userEvent.click(resolve);
    await waitFor(() => expect(rowIds(light!, 'checkout')).toEqual(['t-name', 't-height', 't-logout']));
    // The row moved below the open ones, with the focus still on its button.
    await expect(within(card).getByRole('button', { name: 'Reopen' })).toHaveFocus();
    await expect(light!.querySelector('[data-colab-comments-count]')).toHaveTextContent('2');
    await userEvent.click(within(card).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(rowIds(light!, 'checkout')).toEqual(['t-logout', 't-name', 't-height']));

    await userEvent.keyboard('{Escape}');
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    await expect(row).toHaveFocus();
  },
};

/** Sending with the button returns focus to the thread. */
export const SendWithButton: Story = {
  args: { selected: { collectionId: 'checkout', threadId: 't-logout' } },
  // Looks like `Answering`; only the focus matters.
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    const box = ui.getByRole('textbox', { name: 'Reply' });
    const row = ui.getByRole('button', { name: /Log out should be/ });
    await userEvent.type(box, 'Looks right now.');
    await userEvent.click(ui.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(ui.getByText('Looks right now.')).toBeVisible());
    await expect(box).toHaveValue('');
    await expect(row).toHaveFocus();
    // The same from the keyboard: Tab past the image button to this one and press it.
    await userEvent.type(box, 'One more thing.');
    await userEvent.tab();
    await expect(ui.getByRole('button', { name: 'Add image' })).toHaveFocus();
    await userEvent.tab();
    await expect(ui.getByRole('button', { name: 'Reply' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(ui.getByText('One more thing.')).toBeVisible());
    await expect(row).toHaveFocus();
  },
};

/** A send that fails from the button keeps the text and the focus. */
export const SendWithButtonFails: Story = {
  args: { failing: ['addReply'], selected: { collectionId: 'checkout', threadId: 't-logout' } },
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    const box = ui.getByRole('textbox', { name: 'Reply' });
    await userEvent.type(box, 'Looks right now.');
    await userEvent.click(ui.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(ui.getByText(/Reply not confirmed/)).toBeVisible());
    await expect(box).toHaveValue('Looks right now.');
    await expect(box).toHaveFocus();
  },
};

/** The story is in no collection. */
export const NoCollection: Story = {
  args: { collections: [] },
  parameters: { paneHeight: 240 },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    await expect(within(light!).getByText(/saved to the Inbox collection/)).toBeVisible();
    await expect(light!.querySelector('[data-colab-comments-count]')).toBeNull();
  },
};

/** A story from a composed Storybook (a ref): nothing to show, and no comment can be started on it. */
export const Composed: Story = {
  args: { collections: [], composed: true },
  parameters: { paneHeight: 240 },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    await expect(within(light!).getByText(/Commenting is not available/)).toBeVisible();
    await expect(within(light!).queryByText(/Inbox/)).toBeNull();
  },
};

/** The story is in collections, and none has a thread about it. */
export const NoThreads: Story = {
  args: {
    collections: [collection('checkout', 'Checkout review', []), collection('navigation', 'Navigation', [])],
  },
  parameters: { paneHeight: 240 },
  play: async ({ canvasElement, args }) => {
    const [light] = await panes(canvasElement);
    await userEvent.click(within(light!).getByRole('button', { name: 'Open in Navigation' }));
    await expect(args.onOpenCollection).toHaveBeenCalledWith({ collectionId: 'navigation', itemId: 'item-header' });
  },
};

const long = thread('t-long', 'user', LONG_USER_COMMENT, 400, {
  replies: [
    ...Array.from({ length: 20 }, (_, i) => message(`long-${i}`, i % 2 ? 'user' : 'agent', `Reply ${i + 1}`, 300 - i)),
    message('long-agent', 'agent', LONG_AGENT_REPLY, 60),
    message('long-url', 'user', LONG_URL, 20),
  ],
});

/** A long thread selected from outside the list: it is scrolled to, and its text wraps. */
export const LongThread: Story = {
  args: {
    collections: [checkout, collection('navigation', 'Navigation', [long])],
    selected: { collectionId: 'navigation', threadId: 't-long' },
  },
  play: async ({ canvasElement }) => {
    for (const pane of await panes(canvasElement)) {
      const list = pane.querySelector<HTMLElement>('[data-colab-thread-list]')!;
      await waitFor(() => expect(list.scrollTop).toBeGreaterThan(0));
      await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
    }
    const [light] = await panes(canvasElement);
    await userEvent.click(within(light!).getByRole('button', { name: 'Show 19 earlier replies' }));
    await expect(within(light!).getByText('Reply 1')).toBeInTheDocument();
  },
};

/** A static build: everything can be read and nothing changed. */
export const ReadOnly: Story = {
  args: { readOnly: true, selected: { collectionId: 'checkout', threadId: 't-logout' } },
  play: async ({ canvasElement }) => {
    for (const pane of await panes(canvasElement)) {
      const ui = within(pane);
      await expect(ui.getByText(/^Read-only/)).toBeVisible();
      await expect(ui.getByText('Done, it now uses the secondary variant.')).toBeVisible();
      await expect(ui.queryByRole('textbox')).toBeNull();
      await expect(ui.queryByRole('button', { name: /^(Resolve|Reopen|Reply)$/ })).toBeNull();
    }
  },
};

/** The panel docked to the right at its narrowest, with a thread open. */
export const Narrow: Story = {
  args: { selected: { collectionId: 'checkout', threadId: 't-logout' } },
  parameters: { paneHeight: 560 },
  decorators: [
    (Story) => (
      <div style={{ position: 'absolute', insetBlock: 0, left: 0, width: 240, borderRight: '1px dashed #8888' }}>
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    for (const pane of await panes(canvasElement)) {
      const list = pane.querySelector<HTMLElement>('[data-colab-thread-list]')!;
      await expect(list.clientWidth).toBeLessThanOrEqual(240);
      await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
      // The text box leaves the send button its width: its icon is a circle, not an oval.
      const { width, height } = pane.querySelector('[data-colab-submit="reply"] svg')!.getBoundingClientRect();
      await expect(width).toBeCloseTo(height, 1);
    }
  },
};

/** The story was taken out of the collection; its thread is still there. */
export const RemovedFromCollection: Story = {
  args: { collections: [{ ...navigation, items: [] }] },
  parameters: { paneHeight: 240 },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    await expect(within(light!).getByText('The story is no longer in this collection.')).toBeVisible();
    await expect(rowIds(light!, 'navigation')).toEqual(['t-spacing']);
  },
};

/** The user's own comment can be changed and deleted here too. */
export const EditAndDelete: Story = {
  args: { selected: { collectionId: 'checkout', threadId: 't-logout' } },
  play: async ({ canvasElement }) => {
    const [light] = await panes(canvasElement);
    const ui = within(light!);
    ui.getByRole('button', { name: 'Edit comment' }).focus();
    await userEvent.click(ui.getByRole('button', { name: 'Edit comment' }));
    const box = ui.getByRole('textbox', { name: 'Edit comment' });
    await userEvent.clear(box);
    await userEvent.type(box, 'Make Log out secondary.{Enter}');
    await waitFor(() => expect(ui.getByText('(edited)')).toBeVisible());
    ui.getByRole('button', { name: 'Delete comment' }).focus();
    await userEvent.click(ui.getByRole('button', { name: 'Delete comment' }));
    await userEvent.click(ui.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(rowIds(light!, 'checkout')).toEqual(['t-name', 't-height']));
  },
};

/** Saves that fail say so; the reply's text stays. */
export const SaveFails: Story = {
  args: {
    failing: ['addReply', 'resolveThread'],
    selected: { collectionId: 'checkout', threadId: 't-logout' },
  },
  play: async ({ canvasElement }) => {
    for (const pane of await panes(canvasElement)) {
      const ui = within(pane);
      await userEvent.type(ui.getByRole('textbox', { name: 'Reply' }), 'Looks right now.{Enter}');
      await waitFor(() => expect(ui.getByText(/Reply not confirmed/)).toBeVisible());
      await expect(ui.getByRole('textbox', { name: 'Reply' })).toHaveValue('Looks right now.');
      await userEvent.click(ui.getAllByRole('button', { name: 'Resolve' })[0]!);
      await waitFor(() => expect(ui.getByRole('alert')).toHaveTextContent("Couldn't resolve the thread"));
    }
  },
};

/** The threads could not be loaded. */
export const LoadFails: Story = {
  args: { failing: ['findStory'] },
  parameters: { paneHeight: 240 },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getAllByRole('button', { name: 'Try again' })).toHaveLength(2));
  },
};
