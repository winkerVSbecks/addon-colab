// Storybook config for the README screenshots (`pnpm screenshots`). It loads the addon straight
// from src/ (through the browser checks' local preset), shows only the example stories, and keeps
// collections in its own throwaway folder ($COLAB_CHECK_COLLECTION_DIR, set by
// scripts/readme-screenshots.mjs), never in .storybook/collections.
import { defineMain } from '@storybook/react-vite/node';

const collectionDir = process.env.COLAB_CHECK_COLLECTION_DIR;
if (!collectionDir) throw new Error('COLAB_CHECK_COLLECTION_DIR is not set; start this config with `pnpm screenshots`');

const config = defineMain({
  stories: ['../../src/stories/*.stories.@(js|jsx|ts|tsx)'],
  addons: [
    '@storybook/addon-docs',
    { name: import.meta.resolve('../check-storybook/local-preset.ts'), options: { collectionDir } },
  ],
  framework: '@storybook/react-vite',
  // Storybook's "Get started" checklist would push the collections down in every shot.
  features: { sidebarOnboardingChecklist: false },
});

export default config;
