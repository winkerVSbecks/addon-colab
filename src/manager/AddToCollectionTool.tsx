/**
 * "Add to collection": a toolbar button, shown while a story is open, whose menu lists the collections.
 * Picking one adds the open story to the end of its list of stories. This is the way in when
 * dragging from the sidebar is awkward (a collapsed component, a trackpad, keyboard use).
 * "New collection…" creates a collection and adds the story to it in one step, so a new project
 * does not have to make a collection from the Collections menu first.
 *
 * Built like the Collections menu and Storybook's own zoom tool
 * (`code/core/src/manager/components/preview/tools/zoom.tsx`): a ghost `ToggleButton` opening a
 * `PopoverProvider` with an `ActionList`. Confirms with a manager notification, like the
 * notifications Storybook core and addon-vitest raise, whose click opens the collection.
 */
import React, { useMemo, useState } from 'react';

import { PopoverProvider, ToggleButton } from 'storybook/internal/components';
import { GridIcon, PlusIcon } from '@storybook/icons';
import { addons, useStorybookApi, useStorybookState } from 'storybook/manager-api';

import { collectionStoryId, isCollectionStoryId } from '../collection-entry';
import { type ChannelLike, requestCollection } from '../channel';
import { AddToCollectionMenu } from './AddToCollectionMenu';
import { CollectionNameDialog } from './CollectionDialogs';
import { useCollectionListing } from './use-collection-listing';
import { suggestedCollectionName } from './wording';

/**
 * Adds `storyId` to the end of the collection's stories (every view shows them in list order). Returns
 * the new item's id.
 */
async function addStoryToCollection(
  channel: ChannelLike,
  collectionId: string,
  storyId: string,
  refId?: string,
): Promise<string> {
  const { items } = await requestCollection(channel, 'addItems', { collectionId, items: [{ storyId, refId }] });
  return items[0]!.id;
}

export function AddToCollectionTool() {
  const api = useStorybookApi();
  const { storyId, viewMode, refId } = useStorybookState();
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const listing = useCollectionListing(channel);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  if (viewMode !== 'story' || !storyId || isCollectionStoryId(storyId)) return null;
  const entry = (() => {
    try {
      const data = api.getData(storyId, refId);
      return data && 'title' in data ? { title: data.title, name: data.name } : undefined;
    } catch {
      return undefined;
    }
  })();
  const storyName = entry ? `${entry.title} › ${entry.name}` : storyId;

  const add = async (collection: { id: string; name: string }) => {
    try {
      await addStoryToCollection(channel, collection.id, storyId, refId);
      api.addNotification({
        id: `addon-colab/added-${collection.id}`,
        content: {
          headline: `Added to ${collection.name}`,
          subHeadline: `${storyName}. Click to open the collection.`,
        },
        icon: <GridIcon />,
        duration: 6000,
        onClick: ({ onDismiss }) => {
          onDismiss();
          api.selectStory(collectionStoryId(collection.id));
        },
      });
    } catch (error) {
      api.addNotification({
        id: `addon-colab/add-failed-${collection.id}`,
        content: {
          headline: `Couldn't add to ${collection.name}`,
          subHeadline: error instanceof Error ? error.message : String(error),
        },
        duration: 8000,
      });
    }
  };

  return (
    <>
      <PopoverProvider
        ariaLabel="Add to collection"
        placement="bottom-end"
        padding={0}
        visible={open}
        onVisibleChange={setOpen}
        popover={({ onHide }) => (
          <AddToCollectionMenu
            listing={listing}
            onAdd={(collection) => {
              onHide();
              void add(collection);
            }}
            onNew={() => {
              onHide();
              setCreating(true);
            }}
          />
        )}
      >
        <ToggleButton
          padding="small"
          variant="ghost"
          ariaLabel="Add to collection"
          tooltip="Add this story to a collection"
          pressed={open}
        >
          <PlusIcon />
        </ToggleButton>
      </PopoverProvider>

      <CollectionNameDialog
        mode="create"
        open={creating}
        onOpenChange={setCreating}
        initialName={suggestedCollectionName(entry?.title)}
        storyName={storyName}
        onSubmit={async (name) => {
          // A failed create keeps the dialog open with its error. Once the collection exists the dialog
          // closes, and adding the story reports like any other add, so a retry never makes a second one.
          const collection = await requestCollection(channel, 'create', { name });
          void add(collection);
        }}
      />
    </>
  );
}
