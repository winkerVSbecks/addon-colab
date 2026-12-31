import React, { useState } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';
import { styled } from 'storybook/theming/emotion';

import type { AgentInbox, AgentInboxView } from '../../agent-inbox';
import { MAX_MESSAGE_LENGTH } from '../../collection-file';
import { withLightAndDark } from '../../stories-support';
import { AgentInboxContext, AgentNote } from './AgentBar';
import { LONG_DRAFT, LONG_USER_COMMENT, URL_COMMENT } from './long-comment-text';
import { NonModalPopover } from './NonModalPopover';
import { Composer, ComposerCard, Muted } from './thread-ui';

/** A stand-in for the draft pin the composer opens next to on the collection page. */
const Pin = styled.button(({ theme }) => ({
  position: 'absolute',
  left: 16,
  top: 16,
  width: 28,
  height: 28,
  padding: 0,
  border: `2px solid ${theme.background.content}`,
  borderRadius: '50% 50% 50% 0',
  background: theme.color.secondary,
}));

const inboxOf = (agent: AgentInboxView['agent']): AgentInbox => {
  const view: AgentInboxView = { agent, batching: false, held: 0, threads: {} };
  return { getState: () => view, subscribe: () => () => {}, send: fn(), setBatching: fn(), flush: fn() };
};
const inboxes = { listening: inboxOf('listening'), working: inboxOf('working'), away: inboxOf('away') };

interface NewThreadProps {
  /** What the thread is about, as the composer's label shows it. */
  label: string;
  /** The draft in the text box. */
  draft: string;
  onSubmit: (body: string) => Promise<boolean>;
  onCancel: () => void;
  /** Whether an agent listens. Without it, nothing is said about agents. */
  agent?: AgentInboxView['agent'];
}

/** The new-thread composer as the collection page shows it: in its popover next to the draft pin. */
function NewThread({ label, draft, onSubmit, onCancel, agent }: NewThreadProps) {
  const [pin, setPin] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <Pin ref={setPin} type="button" aria-label={`New thread on ${label}`} />
      {pin && (
        <NonModalPopover anchor={pin} ariaLabel="New thread" onClose={() => {}}>
          <ComposerCard data-colab-draft="">
            <Muted title={label}>{label}</Muted>
            <Composer
              name="thread"
              placeholder="Add a comment…"
              submitLabel="Comment"
              initial={draft}
              onSubmit={onSubmit}
              onCancel={onCancel}
            />
            {agent && (
              <AgentInboxContext.Provider value={inboxes[agent]}>
                <AgentNote />
              </AgentInboxContext.Provider>
            )}
          </ComposerCard>
        </NonModalPopover>
      )}
    </>
  );
}

const meta = {
  title: 'Addon/Comment composer',
  component: NewThread,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 460 },
  args: {
    label: 'button “Pay”',
    draft: LONG_USER_COMMENT,
    onSubmit: fn(async () => true),
    onCancel: fn(),
  },
} satisfies Meta<typeof NewThread>;

export default meta;
type Story = StoryObj<typeof meta>;

const popovers = (canvasElement: HTMLElement) => {
  const doc = canvasElement.ownerDocument;
  return [...doc.querySelectorAll<HTMLElement>('[data-colab-popover]')];
};

/** Each composer (light and dark): the box scrolls inside a popover of fixed width, its buttons in it. */
async function expectContained(canvasElement: HTMLElement) {
  await waitFor(() => expect(popovers(canvasElement)).toHaveLength(2));
  for (const popover of popovers(canvasElement)) {
    const card = popover.querySelector<HTMLElement>('[data-colab-draft]')!;
    const field = card.querySelector<HTMLTextAreaElement>('textarea')!;
    await waitFor(() => expect(field.scrollHeight).toBeGreaterThan(field.clientHeight));
    await expect(card.getBoundingClientRect().width).toBe(300);
    await expect(field.scrollWidth).toBeLessThanOrEqual(field.clientWidth);
    const box = card.getBoundingClientRect();
    for (const button of card.querySelectorAll('button')) {
      const b = button.getBoundingClientRect();
      await expect(b.top >= box.top && b.bottom <= box.bottom).toBe(true);
    }
  }
}

/** A new thread with a four-paragraph comment: the box grows to eight lines, then scrolls. */
export const LongDraft: Story = {
  play: async ({ canvasElement }) => expectContained(canvasElement),
};

/** A shorter three-paragraph draft. */
export const ThreeParagraphDraft: Story = {
  args: { draft: LONG_DRAFT },
  play: async ({ canvasElement }) => expectContained(canvasElement),
};

/** A draft with a 500-character URL in it: the URL wraps, the popover keeps its width. */
export const LongUrlDraft: Story = {
  args: { draft: URL_COMMENT },
  play: async ({ canvasElement }) => expectContained(canvasElement),
};

/**
 * A draft past the 10,000-character limit: the box says by how much, and Comment is off until it
 * is shorter, for a press and for Ctrl+Enter. The text is kept.
 */
export const OverLimit: Story = {
  args: {
    draft: Array.from(
      { length: Math.ceil((MAX_MESSAGE_LENGTH + 200) / (LONG_USER_COMMENT.length + 2)) },
      () => LONG_USER_COMMENT,
    ).join('\n\n'),
  },
  play: async ({ canvasElement, args }) => {
    await expectContained(canvasElement);
    for (const popover of popovers(canvasElement)) {
      const count = popover.querySelector('[data-colab-length="thread"]');
      await expect(count?.textContent).toMatch(/^[\d,]+ characters over the 10,000 limit$/);
      const send = popover.querySelector<HTMLButtonElement>('[data-colab-submit="thread"]')!;
      await expect(send.disabled || send.getAttribute('aria-disabled') === 'true').toBe(true);
      send.click();
      const field = popover.querySelector('textarea')!;
      field.focus();
      await userEvent.keyboard('{Control>}{Enter}{/Control}');
      await expect(field.value).toBe(args.draft);
      field.blur();
      field.scrollTop = 0;
    }
    await expect(args.onSubmit).not.toHaveBeenCalled();
  },
};

/** A draft close to the limit: the box counts its characters, and Comment is still on. */
export const NearLimit: Story = {
  args: {
    draft: LONG_USER_COMMENT.repeat(10)
      .slice(0, MAX_MESSAGE_LENGTH - 500)
      .trimEnd()
      .padEnd(MAX_MESSAGE_LENGTH - 500, '.'),
  },
  play: async ({ canvasElement }) => {
    await expectContained(canvasElement);
    for (const popover of popovers(canvasElement)) {
      await expect(popover.querySelector('[data-colab-length="thread"]')?.textContent).toBe('9,500 / 10,000');
      const send = popover.querySelector<HTMLButtonElement>('[data-colab-submit="thread"]')!;
      await expect(send.disabled || send.getAttribute('aria-disabled') === 'true').toBe(false);
    }
  },
};

const expectNote = async (canvasElement: HTMLElement, text: string) => {
  await waitFor(() => expect(popovers(canvasElement)).toHaveLength(2));
  for (const popover of popovers(canvasElement))
    await expect(popover.querySelector('[data-colab-agent-note]')).toHaveTextContent(text);
};

/** Under the box: whether an agent gets the comment at once, with the status mark the sidebar has. */
export const AgentListening: Story = {
  args: { draft: 'Make this a secondary button.', agent: 'listening' },
  play: async ({ canvasElement }) => expectNote(canvasElement, 'Agent listening'),
};

/** Nobody listens: the mark is hollow. */
export const NoAgentListening: Story = {
  args: { draft: 'Make this a secondary button.', agent: 'away' },
  play: async ({ canvasElement }) => expectNote(canvasElement, 'No agent listening'),
};
