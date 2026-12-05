import type { Preview } from '@storybook/react-vite';

import { MINIMAL_VIEWPORTS } from '../src/viewports';
import './demo-theme.css';

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/,
      },
    },
    // Storybook's default viewports, spelled out. Chromatic sizes a mode's snapshot from
    // `parameters.viewport.options` when the mode names a viewport by key (`modes.ts`: `mobile1`,
    // `desktop`); without this list it cannot, and the build stalls at "Verifying your Storybook".
    // The toolbar and CoLab see the same list as before. Copied (src/viewports.ts), not imported from
    // `storybook/viewport`, which makes Vite reload the dev preview.
    viewport: { options: MINIMAL_VIEWPORTS },
  },
  initialGlobals: {
    background: { value: 'light' },
    theme: 'light',
  },
  // The demo's theme (light or dark), so the example stories have something for their modes to change
  // (`modes.ts`). The example stories follow it (below), and so do the addon's own UI stories
  // (`src/stories-support.tsx`).
  globalTypes: {
    theme: {
      description: 'Theme of the example stories and the addon UI',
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
