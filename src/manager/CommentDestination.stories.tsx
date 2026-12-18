import React, { useState } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import type { StoryInCollection } from '../collection-file';
import { DraftComposer } from '../collection-page/comments/DraftComposer';
import { withLightAndDark } from '../stories-support';
import { CommentDestination } from './CommentDestination';
import { type StoryCommentingState, destinationOf } from './story-commenting';

/** A stand-in for the draft's pin on the story. */
const Pin = styled.button({
  position: 'absolute',
  left: 16,
  top: 16,
  width: 20,
  height: 20,
  padding: 0,
  border: 0,
  borderRadius: '50%',
  background: '#0069e0',
});

interface CommentBoxProps extends Partial<Pick<StoryCommentingState, 'saving' | 'error'>> {
  /** The collections with the story, or what came of looking them up. */
  collections: StoryInCollection[] | 'loading' | 'error';
  draft: string;
  onSubmit: (body: string, collectionId: string | null) => Promise<boolean>;
  onReload: () => void;
}

/** The new comment's box as a story page shows it. */
function CommentBox({ collections, draft, saving = false, error = null, onSubmit, onReload }: CommentBoxProps) {
  const [pin, setPin] = useState<HTMLButtonElement | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const destination =
    typeof collections === 'string'
      ? destinationOf({ status: collections, collections: [] }, null)
      : destinationOf({ status: 'ready', collections }, choice);
  return (
    <>
      <Pin ref={setPin} type="button" aria-label="New thread" />
      {pin && (
        <DraftComposer
          anchor={pin}
          // As an agent's draft: two boxes on one page would fight over the focus.
          draft={{ label: 'button “Log out” in Header › Logged In', text: draft, agent: true }}
          blocked={saving || destination.status !== 'ready'}
          note={
            <CommentDestination
              destination={destination}
              saving={saving}
              error={error}
              onChoose={setChoice}
              onReload={onReload}
            />
          }
          onClose={() => {}}
          onTextChange={() => {}}
          onSubmit={(body) => onSubmit(body, destination.status === 'ready' ? (destination.chosen?.id ?? null) : null)}
          onCancel={() => {}}
        />
      )}
    </>
  );
}

const entry = (id: string, name: string): StoryInCollection => ({ id, name, itemIds: ['item'], threads: [] });

const meta = {
  title: 'Addon/Story page comment box',
  component: CommentBox,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 260 },
  args: {
    collections: [entry('checkout', 'Checkout review')],
    draft: 'Log out should be a secondary button.',
    onSubmit: fn(async () => true),
    onReload: fn(),
  },
} satisfies Meta<typeof CommentBox>;

export default meta;
type Story = StoryObj<typeof meta>;

const boxes = async (canvasElement: HTMLElement) => {
  const all = () => [...canvasElement.ownerDocument.querySelectorAll<HTMLElement>('[data-colab-draft]')];
  await waitFor(() => expect(all()).toHaveLength(2));
  return all();
};

/** The story is in one collection: the box says which. */
export const OneCollection: Story = {
  play: async ({ canvasElement, args }) => {
    const [box] = await boxes(canvasElement);
    const ui = within(box!);
    await expect(ui.getByText('Saves to Checkout review')).toBeVisible();
    await expect(ui.queryByRole('combobox')).toBeNull();
    await userEvent.click(ui.getByRole('button', { name: 'Comment' }));
    await expect(args.onSubmit).toHaveBeenCalledWith(args.draft, 'checkout');
  },
};

/** The story is in several collections: the box asks which. Long names stay inside it. */
export const SeveralCollections: Story = {
  args: {
    collections: [
      entry('checkout', 'Checkout review'),
      entry('navigation', 'Navigation, second pass with the new illustrations and the longer labels'),
    ],
  },
  play: async ({ canvasElement, args }) => {
    for (const box of await boxes(canvasElement)) {
      const chooser = within(box).getByRole('combobox', { name: 'Save to' });
      await userEvent.selectOptions(chooser, 'navigation');
      await expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
      await userEvent.click(within(box).getByRole('button', { name: 'Comment' }));
      await expect(args.onSubmit).toHaveBeenLastCalledWith(args.draft, 'navigation');
    }
  },
};

/** The story is in no collection: the comment goes to the Inbox. */
export const NoCollection: Story = {
  args: { collections: [] },
  play: async ({ canvasElement, args }) => {
    const [box] = await boxes(canvasElement);
    await expect(within(box!).getByText(/goes to Inbox/)).toBeVisible();
    await userEvent.click(within(box!).getByRole('button', { name: 'Comment' }));
    await expect(args.onSubmit).toHaveBeenCalledWith(args.draft, null);
  },
};

/** The last save failed; the text is still there. */
export const SaveFailed: Story = {
  args: { error: 'Couldn’t save the comment: The dev server is not answering' },
  play: async ({ canvasElement }) => {
    const [box] = await boxes(canvasElement);
    await expect(within(box!).getByRole('alert')).toBeVisible();
    await expect(within(box!).getByRole('button', { name: 'Comment' })).toBeEnabled();
  },
};

/** The story's collections could not be looked up: nothing is sent until it is known where to. */
export const LookupFailed: Story = {
  args: { collections: 'error' },
  play: async ({ canvasElement, args }) => {
    const [box] = await boxes(canvasElement);
    const ui = within(box!);
    const send = ui.getByRole('button', { name: 'Comment' });
    await expect(send.hasAttribute('disabled') || send.getAttribute('aria-disabled') === 'true').toBe(true);
    await userEvent.click(ui.getByRole('button', { name: 'Try again' }));
    await expect(args.onReload).toHaveBeenCalledOnce();
  },
};
