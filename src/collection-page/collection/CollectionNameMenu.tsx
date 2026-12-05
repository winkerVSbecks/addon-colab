/**
 * The collection menu: the collection's name in the toolbar is a button that opens it. It offers what
 * Storybook's toolbar does on story pages, which is hidden on collection pages: Add stories, Rename and
 * Delete for this collection, every collection to switch to (this one checked), and New collection.
 *
 * The page runs in the preview iframe, so it does not open dialogs itself: each choice asks the manager
 * over the channel (`requestCollectionUi`), which opens the same dialogs as its Collections tool
 * (`src/manager/CollectionTool.tsx`) over the whole window.
 *
 * Built like the Arrange menu (`ArrangeMenu`), from `PopoverProvider` and the pieces in `menu-parts`,
 * with the same ARIA menu keys: the first item is focused when the menu opens, the arrow keys and
 * Home/End move, Enter or Space chooses and closes, Escape closes with focus back on the button, and
 * ArrowDown on the button opens it.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';

import { PopoverProvider } from 'storybook/internal/components';
import {
  AddIcon,
  CategoryIcon,
  CheckIcon,
  ChevronSmallDownIcon,
  EditIcon,
  PlusIcon,
  TrashIcon,
} from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { type ChannelLike, type CollectionUiRequest, requestCollectionUi } from '../../channel';
import { type CollectionListingState, useCollectionListing } from '../../manager/use-collection-listing';
import { MenuHint, MenuName, MenuOnlyTrigger, MenuOption, MenuPanel, menuIndexForKey } from './menu-parts';

/** The page's heading: the collection name, which is the menu's button. */
const Heading = styled.h1({
  flex: '0 1 auto',
  minWidth: 0,
  margin: '0 0 0 -8px',
  display: 'flex',
});

const Trigger = styled(MenuOnlyTrigger)(({ theme }) => ({
  minWidth: 0,
  maxWidth: '100%',
  fontSize: theme.typography.size.s2,
  fontWeight: theme.typography.weight.bold,
  color: theme.color.defaultText,
}));

const Chevron = styled(ChevronSmallDownIcon)({ flex: 'none', marginLeft: -2 });

const Panel = styled(MenuPanel)({ minWidth: 240, maxWidth: 320 });

const Separator = styled.div(({ theme }) => ({
  height: 1,
  margin: '4px -4px',
  background: theme.appBorderColor,
}));

const Collections = styled.div({ maxHeight: 280, overflowY: 'auto' });

const Muted = styled.div(({ theme }) => ({
  padding: '6px 8px',
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
}));

function storyCount(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

export interface CollectionNamePanelProps {
  /** File id of the collection shown. */
  currentId: string;
  listing: CollectionListingState;
  onRequest: (request: CollectionUiRequest) => void;
  onHide: () => void;
}

export function CollectionNamePanel({ currentId, listing, onRequest, onHide }: CollectionNamePanelProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  useEffect(() => {
    // Only when the menu opens.
    items()[0]?.focus();
  }, []);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const next = menuIndexForKey(index, list.length, event.key);
    if (next === null) return;
    event.preventDefault();
    list.forEach((item, i) => (item.tabIndex = i === next ? 0 : -1));
    list[next]!.focus();
  };
  const choose = (request: CollectionUiRequest) => {
    onHide();
    onRequest(request);
  };
  const collections = listing.status === 'ready' ? listing.listing.collections : [];

  return (
    <Panel data-colab-collection-menu-panel="">
      <div role="menu" aria-label="Collection" ref={menuRef} onKeyDown={onKeyDown}>
        <MenuOption
          type="button"
          role="menuitem"
          tabIndex={0}
          data-colab-collection-action="add-stories"
          onClick={() => choose({ action: 'add-stories', id: currentId })}
        >
          <span />
          <PlusIcon />
          <MenuName>Add stories…</MenuName>
        </MenuOption>
        <MenuOption
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-colab-collection-action="rename"
          onClick={() => choose({ action: 'rename', id: currentId })}
        >
          <span />
          <EditIcon />
          <MenuName>Rename…</MenuName>
        </MenuOption>
        <MenuOption
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-colab-collection-action="delete"
          onClick={() => choose({ action: 'delete', id: currentId })}
        >
          <span />
          <TrashIcon />
          <MenuName>Delete…</MenuName>
        </MenuOption>
        <Separator role="separator" />
        {listing.status === 'loading' && <Muted>Loading collections…</Muted>}
        {listing.status === 'error' && <Muted role="alert">Can&apos;t reach the collection server.</Muted>}
        {collections.length > 0 && (
          <Collections role="group" aria-label="Collections">
            {collections.map((collection) => {
              const current = collection.id === currentId;
              return (
                <MenuOption
                  key={collection.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  tabIndex={-1}
                  data-colab-collection-open={collection.id}
                  onClick={() => (current ? onHide() : choose({ action: 'open', id: collection.id }))}
                >
                  {current ? <CheckIcon /> : <span />}
                  <CategoryIcon />
                  <MenuName>{collection.name}</MenuName>
                  <MenuHint>{storyCount(collection.itemCount)}</MenuHint>
                </MenuOption>
              );
            })}
          </Collections>
        )}
        <Separator role="separator" />
        <MenuOption
          type="button"
          role="menuitem"
          tabIndex={-1}
          disabled={listing.status === 'error'}
          data-colab-collection-action="create"
          onClick={() => choose({ action: 'create' })}
        >
          <span />
          <AddIcon />
          <MenuName>New collection…</MenuName>
        </MenuOption>
      </div>
    </Panel>
  );
}

export interface CollectionNameMenuViewProps {
  name: string;
  currentId: string;
  listing: CollectionListingState;
  onRequest: (request: CollectionUiRequest) => void;
  /** Opens the menu on first render (stories). */
  defaultOpen?: boolean;
}

/** The name button and its menu, given the collection listing; `CollectionNameMenu` connects it to the channel. */
export function CollectionNameMenuView({
  name,
  currentId,
  listing,
  onRequest,
  defaultOpen,
}: CollectionNameMenuViewProps) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  return (
    <Heading>
      <PopoverProvider
        ariaLabel="Collection"
        placement="bottom-start"
        padding={0}
        visible={open}
        onVisibleChange={setOpen}
        popover={({ onHide }) => (
          <CollectionNamePanel currentId={currentId} listing={listing} onRequest={onRequest} onHide={onHide} />
        )}
      >
        <Trigger
          variant="ghost"
          padding="small"
          size="small"
          ariaLabel={false}
          aria-label={`${name}, collection menu`}
          tooltip="Switch, rename or delete the collection, or add stories"
          aria-expanded={open}
          data-colab-collection-menu=""
          onKeyDown={(event: React.KeyboardEvent) => {
            if (event.key !== 'ArrowDown' || open) return;
            event.preventDefault();
            setOpen(true);
          }}
        >
          <span title={name}>{name}</span>
          <Chevron />
        </Trigger>
      </PopoverProvider>
    </Heading>
  );
}

/** The collection menu for the page, listing collections from the server and asking the manager to act. */
export function CollectionNameMenu({
  channel,
  currentId,
  name,
}: {
  channel: ChannelLike;
  currentId: string;
  name: string;
}) {
  const listing = useCollectionListing(channel);
  const onRequest = useMemo(() => (request: CollectionUiRequest) => requestCollectionUi(channel, request), [channel]);
  return <CollectionNameMenuView name={name} currentId={currentId} listing={listing} onRequest={onRequest} />;
}
