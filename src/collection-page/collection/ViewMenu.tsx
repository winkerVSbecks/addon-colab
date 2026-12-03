/**
 * The collection toolbar's view menu: one button that shows the current view's icon and name and a
 * chevron, and a menu of the four views (Grid, Rows, Columns, Canvas) with a check on the current one.
 *
 * Built like the viewport menu next to it (`ViewportMenu`), from Storybook's `PopoverProvider` and
 * `Button` and the shared pieces in `menu-parts`. The options follow the ARIA menu pattern with radio
 * items (`role="menuitemradio"`, `aria-checked`): the current view is focused when the menu opens,
 * the arrow keys and Home/End move between views, Enter or Space chooses one and closes the menu, and
 * Escape closes it with focus back on the button. Enter, Space or ArrowDown on the button opens it.
 * The popover holds only the menu, so the button says `aria-haspopup="menu"` (`MenuOnlyTrigger`).
 * In a narrow toolbar the button shows only its icon; its accessible name and tooltip keep the view's
 * name. The button is as wide as the longest view name (`ViewName`), so changing the view never moves
 * it or anything else in the toolbar.
 */
import React, { useEffect, useRef, useState } from 'react';

import { PopoverProvider } from 'storybook/internal/components';
import {
  CategoryIcon,
  CheckIcon,
  ChevronSmallDownIcon,
  GridIcon,
  ListUnorderedIcon,
  SideBySideIcon,
} from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { CollectionView } from '../../collection-file';
import { MenuHint, MenuName, MenuOnlyTrigger, MenuOption, MenuPanel, menuIndexForKey } from './menu-parts';

export const VIEWS: readonly CollectionView[] = ['grid', 'rows', 'columns', 'canvas'];

export const VIEW_LABELS: Record<CollectionView, string> = {
  grid: 'Grid',
  rows: 'Rows',
  columns: 'Columns',
  canvas: 'Canvas',
};

/** The longest view name: the name box on the button is always this wide. */
const LONGEST_VIEW_LABEL = Object.values(VIEW_LABELS).reduce((a, b) => (b.length > a.length ? b : a));

/**
 * The current view's name, in a box as wide as the longest one: a hidden copy of that name (a
 * pseudo-element, so not part of the button's text) shares the box's one grid cell.
 */
const ViewName = styled.span({
  display: 'inline-grid',
  textAlign: 'left',
  '& > *, &::after': { gridArea: '1 / 1' },
  '&::after': { content: JSON.stringify(LONGEST_VIEW_LABEL), visibility: 'hidden' },
});

const VIEW_HINTS: Record<CollectionView, string> = {
  grid: 'Equal cards',
  rows: 'One per row, full size',
  columns: 'Side by side, full size',
  canvas: 'Anywhere; pan and zoom',
};

function ViewIcon({ view }: { view: CollectionView }) {
  switch (view) {
    case 'grid':
      return <GridIcon />;
    case 'rows':
      return <ListUnorderedIcon />;
    case 'columns':
      return <SideBySideIcon />;
    case 'canvas':
      return <CategoryIcon />;
  }
}

const Chevron = styled(ChevronSmallDownIcon)({ flex: 'none', marginLeft: -2 });

// Wide enough for every hint on one line.
const Panel = styled(MenuPanel)({ maxWidth: 'none' });

export function ViewPanel({
  view,
  onChange,
  onHide,
}: {
  view: CollectionView;
  onChange: (view: CollectionView) => void;
  onHide: () => void;
}) {
  const stop = Math.max(0, VIEWS.indexOf(view));
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
  useEffect(() => {
    // Only when the menu opens.
    items()[stop]?.focus();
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
  return (
    <Panel data-colab-view-panel="">
      <div role="menu" aria-label="Views" ref={menuRef} onKeyDown={onKeyDown}>
        {VIEWS.map((option, index) => (
          <MenuOption
            key={option}
            type="button"
            role="menuitemradio"
            tabIndex={index === stop ? 0 : -1}
            aria-checked={option === view}
            data-colab-view={option}
            onClick={() => {
              if (option !== view) onChange(option);
              onHide();
            }}
          >
            {option === view ? <CheckIcon /> : <span />}
            <ViewIcon view={option} />
            <MenuName>{VIEW_LABELS[option]}</MenuName>
            <MenuHint>{VIEW_HINTS[option]}</MenuHint>
          </MenuOption>
        ))}
      </div>
    </Panel>
  );
}

export function ViewMenu({
  view,
  onChange,
  label: Label,
}: {
  view: CollectionView;
  onChange: (view: CollectionView) => void;
  /** Wraps the view's name on the button, so the toolbar can hide it (still read out) when narrow. */
  label: React.ComponentType<{ children: React.ReactNode }>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverProvider
      ariaLabel="Views"
      placement="bottom-end"
      padding={0}
      visible={open}
      onVisibleChange={setOpen}
      popover={({ onHide }) => <ViewPanel view={view} onChange={onChange} onHide={onHide} />}
    >
      <MenuOnlyTrigger
        variant="ghost"
        padding="small"
        size="small"
        ariaLabel={`View: ${VIEW_LABELS[view]}`}
        tooltip={`View: ${VIEW_LABELS[view]}`}
        aria-expanded={open}
        data-colab-view-menu=""
        data-colab-view-current={view}
        onKeyDown={(event: React.KeyboardEvent) => {
          if (event.key !== 'ArrowDown' || open) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <ViewIcon view={view} />
        <Label>
          <ViewName>
            <span>{VIEW_LABELS[view]}</span>
          </ViewName>
        </Label>
        <Chevron />
      </MenuOnlyTrigger>
    </PopoverProvider>
  );
}
