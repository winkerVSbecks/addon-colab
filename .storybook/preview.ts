import type { Preview } from '@storybook/react-vite';

import './demo-theme.css';

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/,
      },
    },
  },
  initialGlobals: {
    background: { value: 'light' },
    theme: 'light',
  },
  // The demo's theme (light or dark), so the example stories have something for their modes to change
  // (`modes.ts`). Only the example stories follow it.
  globalTypes: {
    theme: {
      description: 'Theme of the example stories',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    (Story, context) => {
      if (context.title.startsWith('Example/') && typeof document !== 'undefined') {
        document.documentElement.dataset.demoTheme = context.globals.theme === 'dark' ? 'dark' : 'light';
      }
      return Story();
    },
  ],
};

export default preview;
