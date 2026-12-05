import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { styled } from 'storybook/theming/emotion';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import type { CollectionListing, CollectionUiRequest } from '../../channel';
import { lightAndDark } from '../../../.storybook/modes';
import { withThemedPane } from '../../stories-support';
import { CollectionNameMenuView, CollectionNamePanel } from './CollectionNameMenu';
import { CollectionToolbar } from './CollectionToolbar';

const summary = (id: string, name: string, itemCount: number) => ({
  id,
  name,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-25T09:30:00.000Z',
  view: 'grid' as const,
  itemCount,
  threadCount: 0,
  openThreadCount: 0,
});

const listing: CollectionListing = {
  collections: [
    summary('checkout-review', 'Checkout review', 6),
    summary('design-review', 'Design review', 1),
    summary('onboarding', 'Onboarding flow, second pass with the new illustrations', 0),
  ],
  invalid: [],
};

/** Looks like the popover the name button opens. */
const Popover = styled.div(({ theme }) => ({
  display: 'inline-block',
  margin: 16,
  background: theme.base === 'dark' ? theme.background.content : theme.color.lightest,
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: theme.appBorderRadius + 2,
  boxShadow: '0 5px 15px 0 rgba(0, 0, 0, 0.1)',
}));

const meta = {
  title: 'Addon/Collection page/Collection menu',
  component: CollectionNamePanel,
  decorators: [withThemedPane],
  parameters: { chromatic: { modes: lightAndDark } },
  render: (args) => (
    <Popover>
      <CollectionNamePanel {...args} />
    </Popover>
  ),
  args: {
    currentId: 'checkout-review',
    listing: { status: 'ready', listing },
    onRequest: fn(),
    onHide: fn(),
  },
} satisfies Meta<typeof CollectionNamePanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Add stories, Rename and Delete act on this collection; the list switches to another; and New collection. */
export const Menu: Story = {};

export const Loading: Story = { args: { listing: { status: 'loading' } } };

/** The dev server has stopped: New collection is disabled. */
export const ServerUnavailable: Story = {
  args: { listing: { status: 'error', message: 'Timed out waiting for the collection server (list)' } },
};

const Frame = styled.div<{ width: number }>(({ width }) => ({ width }));

interface ToolbarArgs {
  width: number;
  name: string;
  onRequest: (request: CollectionUiRequest) => void;
  /** Shows the Modes switch, as on a collection with a story that has modes. */
  modes?: boolean;
}

type ToolbarStory = StoryObj<ToolbarArgs>;

const renderToolbar = ({ width, name, onRequest, modes }: ToolbarArgs) => (
  <Frame width={width}>
    <CollectionToolbar
      name={name}
      nameMenu={
        <CollectionNameMenuView
          name={name}
          currentId="checkout-review"
          listing={{ status: 'ready', listing }}
          onRequest={onRequest}
        />
      }
      description="Payment and confirmation states before the release."
      count={6}
      onArrange={fn()}
      onCommentingChange={fn()}
      openThreads={3}
      modes={modes ? { shown: true, onChange: fn() } : undefined}
    />
  </Frame>
);

/**
 * In the toolbar, the name is the menu's button. ArrowDown opens the menu on its first item, the
 * arrow keys move, Escape closes with focus back on the name, and choosing asks the manager to act.
 */
export const InTheToolbar: ToolbarStory = {
  args: { width: 720, name: 'Checkout review', onRequest: fn() },
  render: renderToolbar,
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body);
    const bar = canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!;
    const button = within(bar).getByRole('button', { name: /collection menu/ });
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    let menu = await body.findByRole('menu', { name: 'Collection' });
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'Add stories…' })).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await expect(within(menu).getByRole('menuitem', { name: 'Rename…' })).toHaveFocus();
    await expect(within(menu).getByRole('menuitemradio', { name: /Checkout review/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
    await expect(args.onRequest).not.toHaveBeenCalled();

    await userEvent.keyboard('{ArrowDown}');
    menu = await body.findByRole('menu', { name: 'Collection' });
    await userEvent.keyboard('{End}');
    await expect(within(menu).getByRole('menuitem', { name: 'New collection…' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{Enter}');
    await expect(args.onRequest).toHaveBeenCalledWith({ action: 'open', id: 'onboarding' });
  },
};

/**
 * At 300px the other buttons show only their icons, the description and story count are hidden (still
 * read out), and a long name keeps several characters before its ellipsis; nothing overflows.
 */
export const InANarrowToolbar: ToolbarStory = {
  ...InTheToolbar,
  args: { width: 300, name: 'Onboarding flow, second pass with the new illustrations', onRequest: fn() },
  play: async ({ canvasElement }) => {
    const bar = canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!;
    await expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
    const canvas = within(bar);
    const name = canvas.getByRole('button', { name: /collection menu/ }).querySelector('span')!;
    await expect(name.getBoundingClientRect().width).toBeGreaterThanOrEqual(80);
    await expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    await expect(canvas.getByText('6 stories').getBoundingClientRect().width).toBeLessThanOrEqual(1);
    const barBox = bar.getBoundingClientRect();
    for (const button of canvas.getAllByRole('button')) {
      const box = button.getBoundingClientRect();
      await expect(box.width).toBeGreaterThan(0);
      await expect(box.right).toBeLessThanOrEqual(barBox.right);
    }
  },
};

/** The same narrow toolbar with the Modes switch: it gives way to its icon too, and nothing overflows. */
export const InANarrowToolbarWithModes: ToolbarStory = {
  ...InANarrowToolbar,
  args: { ...InANarrowToolbar.args, modes: true },
};

/** The toolbar with the Modes switch, between the viewport menu and the divider before Comments. */
export const WithModes: ToolbarStory = {
  args: { width: 720, name: 'Checkout review', onRequest: fn(), modes: true },
  render: renderToolbar,
  play: async ({ canvasElement }) => {
    const bar = canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!;
    await expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
    const toggle = within(bar).getByRole('switch', { name: 'Modes' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(toggle.nextElementSibling).toHaveAttribute('data-colab-toolbar-divider');
  },
};

const LONG_NAME = 'Onboarding flow, second pass with the new illustrations and the reworked empty states';

/**
 * A long name at 480px and 720px: the name gives way, but the description keeps a few characters before
 * its ellipsis.
 */
export const WithALongName: ToolbarStory = {
  args: { width: 480, name: LONG_NAME, onRequest: fn() },
  render: (args) => (
    <>
      {renderToolbar({ ...args, width: 480 })}
      {renderToolbar({ ...args, width: 720 })}
    </>
  ),
  play: async ({ canvasElement }) => {
    for (const bar of canvasElement.querySelectorAll<HTMLElement>('[data-colab-collection-toolbar]')) {
      await expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
      const description = within(bar).getByText(/^Payment and confirmation/);
      await expect(description.getBoundingClientRect().width).toBeGreaterThanOrEqual(40);
      await expect(description.scrollWidth).toBeGreaterThan(description.clientWidth);
    }
  },
};
