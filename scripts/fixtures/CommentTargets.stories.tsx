// Check-only stories (not in the addon's example stories) for scripts/check-collection-comments*.mjs:
// - Tall: 30 rows, each with its own button, so the story scrolls inside a fixed-height grid card;
// - Hot: a button whose label a check rewrites in this file (HOT_LABEL) to see a pin detach on hot
//   reload and attach again when it is put back. Keep the line `const HOT_LABEL = '…';` as it is;
// - Wide: a button pushed to the right edge, so where it is depends on the width the story renders at;
// - Inbox: a list that scrolls inside its own 160px box (20 messages), with text above and below, for
//   the wheel and for pins whose element is scrolled out of that box.
import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

const HOT_LABEL = 'Save draft';

const box: React.CSSProperties = { fontFamily: 'sans-serif', fontSize: 14, padding: 12 };

function Tall() {
  return (
    <ul style={{ ...box, listStyle: 'none', margin: 0 }}>
      {Array.from({ length: 30 }, (_, index) => (
        <li key={index} style={{ display: 'flex', alignItems: 'center', gap: 12, height: 48 }}>
          <span>Item {index + 1}</span>
          <button type="button">Open item {index + 1}</button>
        </li>
      ))}
    </ul>
  );
}

function Hot() {
  return (
    <div style={box}>
      <h2 style={{ margin: '0 0 12px' }}>Hot reload</h2>
      <button type="button">{HOT_LABEL}</button>
    </div>
  );
}

function Wide() {
  return (
    <div style={{ ...box, display: 'flex', alignItems: 'center', gap: 8 }}>
      <span>Left</span>
      <button type="button" style={{ marginLeft: 'auto' }}>
        Right edge
      </button>
    </div>
  );
}

function Inbox() {
  return (
    <div style={box}>
      <h2 style={{ margin: '0 0 8px' }}>Inbox</h2>
      <ul
        data-testid="inbox-list"
        style={{ height: 160, overflowY: 'auto', margin: 0, padding: 0, listStyle: 'none', border: '1px solid #ccc' }}
      >
        {Array.from({ length: 20 }, (_, index) => (
          <li key={index} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 40, padding: '0 8px' }}>
            <span>Message {index + 1}</span>
            <button type="button">Reply to message {index + 1}</button>
          </li>
        ))}
      </ul>
      <p style={{ margin: '8px 0 0' }}>Footer under the list</p>
    </div>
  );
}

const meta = { title: 'Checks/Comment targets', component: Tall } satisfies Meta<typeof Tall>;
export default meta;

type Story = StoryObj<typeof meta>;

export const TallList: Story = {};
export const HotLabel: Story = { render: () => <Hot /> };
export const RightEdge: Story = { render: () => <Wide /> };
export const InnerScroll: Story = { render: () => <Inbox /> };
