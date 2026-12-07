import type { Decorator, Preview } from '@storybook/react-vite';
import { createElement } from 'react';

/**
 * Shows the demo `theme` and `locale` globals on every story, so switching them (from Storybook's
 * toolbar, or the collection toolbar on a collection page) visibly changes each story. The collection
 * page itself is left alone.
 */
const withDemoGlobals: Decorator = (Story, { globals, parameters }) => {
  if (parameters.colabCollection) return Story();
  const dark = globals.theme === 'dark';
  return createElement(
    'div',
    {
      lang: globals.locale,
      'data-demo-theme': globals.theme,
      style: dark ? { background: '#1b1c1d', color: '#f6f9fc', padding: 16 } : undefined,
    },
    createElement(Story),
  );
};

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/,
      },
    },
  },
  globalTypes: {
    theme: {
      description: 'Theme for the example components',
      toolbar: {
        title: 'Theme',
        icon: 'paintbrush',
        items: [
          { value: 'light', title: 'Light', icon: 'sun' },
          { value: 'dark', title: 'Dark', icon: 'moon' },
        ],
        dynamicTitle: true,
      },
    },
    locale: {
      description: 'Locale for the example components',
      toolbar: {
        icon: 'globe',
        items: [
          { value: 'en', title: 'English', right: 'EN' },
          { value: 'fr', title: 'Français', right: 'FR' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    background: { value: 'light' },
    theme: 'light',
    locale: 'en',
  },
  decorators: [withDemoGlobals],
};

export default preview;
