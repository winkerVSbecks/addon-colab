/**
 * "View modes" (`src/modes-view.ts`): a toolbar button, shown only while a story with Chromatic modes is
 * open, that shows its modes side by side on its own page (the collection page on an unsaved collection),
 * and hides them again. It sets the `colabModes` global to the story's id; the preview does the rest.
 *
 * `registerViewModes` adds the button, clears the global when another story is selected, and opens a
 * collection the modes page saved.
 */
import React from 'react';

import { GLOBALS_UPDATED, SET_GLOBALS, STORY_CHANGED, STORY_RENDERED } from 'storybook/internal/core-events';
import { ToggleButton } from 'storybook/internal/components';
import { MirrorIcon } from '@storybook/icons';
import { type API, addons, types, useGlobals, useParameter, useStorybookState } from 'storybook/manager-api';
import { styled } from 'storybook/theming/emotion';

import type { ChannelLike } from '../channel';
import { isCollectionStoryId } from '../collection-entry';
import { ADDON_ID } from '../constants';
import { waitForEntryReady } from '../entry-ready';
import { MODES_GLOBAL, OPEN_COLLECTION, isModesViewOf, modesViewStoryId } from '../modes-view';
import { storyModes } from '../modes';
import { openCollection } from './navigation';

const VIEW_MODES_TOOL_ID = `${ADDON_ID}/view-modes`;

const Label = styled.span({ marginLeft: 4 });

export interface ViewModesButtonProps {
  /** Whether the story's modes are showing. */
  pressed: boolean;
  /** How many modes the story has. */
  count: number;
  onToggle: () => void;
}

/** The button itself: presentational, so it has stories. */
export function ViewModesButton({ pressed, count, onToggle }: ViewModesButtonProps) {
  return (
    <ToggleButton
      padding="small"
      variant="ghost"
      ariaLabel="View modes"
      tooltip={pressed ? 'Back to the story' : `Show this story's ${count} modes side by side`}
      pressed={pressed}
      onClick={onToggle}
      data-colab-view-modes=""
    >
      <MirrorIcon />
      <Label>Modes</Label>
    </ToggleButton>
  );
}

export function ViewModesTool() {
  const { storyId, viewMode } = useStorybookState();
  const chromatic = useParameter<unknown>('chromatic');
  const viewport = useParameter<unknown>('viewport');
  const [globals, updateGlobals] = useGlobals();

  if (viewMode !== 'story' || !storyId || isCollectionStoryId(storyId)) return null;
  const count = storyModes({ chromatic, viewport }).length;
  if (count === 0) return null;
  const pressed = isModesViewOf(globals, storyId);
  return (
    <ViewModesButton
      pressed={pressed}
      count={count}
      onToggle={() => updateGlobals({ [MODES_GLOBAL]: pressed ? '' : storyId })}
    />
  );
}

/**
 * Adds the button. Works without a collection server too (a static build shows modes, it just cannot
 * save them); `canSave` says whether a saved view can be opened.
 */
export function registerViewModes(api: API, { canSave }: { canSave: boolean }) {
  addons.add(VIEW_MODES_TOOL_ID, {
    type: types.TOOL,
    title: 'View modes',
    match: ({ viewMode }) => viewMode === 'story',
    render: () => <ViewModesTool />,
  });

  // The modes page belongs to one story: picking another one (or opening a link that names another
  // story's modes) goes back to plain stories. The preview already renders that story as itself.
  const clearStale = () => {
    const shown = modesViewStoryId(api.getGlobals());
    const { storyId } = api.getUrlState();
    if (shown && storyId && shown !== storyId) api.updateGlobals({ [MODES_GLOBAL]: '' });
  };
  for (const event of [STORY_CHANGED, STORY_RENDERED, SET_GLOBALS, GLOBALS_UPDATED]) api.on(event, clearStale);

  if (!canSave) return;
  const channel = addons.getChannel() as ChannelLike;
  channel.on(OPEN_COLLECTION, (message: { id?: unknown } | undefined) => {
    if (typeof message?.id !== 'string') return;
    void openCollection(api, message.id, { ready: (storyId) => waitForEntryReady(channel, storyId) });
  });
}
