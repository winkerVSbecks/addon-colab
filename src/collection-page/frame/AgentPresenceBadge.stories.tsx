import React from 'react';

import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';

import { AGENT_PRESENCE_CHANGED, AGENT_PRESENCE_REQUEST, encodeAgentPresence } from '../../agent-presence';
import { createCollectionFile } from '../../collection-file';
import { withLightAndDark } from '../../stories-support';
import { CollectionPage } from '../collection/CollectionPage';
import { AgentPresenceBadge } from './AgentPresenceBadge';

/** A stand-in for the frame the badge sits on. */
const onFrame: Decorator = (Story) => (
  <div style={{ padding: '56px 32px 16px' }}>
    <div style={{ position: 'relative', height: 60, border: '1px solid #8884' }}>
      <Story />
    </div>
  </div>
);

const meta = {
  title: 'Addon/Agent presence',
  component: AgentPresenceBadge,
  decorators: [withLightAndDark],
  args: { state: 'working', label: 'Editing' },
} satisfies Meta<typeof AgentPresenceBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Working: Story = { decorators: [onFrame] };

export const Done: Story = { decorators: [onFrame], args: { state: 'done', label: 'Done' } };

/** A long message is cut, not wrapped. */
export const LongMessage: Story = {
  decorators: [onFrame],
  args: { label: 'Restyling the header, its avatar and the sign up button' },
};

/** A collection server that says the agent is at two of the stories as soon as the page asks. */
const listeners = new Set<(message: string) => void>();
const withAgent = {
  emit(event: string) {
    if (event !== AGENT_PRESENCE_REQUEST) return;
    const message = encodeAgentPresence([
      { storyId: 'example-button--primary', state: 'done', label: 'Done' },
      { storyId: 'example-button--secondary', state: 'working', label: 'Editing' },
    ]);
    listeners.forEach((listener) => listener(message));
  },
  on(event: string, listener: (message: string) => void) {
    if (event === AGENT_PRESENCE_CHANGED) listeners.add(listener);
  },
  off(event: string, listener: (message: string) => void) {
    if (event === AGENT_PRESENCE_CHANGED) listeners.delete(listener);
  },
};

/** On the canvas, only at the stories the agent is on. */
export const OnTheCanvas: Story = {
  parameters: { layout: 'fullscreen', paneHeight: 360 },
  render: () => (
    <CollectionPage
      channel={withAgent}
      collection={{
        ...createCollectionFile({
          id: 'agent-at-work',
          name: 'Agent at work',
          now: new Date('2026-12-01T09:00:00Z'),
        }),
        items: ['example-button--primary', 'example-button--secondary', 'example-button--large'].map((storyId) => ({
          id: storyId,
          storyId,
        })),
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const pages = canvasElement.querySelectorAll('[data-colab-collection]').length;
    await expect(canvasElement.querySelectorAll('[data-colab-item]')).toHaveLength(3 * pages);
    await waitFor(() => {
      const at = [...canvasElement.querySelectorAll('[data-colab-agent-presence]')].map((badge) =>
        badge.closest('[data-colab-item]')?.getAttribute('data-colab-item'),
      );
      expect(at).toHaveLength(2 * pages);
      expect(new Set(at)).toEqual(new Set(['example-button--primary', 'example-button--secondary']));
    });
  },
};
