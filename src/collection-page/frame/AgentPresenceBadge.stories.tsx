import React from 'react';

import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor } from 'storybook/test';

import {
  AGENT_PRESENCE_CHANGED,
  AGENT_PRESENCE_REQUEST,
  type AgentPresence,
  encodeAgentPresence,
} from '../../agent-presence';
import { type Thread, createCollectionFile } from '../../collection-file';
import { withLightAndDark } from '../../stories-support';
import { viewportStorageKey } from '../canvas/canvas-geometry';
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

/** A collection server that says where the agent is as soon as the page asks. */
function agentAt(...presence: AgentPresence[]) {
  const listeners = new Set<(message: string) => void>();
  return {
    emit(event: string) {
      if (event === AGENT_PRESENCE_REQUEST) listeners.forEach((listener) => listener(encodeAgentPresence(presence)));
    },
    on(event: string, listener: (message: string) => void) {
      if (event === AGENT_PRESENCE_CHANGED) listeners.add(listener);
    },
    off(event: string, listener: (message: string) => void) {
      if (event === AGENT_PRESENCE_CHANGED) listeners.delete(listener);
    },
  };
}

const withAgent = agentAt(
  { storyId: 'example-button--primary', state: 'done', label: 'Done' },
  { storyId: 'example-button--secondary', state: 'working', label: 'Editing' },
);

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

const LANDING = 'checks-landing-page--long';
/** The top left corner of its quote, in the story. */
const QUOTE = { x: 40, y: 1280 };

/** A landing page at 100%, scrolled so that its quote is in view and its top is not. */
const onLandingPage = (selector?: string, threads: Thread[] = []): Story => {
  const id = 'agent-on-landing-page';
  const channel = agentAt({ storyId: LANDING, state: 'working', label: 'Rewording the quote', selector });
  return {
    parameters: { layout: 'fullscreen', paneHeight: 420 },
    beforeEach: () => {
      sessionStorage.setItem(viewportStorageKey(id), JSON.stringify({ x: 60, y: -1130, zoom: 1 }));
      return () => sessionStorage.removeItem(viewportStorageKey(id));
    },
    render: () => (
      <CollectionPage
        channel={channel}
        collection={{
          ...createCollectionFile({ id, name: 'Landing page', now: new Date('2026-12-01T09:00:00Z') }),
          // A saved height, or the frame is too short to be in view (and so to load) before it is measured.
          items: [{ id: 'landing', storyId: LANDING, position: { x: 0, y: 0 }, height: 2560 }],
          threads,
        }}
      />
    ),
  };
};

/** Each page's badge and canvas on the page, and an element of its story, once the story has rendered. */
const measure = (canvasElement: HTMLElement, selector: string) =>
  [...canvasElement.querySelectorAll('[data-colab-canvas]')].map((canvas) => {
    const badge = canvas.querySelector<HTMLElement>('[data-colab-agent-presence]')!;
    const iframe = canvas.querySelector<HTMLIFrameElement>('iframe[data-story-frame-iframe]')!;
    const element = iframe.contentDocument!.querySelector(`#storybook-root ${selector}`)!.getBoundingClientRect();
    const at = iframe.getBoundingClientRect();
    return {
      on: badge.dataset.on,
      toward: badge.dataset.toward,
      badge: badge.getBoundingClientRect(),
      canvas: canvas.getBoundingClientRect(),
      controls: canvas.querySelector('[data-colab-canvas-controls]')!.getBoundingClientRect(),
      element: { left: at.left + element.left, top: at.top + element.top, bottom: at.top + element.bottom },
    };
  });

const LOADS = { timeout: 10000 };

const expectOnScreen = ({ badge, canvas }: ReturnType<typeof measure>[number]) => {
  expect(badge.top).toBeGreaterThanOrEqual(canvas.top);
  expect(badge.bottom).toBeLessThanOrEqual(canvas.bottom);
};

/** On the element it is changing, in the middle of a long page. */
export const OnAnElement: Story = {
  ...onLandingPage('blockquote'),
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      for (const page of measure(canvasElement, 'blockquote')) {
        expect(page).toMatchObject({ on: 'element', toward: undefined });
        expectOnScreen(page);
        // The icon's middle is over the element's left edge, and it stands on its top edge.
        expect(Math.abs(page.badge.left + 14 - page.element.left)).toBeLessThan(2);
        expect(Math.abs(page.badge.bottom - page.element.top)).toBeLessThan(12);
      }
    }, LOADS);
  },
};

/** The element is further down the page: the icon waits at the edge and says which way. */
export const ElementOutOfView: Story = {
  ...onLandingPage('.plan-team'),
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      for (const page of measure(canvasElement, '.plan-team')) {
        expect(page).toMatchObject({ on: 'element', toward: 'down' });
        expect(page.element.top).toBeGreaterThan(page.canvas.bottom);
        expectOnScreen(page);
        // Beside the control bar, not under it.
        expect(page.badge.right <= page.controls.left || page.badge.bottom <= page.controls.top).toBe(true);
      }
    }, LOADS);
  },
};

/** No one element (`section` matches three): at the frame, in the part of it that is on screen. */
export const NoElement: Story = {
  ...onLandingPage('section'),
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      for (const page of measure(canvasElement, 'h1')) {
        expect(page).toMatchObject({ on: 'frame', toward: undefined });
        expect(page.element.bottom).toBeLessThan(page.canvas.top);
        expectOnScreen(page);
      }
    }, LOADS);
  },
};

/** A pin on the element's corner: the icon moves along the element, and screen readers hear what the agent does. */
export const BesideAPin: Story = {
  ...onLandingPage('blockquote', [
    {
      id: 'quote',
      author: 'user',
      body: 'Whose quote is this?',
      status: 'open',
      createdAt: '2026-12-01T09:00:00.000Z',
      replies: [],
      anchor: { type: 'story', itemId: 'landing', storyId: LANDING, x: QUOTE.x, y: QUOTE.y },
    },
  ]),
  play: async ({ canvasElement }) => {
    // One page takes the key: the light one.
    const light = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    light.focus();
    await userEvent.keyboard('{Shift>}C{/Shift}');
    await waitFor(() => {
      const [{ on, badge, element }] = measure(canvasElement, 'blockquote') as [ReturnType<typeof measure>[number]];
      const pin = light.querySelector('[data-colab-pin]')!.getBoundingClientRect();
      expect(on).toBe('element');
      // The pin is where the icon would be.
      expect(Math.abs(pin.left + pin.width / 2 - element.left)).toBeLessThan(20);
      expect(badge.left).toBeGreaterThan(pin.right);
      expect(Math.abs(badge.bottom - element.top)).toBeLessThan(12);
    }, LOADS);
    for (const said of canvasElement.querySelectorAll('[data-colab-agent-announcer]')) {
      await expect(said).toHaveTextContent(/^Agent working on .+: Rewording the quote\.$/);
    }
  },
};
