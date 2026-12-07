/**
 * A "full page" story that fills the viewport (`min-height: 100vh`), for the story frame stories:
 * framed, it must measure to its content, not grow with the frame it is shown in.
 */
import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

/** Height of the page's content (`StoryFrame`'s FillsViewport story expects it). */
const FULL_PAGE_CONTENT_HEIGHT = 120;

function FullPage() {
  return (
    <div
      data-full-page=""
      style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', fontFamily: 'sans-serif' }}
    >
      <header style={{ height: 40, background: '#029cfd', color: 'white', padding: '0 12px', lineHeight: '40px' }}>
        Full page
      </header>
      <main style={{ height: FULL_PAGE_CONTENT_HEIGHT - 80, flex: '1 0 auto', padding: '0 12px' }}>Content</main>
      <footer style={{ height: 40, background: '#d9e8f2', padding: '0 12px', lineHeight: '40px' }}>Footer</footer>
    </div>
  );
}

const meta = {
  title: 'Addon/Story frame/Full page target',
  component: FullPage,
  parameters: { chromatic: { disableSnapshot: true } },
} satisfies Meta<typeof FullPage>;
export default meta;

/** Storybook's default (padded) layout: the body's padding is part of the measured height. */
export const Padded: StoryObj<typeof meta> = {};

/** No padding around the story. */
export const Fullscreen: StoryObj<typeof meta> = { parameters: { layout: 'fullscreen' } };
