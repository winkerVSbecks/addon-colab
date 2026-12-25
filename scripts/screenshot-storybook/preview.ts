import type { Preview } from '@storybook/react-vite';

import preview from '../../.storybook/preview';

// The repository's own preview without its theme and locale globals: their toolbar controls are this
// repository's demo, not something a reader gets with the addon.
export default { ...(preview as Preview), globalTypes: undefined, initialGlobals: undefined } satisfies Preview;
