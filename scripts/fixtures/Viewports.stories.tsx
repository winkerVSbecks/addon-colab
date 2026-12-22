// Check-only stories (not in the addon's example stories) for the collection page's
// "Viewport precedence" story (src/collection-page/CollectionRouteView.stories.tsx).
// Each shows the width its document is laid out at, whether a CSS media query (max-width: 599px)
// matches, and the value of Storybook's `viewport` global the story sees, so a check can tell that
// the frame, the layout and the story's own tooling agree.
import React, { useEffect, useState } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

const CSS = `
.viewport-probe { font-family: sans-serif; padding: 16px; border: 4px solid #1ea7fd; background: #e8f6ff; }
.viewport-probe [data-mq]::after { content: 'wide'; }
@media (max-width: 599px) {
  .viewport-probe { border-color: #ff4785; background: #ffeef4; }
  .viewport-probe [data-mq]::after { content: 'narrow'; }
}
`;

function ViewportProbe({ global }: { global: string }) {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return (
    <div className="viewport-probe">
      <style>{CSS}</style>
      <p>
        Layout width: <strong data-inner-width>{width}</strong>px · media query: <strong data-mq />
      </p>
      <p>
        Viewport global: <code data-viewport-global>{global}</code>
      </p>
    </div>
  );
}

const meta = {
  title: 'Checks/Viewports',
  component: ViewportProbe,
  args: { global: '' },
  parameters: { chromatic: { disableSnapshot: true } },
  // What `globals.viewport` says inside the story: the story's own tooling reads it.
  render: (_args, { globals }) => {
    const viewport = globals.viewport as { value?: string } | string | undefined;
    const value = typeof viewport === 'string' ? viewport : viewport?.value;
    return <ViewportProbe global={value ?? 'none'} />;
  },
} satisfies Meta<typeof ViewportProbe>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Sets its own viewport, as a story can in Storybook: it renders at "Small mobile" (320 × 568). */
export const OwnMobile: Story = { globals: { viewport: { value: 'mobile1', isRotated: false } } };

/** Its own viewport turned sideways: "Small mobile (rotated)", 568 × 320. */
export const OwnMobileRotated: Story = { globals: { viewport: { value: 'mobile1', isRotated: true } } };

/** No viewport of its own: it follows the collection. Its media query flips below 600px. */
export const MediaQuery: Story = {};
