/**
 * The Collections toolbar tool: a menu button (like Storybook's zoom tool) that opens `CollectionMenu`, plus
 * the dialogs it starts. Collections themselves are listed and opened from the sidebar too, where each
 * collection is an entry under "Collections".
 */
import React, { useMemo, useState } from 'react';

import { PopoverProvider, ToggleButton } from 'storybook/internal/components';
import { CategoryIcon } from '@storybook/icons';
import { addons, useStorybookApi, useStorybookState } from 'storybook/manager-api';

import { collectionStoryId } from '../collection-entry';
import { type CollectionSummary, type ChannelLike, type InvalidCollection, requestCollection } from '../channel';
import { waitForEntryReady } from '../entry-ready';
import { CollectionDeleteDialog, CollectionNameDialog } from './CollectionDialogs';
import { CollectionMenu } from './CollectionMenu';
import { leaveCollection, openCollection } from './navigation';
import { useSyncManagerTheme } from './theme';
import { useCollectionListing } from './use-collection-listing';

type Dialog =
  | { kind: 'none' }
  | { kind: 'create' }
  | { kind: 'rename'; collection: CollectionSummary }
  | { kind: 'delete'; collection?: CollectionSummary; invalid?: InvalidCollection };

export function CollectionTool() {
  const api = useStorybookApi();
  const { storyId } = useStorybookState();
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const listing = useCollectionListing(channel);
  useSyncManagerTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' });
  const close = (open: boolean) => !open && setDialog({ kind: 'none' });

  const currentFileId = useMemo(() => {
    if (listing.status !== 'ready' || !storyId) return undefined;
    const { collections: collections, invalid } = listing.listing;
    return [...collections, ...invalid].find((item) => collectionStoryId(item.id) === storyId)?.id;
  }, [listing, storyId]);

  const deleting = dialog.kind === 'delete' ? (dialog.collection ?? dialog.invalid) : undefined;

  return (
    <>
      <PopoverProvider
        ariaLabel="Collections"
        placement="bottom-end"
        padding={0}
        visible={menuOpen}
        onVisibleChange={setMenuOpen}
        popover={({ onHide }) => (
          <CollectionMenu
            listing={listing}
            currentFileId={currentFileId}
            onOpen={(fileId) => {
              onHide();
              api.selectStory(collectionStoryId(fileId));
            }}
            onNew={() => {
              onHide();
              setDialog({ kind: 'create' });
            }}
            onRename={(collection) => {
              onHide();
              setDialog({ kind: 'rename', collection });
            }}
            onDelete={(target) => {
              onHide();
              setDialog({ kind: 'delete', ...target });
            }}
          />
        )}
      >
        <ToggleButton
          padding="small"
          variant="ghost"
          ariaLabel="Collections"
          tooltip="Collections: new, rename, delete"
          pressed={menuOpen}
        >
          <CategoryIcon />
        </ToggleButton>
      </PopoverProvider>

      <CollectionNameDialog
        mode="create"
        open={dialog.kind === 'create'}
        onOpenChange={close}
        onSubmit={async (name) => {
          const collection = await requestCollection(channel, 'create', { name });
          // Open it once the preview can load it, so Storybook never shows its error page for it.
          void openCollection(api, collection.id, { ready: (storyId) => waitForEntryReady(channel, storyId) });
        }}
      />
      <CollectionNameDialog
        mode="rename"
        open={dialog.kind === 'rename'}
        initialName={dialog.kind === 'rename' ? dialog.collection.name : ''}
        onOpenChange={close}
        onSubmit={(name) =>
          dialog.kind === 'rename'
            ? requestCollection(channel, 'rename', { id: dialog.collection.id, name })
            : Promise.resolve()
        }
      />
      <CollectionDeleteDialog
        open={dialog.kind === 'delete'}
        onOpenChange={close}
        fileId={deleting?.id ?? ''}
        name={dialog.kind === 'delete' ? (dialog.collection?.name ?? dialog.invalid?.file ?? '') : ''}
        counts={
          dialog.kind === 'delete' && dialog.collection
            ? { frames: dialog.collection.itemCount, comments: dialog.collection.threadCount }
            : undefined
        }
        onConfirm={async () => {
          if (!deleting) return;
          // Delete first, so a failed delete keeps the page and shows the error in the dialog. Then
          // leave the page before Storybook's index drops the entry (that takes a moment longer).
          await requestCollection(channel, 'delete', { id: deleting.id });
          await leaveCollection(api, deleting.id);
        }}
      />
    </>
  );
}
