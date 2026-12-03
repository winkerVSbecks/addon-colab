/**
 * Each story's own viewport, the one it renders at on its own Storybook page: its `viewport` global
 * from the story or its component (`storyGlobals`), else the project's (`initialGlobals`), resolved
 * against the viewport list the story sees (`parameters.viewport.options`).
 *
 * The canvas page is itself a Storybook preview, so the story is prepared with the preview's public
 * `loadStory` (the index has no globals or parameters). Results are kept for the page's lifetime.
 */
import { useEffect, useState } from 'react';

import { type OwnViewport, type StorybookViewportMap, ownViewport } from '../../viewports';

/** The parts of a prepared story this reads. */
interface PreparedStoryLike {
  storyGlobals?: Record<string, unknown>;
  parameters?: { viewport?: { options?: StorybookViewportMap; disable?: boolean } };
}

interface PreviewLike {
  loadStory: (selection: { storyId: string }) => Promise<PreparedStoryLike>;
}

function currentPreview(): PreviewLike | undefined {
  const preview = (globalThis as { __STORYBOOK_PREVIEW__?: Partial<PreviewLike> }).__STORYBOOK_PREVIEW__;
  return preview && typeof preview.loadStory === 'function' ? (preview as PreviewLike) : undefined;
}

/** A story's own viewport from its prepared story; `projectGlobal` is the project's `initialGlobals.viewport`. */
export function preparedStoryViewport(story: PreparedStoryLike, projectGlobal: unknown): OwnViewport | undefined {
  const globals = story.storyGlobals ?? {};
  const global = 'viewport' in globals ? globals.viewport : projectGlobal;
  const config = story.parameters?.viewport;
  return ownViewport(global, config?.options, { disabled: config?.disable === true });
}

/** `null`: the story has no viewport of its own (or could not be loaded). */
const cache = new Map<string, Promise<OwnViewport | null>>();

function load(storyId: string, projectGlobal: unknown): Promise<OwnViewport | null> {
  const key = `${storyId}\n${JSON.stringify(projectGlobal ?? null)}`;
  let pending = cache.get(key);
  if (!pending) {
    const preview = currentPreview();
    pending = preview
      ? preview.loadStory({ storyId }).then(
          (story) => preparedStoryViewport(story, projectGlobal) ?? null,
          () => null,
        )
      : Promise.resolve(null);
    cache.set(key, pending);
  }
  return pending;
}

/**
 * The own viewport of each story, by story id: `null` for none, absent while it is being read. A
 * frame waits for its story's entry so it loads once, at its final size and URL.
 */
export function useStoryViewports(
  storyIds: readonly string[],
  projectGlobal: unknown,
): ReadonlyMap<string, OwnViewport | null> {
  const [known, setKnown] = useState<ReadonlyMap<string, OwnViewport | null>>(() => new Map());
  const wanted = [...new Set(storyIds)].sort().join('\n');
  const globalKey = JSON.stringify(projectGlobal ?? null);

  useEffect(() => {
    let active = true;
    for (const storyId of wanted ? wanted.split('\n') : []) {
      void load(storyId, projectGlobal).then((viewport) => {
        if (!active) return;
        setKnown((current) => {
          if (current.has(storyId) && current.get(storyId) === viewport) return current;
          const next = new Map(current);
          next.set(storyId, viewport);
          return next;
        });
      });
    }
    return () => {
      active = false;
    };
    // projectGlobal is read through globalKey, so an equal object does not start it again.
  }, [wanted, globalKey]);

  return known;
}
