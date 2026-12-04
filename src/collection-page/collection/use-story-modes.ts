/**
 * Each story's Chromatic modes (`parameters.chromatic.modes`, see `src/modes.ts`).
 *
 * The collection page is itself a Storybook preview, so the story is prepared with the preview's public
 * `loadStory`, which merges the project's, the component's and the story's parameters (the index has no
 * parameters). Results are kept for the page's lifetime.
 */
import { useEffect, useState } from 'react';

import { type ModeParameters, type StoryMode, storyModes } from '../../modes';

interface PreviewLike {
  loadStory: (selection: { storyId: string }) => Promise<{ parameters?: ModeParameters }>;
}

function currentPreview(): PreviewLike | undefined {
  const preview = (globalThis as { __STORYBOOK_PREVIEW__?: Partial<PreviewLike> }).__STORYBOOK_PREVIEW__;
  return preview && typeof preview.loadStory === 'function' ? (preview as PreviewLike) : undefined;
}

/** An empty list when the story has no modes or could not be loaded. */
const cache = new Map<string, Promise<readonly StoryMode[]>>();

/** A story's modes, loaded once per page. */
export function loadStoryModes(storyId: string): Promise<readonly StoryMode[]> {
  let pending = cache.get(storyId);
  if (!pending) {
    const preview = currentPreview();
    pending = preview
      ? preview.loadStory({ storyId }).then(
          (story) => storyModes(story.parameters),
          () => [],
        )
      : Promise.resolve([]);
    cache.set(storyId, pending);
  }
  return pending;
}

/** For tests: forget the loaded modes. */
export function clearStoryModesCache() {
  cache.clear();
}

/** The modes of each story, by story id: an empty list for none, absent while they are being read. */
export function useStoryModes(storyIds: readonly string[]): ReadonlyMap<string, readonly StoryMode[]> {
  const [known, setKnown] = useState<ReadonlyMap<string, readonly StoryMode[]>>(() => new Map());
  const wanted = [...new Set(storyIds)].sort().join('\n');

  useEffect(() => {
    let active = true;
    for (const storyId of wanted ? wanted.split('\n') : []) {
      void loadStoryModes(storyId).then((modes) => {
        if (!active) return;
        setKnown((current) => {
          if (current.get(storyId) === modes) return current;
          const next = new Map(current);
          next.set(storyId, modes);
          return next;
        });
      });
    }
    return () => {
      active = false;
    };
  }, [wanted]);

  return known;
}
