// A page longer than the screen, for the agent's icon: scripts/check-collection-agent-presence.mjs edits its
// component and stylesheet, and src/collection-page/frame/AgentPresenceBadge.stories.tsx frames it.
import type { Meta, StoryObj } from '@storybook/react-vite';

import { LandingPage } from './LandingPage';

const meta = {
  title: 'Checks/Landing page',
  component: LandingPage,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true } },
} satisfies Meta<typeof LandingPage>;
export default meta;

export const Long: StoryObj<typeof meta> = {};
