/**
 * The Collections toolbar menu: actions for the open collection, every collection (with counts, and broken files
 * marked), and "New collection". Built from `ActionList` like Storybook's own toolbar and sidebar menus
 * (`code/core/src/manager/components/preview/tools/zoom.tsx`, `.../sidebar/Menu.tsx`).
 */
import React from 'react';

import { ActionList } from 'storybook/internal/components';
import { AlertIcon, CategoryIcon, EditIcon, PlusIcon, TrashIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { collectionNameKey } from '../collection-entry';
import { isCollectionId } from '../collection-file';
import type { CollectionSummary, InvalidCollection } from '../channel';
import type { CollectionListingState } from './use-collection-listing';
import { collectionDetails, duplicateNames } from './wording';

interface CollectionMenuProps {
  listing: CollectionListingState;
  /** File id of the collection being shown, if any. */
  currentFileId?: string;
  onOpen: (fileId: string) => void;
  onNew: () => void;
  onRename: (collection: CollectionSummary) => void;
  onDelete: (target: { collection?: CollectionSummary; invalid?: InvalidCollection }) => void;
}

const Container = styled.div({
  minWidth: 260,
  maxWidth: 340,
});

const ScrollList = styled(ActionList)({
  maxHeight: 320,
  overflowY: 'auto',
});

const Muted = styled.div(({ theme }) => ({
  padding: '8px 12px',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
}));

const Warning = styled(AlertIcon)(({ theme }) => ({ color: theme.color.warning }));

export function CollectionMenu({ listing, currentFileId, onOpen, onNew, onRename, onDelete }: CollectionMenuProps) {
  const collections = listing.status === 'ready' ? listing.listing.collections : [];
  const invalid = listing.status === 'ready' ? listing.listing.invalid : [];
  const current = collections.find((collection) => collection.id === currentFileId);
  const duplicates = duplicateNames(collections);
  // The store can only delete files named like a collection id; others must be removed by hand.
  const currentInvalid = invalid.find((file) => file.id === currentFileId && isCollectionId(file.id));

  return (
    <Container>
      {(current || currentInvalid) && (
        <ActionList aria-label="This collection">
          {current && (
            <ActionList.Item>
              <ActionList.Action ariaLabel={false} onClick={() => onRename(current)}>
                <ActionList.Icon>
                  <EditIcon />
                </ActionList.Icon>
                <ActionList.Text>Rename collection…</ActionList.Text>
              </ActionList.Action>
            </ActionList.Item>
          )}
          <ActionList.Item>
            <ActionList.Action
              ariaLabel={false}
              onClick={() => onDelete(current ? { collection: current } : { invalid: currentInvalid })}
            >
              <ActionList.Icon>
                <TrashIcon />
              </ActionList.Icon>
              <ActionList.Text>Delete collection…</ActionList.Text>
            </ActionList.Action>
          </ActionList.Item>
        </ActionList>
      )}

      {listing.status === 'loading' && <Muted>Loading collections…</Muted>}
      {listing.status === 'error' && (
        <Muted role="alert">
          Can&apos;t reach the collection server. Collections need the Storybook dev server. ({listing.message})
        </Muted>
      )}
      {listing.status === 'ready' && collections.length + invalid.length === 0 && (
        <Muted>No collections yet. Create one to arrange live stories side by side and comment on them.</Muted>
      )}
      {collections.length + invalid.length > 0 && (
        <ScrollList aria-label="Collections">
          {collections.map((collection) => (
            <ActionList.Item key={collection.id} active={collection.id === currentFileId}>
              <ActionList.Action
                ariaLabel={false}
                aria-current={collection.id === currentFileId ? 'page' : undefined}
                onClick={() => onOpen(collection.id)}
              >
                <ActionList.Icon>
                  <CategoryIcon />
                </ActionList.Icon>
                <ActionList.Text>
                  <span>{collection.name}</span>
                  <small>
                    {collectionDetails(collection, { showFile: duplicates.has(collectionNameKey(collection.name)) })}
                  </small>
                </ActionList.Text>
              </ActionList.Action>
            </ActionList.Item>
          ))}
          {invalid.map((file) => (
            <ActionList.Item key={`invalid:${file.file}`} active={file.id === currentFileId}>
              <ActionList.Action
                ariaLabel={false}
                aria-current={file.id === currentFileId ? 'page' : undefined}
                onClick={() => onOpen(file.id)}
              >
                <ActionList.Icon>
                  <Warning />
                </ActionList.Icon>
                <ActionList.Text>
                  <span>{file.file}</span>
                  <small>Can&apos;t be read</small>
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
