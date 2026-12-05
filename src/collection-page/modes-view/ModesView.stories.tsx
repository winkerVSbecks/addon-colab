import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { lightAndDark } from '../../../.storybook/modes';
import {
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  decodeCollectionMessage,
  encodeCollectionMessage,
} from '../../channel';
import { OPEN_COLLECTION } from '../../modes-view';
import { withThemedPane } from '../../stories-support';
import { ModesView } from './ModesView';
import { ModesViewBar } from './ModesViewBar';

/**
 * A stand-in for the preview channel: answers `create` and `addItems` like a collection server, and
 * records every request and event that reaches it. The modes view should send it no edits.
 */
function serverChannel() {
  const requests: { op: string; args: Record<string, unknown> }[] = [];
  const events: { event: string; payload: unknown }[] = [];
  const listeners = new Set<(response: { id: string; payload: string }) => void>();
  const channel: ChannelLike = {
    emit(event: string, payload?: unknown) {
      if (event !== COLLECTION_REQUEST) {
        events.push({ event, payload });
        return;
      }
      const request = payload as { id: string; payload: string };
      const body = decodeCollectionMessage<{ op: string; args: Record<string, unknown> }>(request.payload)!;
      requests.push(body);
      const collection = { id: 'button-themed-modes', name: body.args.name, view: 'columns', items: [], threads: [] };
      const result =
        body.op === 'create' ? collection : body.op === 'addItems' ? { collection, items: [] } : { count: 0 };
      const response = encodeCollectionMessage({ success: true, result });
      setTimeout(() => listeners.forEach((listener) => listener({ id: request.id, payload: response })));
    },
    on(event: string, listener: (response: { id: string; payload: string }) => void) {
      if (event === COLLECTION_RESPONSE) listeners.add(listener);
    },
    off(event: string, listener: (response: { id: string; payload: string }) => void) {
      if (event === COLLECTION_RESPONSE) listeners.delete(listener);
    },
  } as ChannelLike;
  /** Requests that would change a collection on disk. */
  const writes = () => requests.filter(({ op }) => !op.startsWith('report')).map(({ op }) => op);
  return { channel, requests, events, writes };
}

const meta = {
  title: 'Addon/Modes view',
  component: ModesViewBar,
  decorators: [withThemedPane],
  parameters: { layout: 'fullscreen', chromatic: { modes: lightAndDark } },
  args: {
    storyLabel: 'Button / Themed',
    defaultName: 'Button / Themed modes',
    canSave: true,
    onSave: fn(async () => {}),
    onClose: fn(),
  },
} satisfies Meta<typeof ModesViewBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The bar above a story's modes: which story, not saved, Save as collection, and Close. */
export const Bar: Story = {
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement);
    await expect(bar.getByRole('region', { name: 'Modes view' })).toHaveTextContent('Modes of Button / Themed');
    await userEvent.click(bar.getByRole('button', { name: 'Close modes view' }));
    await expect(args.onClose).toHaveBeenCalled();
  },
};

/**
 * Saving asks for a name first, filled in with the story's. Escape or Cancel goes back; Save saves
 * the trimmed name.
 */
export const Naming: Story = {
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement);
    await userEvent.click(bar.getByRole('button', { name: 'Save as collection' }));
    const name = bar.getByLabelText('Collection name');
    await expect(name).toHaveValue('Button / Themed modes');
    await waitFor(() => expect(name).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await expect(bar.queryByLabelText('Collection name')).toBeNull();

    await userEvent.click(bar.getByRole('button', { name: 'Save as collection' }));
    await userEvent.clear(bar.getByLabelText('Collection name'));
    await userEvent.type(bar.getByLabelText('Collection name'), '  Button modes  ');
    await userEvent.click(bar.getByRole('button', { name: 'Save' }));
    await expect(args.onSave).toHaveBeenCalledWith('Button modes');
  },
};

/** A save that fails says why and keeps the name, so it can be tried again. A blank name is refused. */
export const SaveFails: Story = {
  args: {
    initiallyNaming: true,
    onSave: fn(async () => {
      throw new Error('Timed out waiting for the collection server (create)');
    }),
  },
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement);
    await userEvent.click(bar.getByRole('button', { name: 'Save' }));
    await expect(await bar.findByRole('alert')).toHaveTextContent("Couldn't save: Timed out");
    await expect(bar.getByLabelText('Collection name')).toHaveValue('Button / Themed modes');
    await expect(bar.getByRole('button', { name: 'Save' })).toBeEnabled();

    await userEvent.clear(bar.getByLabelText('Collection name'));
    await userEvent.click(bar.getByRole('button', { name: 'Save' }));
    await expect(bar.getByRole('alert')).toHaveTextContent('Give the collection a name.');
    await expect(args.onSave).toHaveBeenCalledTimes(1);
  },
};

/** A static build has no collection server: the modes show, but there is nothing to save to. */
export const WithoutServer: Story = {
  args: { canSave: false },
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement);
    await expect(bar.queryByRole('button', { name: 'Save as collection' })).toBeNull();
    await expect(bar.getByRole('region', { name: 'Modes view' })).toHaveTextContent('needs the Storybook dev server');
  },
};

/**
 * The whole view for Button › Themed: the collection page, laid out as Columns, with a frame per mode
 * (four) as one unit on the canvas, and the name as plain text (no collection menu: there is no saved
 * collection to rename). Arranging changes the unsaved collection only: nothing reaches the collection server until
 * Save, which creates the collection with the story and asks the manager to open it.
 */
export const View: Story = {
  parameters: { paneHeight: 560 },
  render: (args) => {
    const server = serverChannel();
    (globalThis as { __modesViewServer?: typeof server }).__modesViewServer = server;
    return (
      <ModesView
        story={{ id: 'example-button--themed', title: 'Example/Button', name: 'Themed' }}
        channel={server.channel}
        canSave
        onClose={args.onClose}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const server = (globalThis as { __modesViewServer?: ReturnType<typeof serverChannel> }).__modesViewServer!;
    const pane = within(canvasElement);
    const page = canvasElement.querySelector<HTMLElement>('[data-colab-modes-view]')!;
    await waitFor(
      () =>
        expect(
          [...page.querySelectorAll<HTMLElement>('[data-story-frame-mode]')].map((f) => f.dataset.storyFrameMode),
        ).toEqual(['light mobile', 'dark mobile', 'light desktop', 'dark desktop']),
      { timeout: 5000 },
    );
    await expect(page.querySelector('[data-colab-collection-arrangement="columns"]')).not.toBeNull();
    await expect(pane.queryByRole('button', { name: /collection menu/ })).toBeNull();

    await userEvent.click(pane.getByRole('button', { name: 'Arrange stories' }));
    await userEvent.click(await within(document.body).findByRole('menuitem', { name: /Rows/ }));
    await waitFor(() => expect(page.querySelector('[data-colab-collection-arrangement="rows"]')).not.toBeNull());
    await expect(server.writes()).toEqual([]);

    await userEvent.click(pane.getByRole('button', { name: 'Save as collection' }));
    await userEvent.click(pane.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(server.writes()).toEqual(['create', 'addItems']));
    const [create, add] = server.requests.filter(({ op }) => !op.startsWith('report'));
    await expect(create!.args).toEqual({ name: 'Button / Themed modes', view: 'rows' });
    await expect(add!.args.items).toEqual([{ storyId: 'example-button--themed' }]);
    await waitFor(() =>
      expect(server.events).toContainEqual({ event: OPEN_COLLECTION, payload: { id: 'button-themed-modes' } }),
    );
  },
};

/**
 * The view while the story underneath (`ModesViewLayer`) is still rendering or playing: the bar and a
 * note, no mode frames yet, so a frame's play function cannot take the focus from the story's.
 */
export const WaitingForStory: Story = {
  parameters: { paneHeight: 240 },
  render: (args) => (
    <ModesView
      story={{ id: 'example-button--themed', title: 'Example/Button', name: 'Themed' }}
      channel={serverChannel().channel}
      canSave
      onClose={args.onClose}
      waiting
    />
  ),
  play: async ({ canvasElement }) => {
    const pane = within(canvasElement);
    await expect(pane.getByRole('status')).toHaveTextContent('Showing the modes once the story has finished playing');
    await expect(pane.getByRole('button', { name: 'Save as collection' })).toBeInTheDocument();
    await expect(canvasElement.querySelector('[data-story-frame-mode]')).toBeNull();
  },
};
