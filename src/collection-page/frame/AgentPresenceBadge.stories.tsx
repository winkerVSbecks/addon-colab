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

export const Working: Story = {
  decorators: [onFrame],
  play: async ({ canvas }) => {
    const statuses = canvas.getAllByRole('img', { name: 'Agent working: Editing' });
    for (const badge of statuses) {
      await expect(badge).toHaveStyle({ pointerEvents: 'none' });
      await expect(badge).not.toHaveAttribute('tabindex');
      await expect(badge).toHaveAccessibleName('Agent working: Editing');
    }
  },
};

export const Done: Story = { decorators: [onFrame], args: { state: 'done', label: 'Done' } };

/** A long message is cut, not wrapped. */
export const LongMessage: Story = {
  decorators: [onFrame],
  args: { label: 'Restyling the header, its avatar and the sign up button' },
};

/** A collection server that says the agent is at several stories as soon as the page asks. */
const listeners = new Set<(message: string) => void>();
const withAgent = {
  emit(event: string) {
    if (event !== AGENT_PRESENCE_REQUEST) return;
    const message = encodeAgentPresence([
      { storyId: 'example-button--primary', state: 'done', label: 'Done' },
      { storyId: 'example-button--secondary', state: 'working', label: 'Editing', anchor: ['heading', 'Missing'] },
      {
        storyId: 'example-page--logged-out',
        state: 'working',
        label: 'Editing the introduction',
        anchor: ['heading', 'Pages in Storybook'],
      },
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

/** One announcement, independently verified in a real story frame. */
export const AtAHeading: Story = {
  parameters: { layout: 'fullscreen', paneHeight: 420 },
  render: () => (
    <CollectionPage
      channel={withAgent}
      collection={{
        ...createCollectionFile({ id: 'agent-heading', name: 'Introduction', now: new Date('2026-12-01T09:00:00Z') }),
        items: [{ id: 'intro', storyId: 'example-page--logged-out', viewport: { width: 420 } }],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    await waitFor(
      () => {
        const badges = canvasElement.querySelectorAll('[data-colab-agent-presence][data-placement="heading"]');
        expect(badges).toHaveLength(canvasElement.querySelectorAll('[data-colab-collection]').length);
        expect(badges[0]).toHaveAccessibleDescription('Pages in Storybook');
      },
      { timeout: 15000 },
    );
  },
};

/** The title is above the canvas and no story document is available. */
export const ImageOnly: Story = {
  args: { storyId: 'example-page--logged-out', anchor: ['heading', 'Pages in Storybook'] },
  render: (args) => (
    <>
      {[96, 240, 480].map((width) => (
        <div key={width} data-colab-canvas="" style={{ width, height: 110, overflow: 'hidden', position: 'relative' }}>
          <div data-colab-item="still" style={{ position: 'absolute', top: -100, left: 24, width: 110, height: 360 }}>
            <div
              data-colab-comment-layer=""
              style={{ position: 'absolute', inset: 0, border: '1px solid currentColor' }}
            />
            <AgentPresenceBadge {...args} />
          </div>
        </div>
      ))}
    </>
  ),
  play: async ({ canvasElement }) => {
    const badge = canvasElement.querySelector('[data-colab-agent-presence]');
    await expect(badge).toHaveAttribute('data-placement', 'edge');
    await expect(badge).toHaveAccessibleDescription('Story frame');
    await expect(badge).toHaveAttribute('data-compact');
    const [, tight, wide] = canvasElement.querySelectorAll('[data-colab-agent-presence]');
    await expect(tight).toHaveAttribute('data-compact');
    await expect(wide).not.toHaveAttribute('data-compact');
    for (const marker of [tight!, wide!]) {
      await expect(marker.getBoundingClientRect().left).toBeGreaterThan(
        marker.closest('[data-colab-item]')!.getBoundingClientRect().right,
      );
    }
    await expect(badge).toHaveAccessibleName('Agent working: Editing');
    await expect(canvasElement.querySelector('iframe')).toBeNull();
  },
};
