/**
 * The demo's Chromatic modes (https://www.chromatic.com/docs/modes/): named sets of globals a story
 * is rendered with. Stories pick theirs in `parameters.chromatic.modes`; Chromatic snapshots each one,
 * and CoLab's collection page shows a frame per mode. `theme` is the demo's own global (see
 * `preview.ts`; the addon's own UI stories follow it too), `backgrounds` Storybook's, and `viewport` a
 * key in Storybook's viewport list.
 */
export const allModes = {
  'light mobile': { theme: 'light', viewport: 'mobile1' },
  'dark mobile': { theme: 'dark', backgrounds: { value: 'dark' }, viewport: 'mobile1' },
  'light desktop': { theme: 'light', viewport: 'desktop' },
  'dark desktop': { theme: 'dark', backgrounds: { value: 'dark' }, viewport: 'desktop' },
  light: { theme: 'light' },
  dark: { theme: 'dark', backgrounds: { value: 'dark' } },
} as const;

/**
 * Light and dark, for the addon's own UI stories (`src/stories-support.tsx` themes them from the `theme`
 * global): set as `parameters.chromatic.modes` on their components.
 */
export const lightAndDark = { light: allModes.light, dark: allModes.dark };
