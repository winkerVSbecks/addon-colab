/**
 * The Collections toolbar tool: a menu button (like Storybook's zoom tool) that opens `CollectionMenu`, plus
 * the dialogs it starts. Collections themselves are listed and opened from the sidebar too, where each
 * collection is an entry under "Collections".
 *
 * On a collection page Storybook's toolbar is hidden and the page's own collection menu asks for the same
 * dialogs over the channel (`requestCollectionUi`); `CollectionDialogHost` answers it from the manager.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';

import { PopoverProvider, ToggleButton } from 'storybook/internal/components';
import { CategoryIcon } from '@storybook/icons';
import { addons, useStorybookApi, useStorybookState } from 'storybook/manager-api';

import { collectionStoryId } from '../collection-entry';
import {
  type CollectionSummary,
  type ChannelLike,
  type InvalidCollection,
  onCollectionUiRequest,
  requestCollection,
} from '../channel';
import { waitForEntryReady } from '../entry-ready';
import { AddStoriesDialog, CollectionDeleteDialog, CollectionNameDialog } from './CollectionDialogs';
import { CollectionMenu } from './CollectionMenu';
import { leaveCollection, openCollection } from './navigation';
import { useSyncManagerTheme } from './theme';
import { type CollectionListingState, useCollectionListing } from './use-collection-listing';

type Dialog =
  | { kind: 'none' }
  | { kind: 'create' }
  | { kind: 'rename'; collection: CollectionSummary }
  | { kind: 'delete'; collection?: CollectionSummary; invalid?: InvalidCollection }
  | { kind: 'add-stories'; collection: CollectionSummary };

const NO_DIALOG: Dialog = { kind: 'none' };

export function CollectionTool() {
  const api = useStorybookApi();
  const { storyId } = useStorybookState();
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const listing = useCollectionListing(channel);
  useSyncManagerTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(NO_DIALOG);

  const currentFileId = useMemo(() => {
    if (listing.status !== 'ready' || !storyId) return undefined;
    const { collections: collections, invalid } = listing.listing;
    return [...collections, ...invalid].find((item) => collectionStoryId(item.id) === storyId)?.id;
  }, [listing, storyId]);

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

      <DialogSet channel={channel} dialog={dialog} onClose={() => setDialog(NO_DIALOG)} />
    </>
  );
}

/** The dialogs, one at a time, and what each does when confirmed. */
function DialogSet({ channel, dialog, onClose }: { channel: ChannelLike; dialog: Dialog; onClose: () => void }) {
  const api = useStorybookApi();
  const { index } = useStorybookState();
  const close = (open: boolean) => !open && onClose();
  const deleting = dialog.kind === 'delete' ? (dialog.collection ?? dialog.invalid) : undefined;

  return (
    <>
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
      <AddStoriesDialog
        open={dialog.kind === 'add-stories'}
        onOpenChange={close}
        collectionName={dialog.kind === 'add-stories' ? dialog.collection.name : ''}
        index={index ?? {}}
        onSubmit={(storyIds) =>
          dialog.kind === 'add-stories'
            ? requestCollection(channel, 'addItems', {
                collectionId: dialog.collection.id,
                items: storyIds.map((storyId) => ({ storyId })),
              })
            : Promise.resolve()
        }
      />
    </>
  );
}

/** The dialog a page's request opens, or none when its collection is not in the listing. */
function dialogFor(
  request: { action: 'rename' | 'delete' | 'add-stories'; id: string },
  listing: CollectionListingState,
): Dialog {
  if (listing.status !== 'ready') return NO_DIALOG;
  const collection = listing.listing.collections.find((item) => item.id === request.id);
  if (request.action === 'delete') {
    const invalid = listing.listing.invalid.find((item) => item.id === request.id);
    return collection || invalid ? { kind: 'delete', collection, invalid } : NO_DIALOG;
  }
  return collection ? { kind: request.action, collection } : NO_DIALOG;
}

/**
 * Opens collections and the dialogs for the collection page's menu, which runs in the preview. Rendered
 * by a `types.PREVIEW` wrapper, so it is mounted whether or not Storybook's toolbar is shown.
 */
export const CollectionDialogHost = memo(function CollectionDialogHost() {
  const api = useStorybookApi();
  const channel = useMemo(() => addons.getChannel() as ChannelLike, []);
  const listing = useCollectionListing(channel);
  const listingRef = useRef(listing);
  listingRef.current = listing;
  const [dialog, setDialog] = useState<Dialog>(NO_DIALOG);

  useEffect(
    () =>
      onCollectionUiRequest(channel, (request) => {
        if (request.action === 'open') api.selectStory(collectionStoryId(request.id));
        else if (request.action === 'create') setDialog({ kind: 'create' });
        else setDialog(dialogFor(request, listingRef.current));
      }),
    [api, channel],
  );

  return <DialogSet channel={channel} dialog={dialog} onClose={() => setDialog(NO_DIALOG)} />;
});
