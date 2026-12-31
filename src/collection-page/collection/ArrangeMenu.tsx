/**
 * The collection toolbar's Arrange menu: one button (icon, "Arrange", chevron) and a menu of the three
 * arrangements (Grid, Rows, Columns). Choosing one moves every story into it once; it is an action,
 * not a mode, so no option is ever checked and the stories can be dragged anywhere afterwards.
 *
 * On a canvas with sections the menu has the arrangements twice: for the sections, whose stories stay as
 * they are inside them, and for the stories in each section.
 *
 * Built like a story's viewport menu (`ViewportMenu`), from Storybook's `PopoverProvider` and
 * `Button` and the shared pieces in `menu-parts`. The options follow the ARIA menu pattern
 * (`role="menuitem"`): the first is focused when the menu opens, the arrow keys and Home/End move
 * between them, Enter or Space chooses one and closes the menu, and Escape closes it with focus back
 * on the button. Enter, Space or ArrowDown on the button opens it. The popover holds only the menu,
 * so the button says `aria-haspopup="menu"` (`MenuOnlyTrigger`). In a narrow toolbar the button shows
 * only its icon; its accessible name and tooltip keep the name.
 */
import React, { useEffect, useRef, useState } from 'react';

import { PopoverProvider } from 'storybook/internal/components';
import { ChevronSmallDownIcon, GridAltIcon, ListUnorderedIcon, SideBySideIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { Arrangement } from '../canvas/canvas-geometry';
import { MenuHint, MenuName, MenuOnlyTrigger, MenuOption, MenuPanel, menuIndexForKey } from './menu-parts';

export const ARRANGEMENTS: readonly Arrangement[] = ['grid', 'rows', 'columns'];

export const ARRANGEMENT_LABELS: Record<Arrangement, string> = {
  grid: 'Grid',
  rows: 'Rows',
  columns: 'Columns',
};

const ARRANGEMENT_HINTS: Record<Arrangement, string> = {
  grid: 'Wrapping rows',
  rows: 'One per row',
  columns: 'Side by side',
};

function ArrangementIcon({ arrangement }: { arrangement: Arrangement }) {
  switch (arrangement) {
    case 'grid':
      return <GridAltIcon />;
    case 'rows':
      return <ListUnorderedIcon />;
    case 'columns':
      return <SideBySideIcon />;
  }
}

const Chevron = styled(ChevronSmallDownIcon)({ flex: 'none', marginLeft: -2 });

// No check marks: the first column of `MenuOption` is dropped. Wide enough for every hint on one line.
const Panel = styled(MenuPanel)({ minWidth: 200, maxWidth: 'none' });
const Option = styled(MenuOption)({ gridTemplateColumns: '14px 1fr auto' });
const Heading = styled(MenuHint)({ display: 'block', padding: '6px 8px 2px' });

interface ArrangeActions {
  /** Arranges the stories; those in each section, when the sections can be arranged too. */
  onArrange: (arrangement: Arrangement) => void;
  /** Arranges the sections. Without it the menu has only the stories' arrangements. */
  onArrangeSections?: (arrangement: Arrangement) => void;
}

export function ArrangePanel({
  onArrange,
  onArrangeSections,
  onHide,
}: ArrangeActions & {
  onHide: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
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
  const options = (attribute: string, arrange: (arrangement: Arrangement) => void, first: boolean) =>
    ARRANGEMENTS.map((option, index) => (
      <Option
        key={option}
        type="button"
        role="menuitem"
        tabIndex={first && index === 0 ? 0 : -1}
        {...{ [attribute]: option }}
        onClick={() => {
          arrange(option);
          onHide();
        }}
      >
        <ArrangementIcon arrangement={option} />
        <MenuName>{ARRANGEMENT_LABELS[option]}</MenuName>
        <MenuHint>{ARRANGEMENT_HINTS[option]}</MenuHint>
      </Option>
    ));
  return (
    <Panel data-colab-arrange-panel="">
      <div role="menu" aria-label="Arrange" ref={menuRef} onKeyDown={onKeyDown}>
        {onArrangeSections ? (
          <>
            <div role="group" aria-label="Sections">
              <Heading aria-hidden="true">Sections</Heading>
              {options('data-colab-arrange-sections', onArrangeSections, true)}
            </div>
            <div role="group" aria-label="Stories in each section">
              <Heading aria-hidden="true">Stories in each section</Heading>
              {options('data-colab-arrange', onArrange, false)}
            </div>
          </>
        ) : (
          options('data-colab-arrange', onArrange, true)
        )}
      </div>
    </Panel>
  );
}

export function ArrangeMenu({
  onArrange,
  onArrangeSections,
  disabled = false,
  label: Label,
}: ArrangeActions & {
  /** Nothing to arrange (no stories). */
  disabled?: boolean;
  /** Wraps the button's name, so the toolbar can hide it (still read out) when narrow. */
  label: React.ComponentType<{ children: React.ReactNode }>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverProvider
      ariaLabel="Arrange"
      placement="bottom-end"
      padding={0}
      visible={open && !disabled}
      onVisibleChange={setOpen}
      popover={({ onHide }) => (
        <ArrangePanel onArrange={onArrange} onArrangeSections={onArrangeSections} onHide={onHide} />
      )}
    >
      <MenuOnlyTrigger
        variant="ghost"
        padding="small"
        size="small"
        ariaLabel="Arrange stories"
        tooltip="Arrange stories"
        disabled={disabled}
        aria-expanded={open && !disabled}
        data-colab-arrange-menu=""
        onKeyDown={(event: React.KeyboardEvent) => {
          if (event.key !== 'ArrowDown' || open || disabled) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <GridAltIcon />
        <Label>Arrange</Label>
        <Chevron />
      </MenuOnlyTrigger>
    </PopoverProvider>
  );
}
