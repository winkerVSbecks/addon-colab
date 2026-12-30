/**
 * "Apply to all stories" in a story's viewport menu: the viewport the story renders at, as a
 * collection viewport choice, and whether applying it would change how any story renders.
 *
 * Applying sets the collection viewport and clears every story's own choice in this collection; a
 * viewport set in a story file still wins, so those stories never count as changed.
 */
import { isLocalItem, type StoryItem, type ViewportChoice } from '../../collection-file';
import { type OwnViewport, type ViewportOption, resolveStoryViewport } from '../../viewports';

interface Context {
  /** Each story's own viewport from its story file, by story id (`null` or absent: none). */
  own: ReadonlyMap<string, OwnViewport | null>;
  collection: ViewportChoice | undefined;
  options: readonly ViewportOption[];
}

/**
 * The choice that makes the collection render at the viewport `item` renders at now: its own choice,
 * its story file's viewport (by name when the project's option has the same width, else as a width),
 * the collection's, or `null` for Auto.
 */
export function viewportToApply(item: StoryItem, { own, collection, options }: Context): ViewportChoice | null {
  const resolved = resolveStoryViewport({
    item: item.viewport,
    story: isLocalItem(item) ? (own.get(item.storyId) ?? undefined) : undefined,
    collection,
    options,
  });
  if (resolved.source === 'item') return item.viewport!;
  if (resolved.source === 'collection') return collection!;
  if (resolved.source === 'view' || resolved.width === undefined) return null;
  const option = options.find((entry) => entry.key === resolved.key);
  return option && option.width === resolved.width ? { name: option.key } : { width: resolved.width };
}

/** Whether every story already renders at what applying `choice` to all stories gives it. */
export function rendersEverywhere(
  choice: ViewportChoice | null,
  items: readonly StoryItem[],
  { own, collection, options }: Context,
): boolean {
  return items.every((item) => {
    const story = isLocalItem(item) ? (own.get(item.storyId) ?? undefined) : undefined;
    const now = resolveStoryViewport({ item: item.viewport, story, collection, options });
    const after = resolveStoryViewport({ story, collection: choice ?? undefined, options });
    return now.width === after.width && now.global === after.global;
  });
}
