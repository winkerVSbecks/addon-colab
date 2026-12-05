import { describe, expect, it } from 'vitest';

import { allModes } from '../.storybook/modes';
import preview from '../.storybook/preview';

// Chromatic sizes a mode's snapshot itself. When a mode names a viewport by key, Chromatic looks the
// key up in `parameters.viewport.options` and needs whole-px sizes there; an unknown key stalled the
// build at "Verifying your Storybook" (Build verification timed out).
describe('Chromatic modes in .storybook/modes.ts', () => {
  const options = (preview.parameters?.viewport as { options?: Record<string, { styles: Record<string, string> }> })
    ?.options;

  for (const [name, mode] of Object.entries(allModes)) {
    if (!('viewport' in mode) || typeof mode.viewport !== 'string') continue;
    it(`"${name}" names a viewport the preview defines in px`, () => {
      const option = options?.[mode.viewport];
      expect(option, `parameters.viewport.options.${mode.viewport}`).toBeDefined();
      expect(option!.styles.width).toMatch(/^\d+px$/);
      expect(option!.styles.height).toMatch(/^\d+px$/);
    });
  }
});
