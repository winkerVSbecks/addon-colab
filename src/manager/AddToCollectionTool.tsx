/**
 * "Add to collection": a toolbar button, shown while a story is open, whose menu lists the collections.
 * Picking one adds the open story to the end of its list of stories. This is the way in when
 * dragging from the sidebar is awkward (a collapsed component, a trackpad, keyboard use).
 *
 * Built like the Collections menu and Storybook's own zoom tool
 * (`code/core/src/manager/components/preview/tools/zoom.tsx`): a ghost `ToggleButton` opening a
 * `PopoverProvider` with an `ActionList`. Confirms with a manager notification, like the
 * notifications Storybook core and addon-vitest raise, whose click opens the collection.
 */
import React, { useMemo, useState } from 'react';

import { ActionList, PopoverProvider, ToggleButton } from 'storybook/internal/components';
import { CategoryIcon, PlusIcon } from '@storybook/icons';
import { addons, useStorybookApi, useStorybookState } from 'storybook/manager-api';
import { styled } from 'storybook/theming/emotion';

import { collectionStoryId, isCollectionStoryId } from '../collection-entry';
import { type CollectionSummary, type ChannelLike, requestCollection } from '../channel';
import { useCollectionListing } from './use-collection-listing';

const Container = styled.div({ minWidth: 240, maxWidth: 340 });

const Heading = styled.div(({ theme }) => ({
  padding: '8px 12px 4px',
  fontSize: theme.typography.size.s1,
  fontWeight: theme.typography.weight.bold,
  color: theme.textMutedColor,
}));

const Muted = styled.div(({ theme }) => ({
  padding: '8px 12px',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
}));

const ScrollList = styled(ActionList)({ maxHeight: 320, overflowY: 'auto' });

/**
 * Adds `storyId` to the end of the collection's stories (every view shows them in list order). Returns
 * the new item's id.
 */
async function addStoryToCollection(channel: ChannelLike, collectionId: string, storyId: string): Promise<string> {
  const { items } = await requestCollection(channel, 'addItems', { collectionId, items: [{ storyId }] });
  return items[0]!.id;
}

export function AddToCollectionTool() {
  const api = useStorybookApi();
  const { storyId, viewMode } = useStorybookState();
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const listing = useCollectionListing(channel);
  const [open, setOpen] = useState(false);

  if (viewMode !== 'story' || !storyId || isCollectionStoryId(storyId)) return null;
  const collections = listing.status === 'ready' ? listing.listing.collections : [];
  const storyName = (() => {
    try {
      const entry = api.getData(storyId);
      return entry && 'title' in entry ? `${entry.title} › ${entry.name}` : storyId;
    } catch {
      return storyId;
    }
  })();

  const add = async (collection: CollectionSummary) => {
    try {
      await addStoryToCollection(channel, collection.id, storyId);
      api.addNotification({
        id: `addon-colab/added-${collection.id}`,
        content: {
          headline: `Added to ${collection.name}`,
          subHeadline: `${storyName}. Click to open the collection.`,
        },
        icon: <CategoryIcon />,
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
    <PopoverProvider
      ariaLabel="Add to collection"
      placement="bottom-end"
      padding={0}
      visible={open}
      onVisibleChange={setOpen}
      popover={({ onHide }) => (
        <Container>
          <Heading>Add this story to a collection</Heading>
          {listing.status === 'loading' && <Muted>Loading collections…</Muted>}
          {listing.status === 'error' && <Muted role="alert">Collections need the Storybook dev server.</Muted>}
          {listing.status === 'ready' && collections.length === 0 && (
            <Muted>No collections yet. Create one from the Collections menu in the toolbar.</Muted>
          )}
          {collections.length > 0 && (
            <ScrollList aria-label="Collections">
              {collections.map((collection) => (
                <ActionList.Item key={collection.id}>
                  <ActionList.Action
                    ariaLabel={false}
                    onClick={() => {
                      onHide();
                      void add(collection);
                    }}
                  >
                    <ActionList.Icon>
                      <CategoryIcon />
                    </ActionList.Icon>
                    <ActionList.Text>
                      <span>{collection.name}</span>
                      <small>{`${collection.id}.json`}</small>
                    </ActionList.Text>
                  </ActionList.Action>
                </ActionList.Item>
              ))}
            </ScrollList>
          )}
        </Container>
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
  );
}
