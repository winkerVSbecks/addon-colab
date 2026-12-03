// Storybook config for the browser checks (`pnpm check:browser`). It loads the addon straight from
// src/ and keeps collections in its own throwaway folder ($COLAB_CHECK_COLLECTION_DIR, set by
// scripts/run-browser-checks.mjs), never in .storybook/collections.
import { defineMain } from '@storybook/react-vite/node';

const collectionDir = process.env.COLAB_CHECK_COLLECTION_DIR;
if (!collectionDir)
  throw new Error('COLAB_CHECK_COLLECTION_DIR is not set; start this config with `pnpm check:browser`');

const config = defineMain({
  stories: ['../../src/**/*.stories.@(js|jsx|ts|tsx)', '../fixtures/*.stories.tsx'],
  addons: ['@storybook/addon-docs', { name: import.meta.resolve('./local-preset.ts'), options: { collectionDir } }],
  framework: '@storybook/react-vite',
});

export default config;
