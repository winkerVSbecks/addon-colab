import { addons } from 'storybook/preview-api';
import type { ProjectAnnotations, Renderer } from 'storybook/internal/types';

import type { ChannelLike } from './channel';
import { withCollectionRoute } from './collection-page/decorator';
import { installEntryReady } from './collection-page/entry-ready';
import { MODES_GLOBAL } from './modes-view';

// Collection entries open without Storybook's error page while the preview's map of story files catches
// up (src/entry-ready.ts). Only adds retries. Waits for the real channel: before one is installed,
// `getChannel()` returns a mock that would never receive anything.
const install = (channel: unknown) => installEntryReady(channel as ChannelLike);
if (addons.hasChannel()) install(addons.getChannel());
else void addons.ready().then(install);

const preview: ProjectAnnotations<Renderer> = {
  // Collection entries render the collection page; a story whose modes are being viewed (the toolbar's
  // View modes button) renders its modes page; other stories are untouched.
  decorators: [withCollectionRoute],
  // Storybook only accepts globals it knows. Empty: no story's modes are being viewed.
  initialGlobals: { [MODES_GLOBAL]: '' },
};

export default preview;
