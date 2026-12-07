/**
 * "Back to <collection>": a toolbar button shown on a story opened from a collection page's frame
 * (double-click on its title, or its Open button). It goes back to the collection with that frame
 * selected again. It goes away once any collection page is open again.
 */
import React, { useSyncExternalStore } from 'react';

import { Button } from 'storybook/internal/components';
import { ArrowLeftIcon } from '@storybook/icons';
import { useStorybookApi, useStorybookState } from 'storybook/manager-api';

import { collectionStoryId } from '../collection-entry';
import type { FrameSelectionManager } from './frame-selection';

export function BackToCollectionTool({ selection }: { selection: FrameSelectionManager }) {
  const api = useStorybookApi();
  const { storyId } = useStorybookState();
  const target = useSyncExternalStore(selection.subscribe, selection.returnTarget);
  if (!target) return null;
  const collection = collectionStoryId(target.collectionId);
  if (storyId === collection) return null;
  const name = (api.getData(collection) as { name?: string } | undefined)?.name ?? target.collectionId;
  return (
    <Button
      variant="ghost"
      padding="small"
      ariaLabel={`Back to ${name}`}
      tooltip={`Back to the ${name} canvas`}
      data-colab-back-to-collection={target.collectionId}
      onClick={() => selection.back()}
    >
      <ArrowLeftIcon />
      Back to {name}
    </Button>
  );
}
