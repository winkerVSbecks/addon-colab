import { defineMain } from '@storybook/react-vite/node';

const config = defineMain({
  stories: [
    '../src/**/*.stories.@(js|jsx|ts|tsx)',
    // Framed by the collection page stories (comments, viewports, the agent); shared with the browser checks.
    '../scripts/fixtures/@(CommentTargets|LandingPage|Viewports).stories.tsx',
  ],
  addons: ['@storybook/addon-docs', '@storybook/addon-vitest', import.meta.resolve('./local-preset.ts')],
  framework: '@storybook/react-vite',
});

export default config;
