/**
 * The canvas background menu, in the canvas's floating zoom panel: "Show dots" (a checkbox item) and
 * the background colour (radio items: Theme, White, Light grey, Dark grey, Black, each with a swatch).
 * The setting is the person's own, kept in this browser for every collection (`canvas-background`).
 *
 * Built like the Arrange menu (`ArrangeMenu`) from Storybook's `PopoverProvider` and `menu-parts`,
 * following the ARIA menu pattern: one tab stop, focused when the menu opens, the arrow keys and
 * Home/End move between items, Enter or Space toggles or chooses one (the menu stays open so the
 * result can be seen), Escape closes it with focus back on the button.
 */
import React, { useEffect, useId, useRef, useState } from 'react';

import { PopoverProvider } from 'storybook/internal/components';
import { CheckIcon, GridIcon, PaintBrushAltIcon } from '@storybook/icons';
import { styled, useTheme } from 'storybook/theming/emotion';

import { MenuName, MenuOnlyTrigger, MenuOption, MenuPanel, menuIndexForKey } from '../collection/menu-parts';
import { CANVAS_FILLS, CANVAS_FILL_LABELS, type CanvasBackground, fillSwatch } from './canvas-background';

const Panel = styled(MenuPanel)({ minWidth: 200 });

const Divider = styled.div(({ theme }) => ({ height: 1, margin: '4px 0', background: theme.appBorderColor }));

const Heading = styled.div(({ theme }) => ({
  padding: '4px 8px',
  color: theme.textMutedColor,
  fontSize: theme.typography.size.s1,
  fontWeight: theme.typography.weight.bold,
}));

const Swatch = styled.span(({ theme }) => ({
  width: 14,
  height: 14,
  borderRadius: 3,
  boxShadow: `inset 0 0 0 1px ${theme.appBorderColor}`,
}));

const ITEMS = '[role="menuitemcheckbox"], [role="menuitemradio"]';

interface CanvasBackgroundMenuProps {
  value: CanvasBackground;
  onChange: (change: Partial<CanvasBackground>) => void;
  /**
   * The page theme's canvas colour, for the Theme swatch. The menu sits on the canvas, which takes the
   * light or dark theme of a fixed colour, so its own theme may not be the page's. Defaults to its own.
   */
  themeColor?: string;
}

export function CanvasBackgroundPanel({ value, onChange, themeColor }: CanvasBackgroundMenuProps) {
  const theme = useTheme();
  const headingId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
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
  return (
    <Panel data-colab-canvas-background-panel="">
      <div role="menu" aria-label="Canvas background" ref={menuRef} onKeyDown={onKeyDown}>
        <MenuOption
          type="button"
          role="menuitemcheckbox"
          aria-checked={value.dots}
          tabIndex={0}
          data-colab-canvas-dots=""
          onClick={() => onChange({ dots: !value.dots })}
        >
          {value.dots ? <CheckIcon /> : <span />}
          <GridIcon />
          <MenuName>Show dots</MenuName>
        </MenuOption>
        <Divider role="separator" />
        <Heading id={headingId} aria-hidden="true">
          Background
        </Heading>
        <div role="group" aria-labelledby={headingId}>
          {CANVAS_FILLS.map((fill) => (
            <MenuOption
              key={fill}
              type="button"
              role="menuitemradio"
              aria-checked={value.fill === fill}
              tabIndex={-1}
              data-colab-canvas-fill={fill}
              onClick={() => onChange({ fill })}
            >
              {value.fill === fill ? <CheckIcon /> : <span />}
              <Swatch style={{ background: fillSwatch(fill, themeColor ?? theme.background.app) }} />
              <MenuName>{CANVAS_FILL_LABELS[fill]}</MenuName>
            </MenuOption>
          ))}
        </div>
      </div>
    </Panel>
  );
}

export function CanvasBackgroundMenu({ value, onChange, themeColor }: CanvasBackgroundMenuProps) {
  const [open, setOpen] = useState(false);
  return (
    <PopoverProvider
      ariaLabel="Canvas background"
      placement="top-end"
      padding={0}
      visible={open}
      onVisibleChange={setOpen}
      popover={() => <CanvasBackgroundPanel value={value} onChange={onChange} themeColor={themeColor} />}
    >
      <MenuOnlyTrigger
        variant="ghost"
        padding="small"
        ariaLabel="Canvas background"
        tooltip="Canvas background"
        aria-expanded={open}
        data-colab-canvas-background-menu=""
        onKeyDown={(event: React.KeyboardEvent) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          if (open) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <PaintBrushAltIcon />
      </MenuOnlyTrigger>
    </PopoverProvider>
  );
}
