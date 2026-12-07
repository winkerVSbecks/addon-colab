/**
 * The menu the "Add to collection" toolbar button opens: every collection, to add the open story to,
 * and "New collection…", which makes a collection with the story already in it. With no collections
 * yet, "New collection…" is the way to start, so a new project needs no trip to the Collections menu.
 */
import React from 'react';

import { ActionList } from 'storybook/internal/components';
import { GridIcon, PlusIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { CollectionSummary } from '../channel';
import type { CollectionListingState } from './use-collection-listing';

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

interface AddToCollectionMenuProps {
  listing: CollectionListingState;
  onAdd: (collection: CollectionSummary) => void;
  /** Make a new collection with the story in it. */
  onNew: () => void;
}

export function AddToCollectionMenu({ listing, onAdd, onNew }: AddToCollectionMenuProps) {
  const collections = listing.status === 'ready' ? listing.listing.collections : [];

  return (
    <Container>
      <Heading>Add this story to a collection</Heading>
      {listing.status === 'loading' && <Muted>Loading collections…</Muted>}
      {listing.status === 'error' && <Muted role="alert">Collections need the Storybook dev server.</Muted>}
      {listing.status === 'ready' && collections.length === 0 && (
        <Muted>No collections yet. Start one with this story.</Muted>
      )}
      {collections.length > 0 && (
        <ScrollList aria-label="Collections">
          {collections.map((collection) => (
            <ActionList.Item key={collection.id}>
              <ActionList.Action ariaLabel={false} onClick={() => onAdd(collection)}>
                <ActionList.Icon>
                  <GridIcon />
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
      <ActionList>
        <ActionList.Item>
          <ActionList.Action ariaLabel={false} onClick={onNew} disabled={listing.status === 'error'}>
            <ActionList.Icon>
              <PlusIcon />
            </ActionList.Icon>
            <ActionList.Text>New collection…</ActionList.Text>
          </ActionList.Action>
        </ActionList.Item>
      </ActionList>
    </Container>
  );
}
