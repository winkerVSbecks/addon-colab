export const ADDON_ID = 'addon-colab';

/** The Comments panel on story pages. */
export const COMMENTS_PANEL_ID = `${ADDON_ID}/comments`;

/** Sidebar drag data. The story id is always present and only composed rows carry a ref. */
export const STORY_REF_DRAG_TYPE = 'application/x-colab-ref';
export const STORY_DRAG_TYPE = 'application/x-storybook-story';

export function readStoryDrop(data: Pick<DataTransfer, 'getData'>) {
  const storyId = data.getData(STORY_DRAG_TYPE).trim();
  const refId = data.getData(STORY_REF_DRAG_TYPE).trim();
  return storyId ? { storyId, refId: refId || undefined } : undefined;
}

/**
 * Manager → collection page: a story drag from the sidebar started (`true`) or ended (`false`). The
 * page turns pointer events off on every story iframe for the whole drag, so the drag and its drop
 * reach the page even over a paused story that takes the pointer (`frame/paused-frame.ts`).
 */
export const STORY_DRAG_EVENT = `${ADDON_ID}/story-drag`;

/** Same-origin notification to a preview that is already holding a collection cover. */
export const COLLECTION_RETARGET = `${ADDON_ID}/collection-retarget`;
