/**
 * The collection toolbar's Section menu, for the selected stories: put them in a new section, move them
 * into one that is there, or take them out of theirs. With nothing selected it says how to select
 * stories. Built like the Arrange menu (`ArrangeMenu`), with the same keys.
 */
import React, { useEffect, useRef, useState } from 'react';

import { PopoverProvider } from 'storybook/internal/components';
import { AddIcon, ChevronSmallDownIcon, CloseIcon, OutlineIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { StorySection } from '../../collection-file';
import { MenuHint, MenuName, MenuOnlyTrigger, MenuOption, MenuPanel, menuIndexForKey } from './menu-parts';

export interface SectionMenuProps {
  /** How many stories are selected. */
  selected: number;
  /** The sections the selected stories can be moved into. */
  sections: readonly StorySection[];
  /** Whether any selected story is in a section. */
  canTakeOut: boolean;
  onCreate: () => void;
  onMoveTo: (sectionId: string) => void;
  onTakeOut: () => void;
}

const Chevron = styled(ChevronSmallDownIcon)({ flex: 'none', marginLeft: -2 });
const Panel = styled(MenuPanel)({ minWidth: 220, maxHeight: 360, overflowY: 'auto' });
const Option = styled(MenuOption)({ gridTemplateColumns: '14px 1fr auto' });
const Help = styled.p({ margin: 0, padding: '6px 8px', maxWidth: 240, outline: 'none' });

function SectionPanel({
  selected,
  sections,
  canTakeOut,
  onCreate,
  onMoveTo,
  onTakeOut,
  onHide,
}: SectionMenuProps & { onHide: () => void }) {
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
  // The choice runs once the menu is gone and has given focus back to its button (in the next frame):
  // a new section takes focus for its name, which that would take away again.
  const chosen = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      const action = chosen.current;
      if (action) requestAnimationFrame(() => requestAnimationFrame(action));
    },
    [],
  );
  const choose = (action: () => void) => () => {
    chosen.current = action;
    onHide();
  };
  if (selected === 0) {
    return (
      <Panel data-colab-section-panel="">
        <Help>
          Select the stories to put in a section first: drag across them on the canvas, or{' '}
          <span style={{ whiteSpace: 'nowrap' }}>Shift-click</span> their titles or their sections’ names.
        </Help>
      </Panel>
    );
  }
  return (
    <Panel data-colab-section-panel="">
      <div role="menu" aria-label="Section" ref={menuRef} onKeyDown={onKeyDown}>
        <Option type="button" role="menuitem" tabIndex={0} data-colab-section-new="" onClick={choose(onCreate)}>
          <AddIcon />
          <MenuName>New section from {selected === 1 ? '1 story' : `${selected} stories`}</MenuName>
          <MenuHint>⇧ S</MenuHint>
        </Option>
        {sections.map((section) => (
          <Option
            key={section.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            data-colab-section-move={section.id}
            onClick={choose(() => onMoveTo(section.id))}
          >
            <OutlineIcon />
            <MenuName title={section.name}>Move to {section.name}</MenuName>
          </Option>
        ))}
        {canTakeOut && (
          <Option type="button" role="menuitem" tabIndex={-1} data-colab-section-out="" onClick={choose(onTakeOut)}>
            <CloseIcon />
            <MenuName>Take out of section</MenuName>
          </Option>
        )}
      </div>
    </Panel>
  );
}

export function SectionMenu({
  disabled = false,
  label: Label,
  ...menu
}: SectionMenuProps & {
  /** Nothing to put in a section (no stories). */
  disabled?: boolean;
  /** Wraps the button's name, so the toolbar can hide it (still read out) when narrow. */
  label: React.ComponentType<{ children: React.ReactNode }>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverProvider
      ariaLabel="Section"
      placement="bottom-end"
      padding={0}
      visible={open && !disabled}
      onVisibleChange={setOpen}
      popover={({ onHide }) => <SectionPanel {...menu} onHide={onHide} />}
    >
      <MenuOnlyTrigger
        variant="ghost"
        padding="small"
        size="small"
        ariaLabel="Group stories in a section"
        tooltip="Group stories in a section"
        disabled={disabled}
        aria-expanded={open && !disabled}
        data-colab-section-menu=""
        onKeyDown={(event: React.KeyboardEvent) => {
          if (event.key !== 'ArrowDown' || open || disabled) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <OutlineIcon />
        <Label>Section</Label>
        <Chevron />
      </MenuOnlyTrigger>
    </PopoverProvider>
  );
}
