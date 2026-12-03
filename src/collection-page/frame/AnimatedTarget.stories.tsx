/**
 * A story with a running CSS animation, for the story frame stories and browser check: framed and
 * frozen, its animation must be paused.
 */
import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

function Spinner() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: 'sans-serif' }}>
      <style>{'@keyframes colab-spin { to { transform: rotate(360deg); } }'}</style>
      <div
        data-spinner=""
        style={{
          width: 32,
          height: 32,
          borderRadius: '50%',
          border: '4px solid #d9e8f2',
          borderTopColor: '#029cfd',
          animation: 'colab-spin 1s linear infinite',
        }}
      />
      Spinning
    </div>
  );
}

const meta = {
  title: 'Addon/Story frame/Animated target',
  component: Spinner,
  parameters: { chromatic: { disableSnapshot: true } },
} satisfies Meta<typeof Spinner>;
export default meta;

export const Spinning: StoryObj<typeof meta> = {};
