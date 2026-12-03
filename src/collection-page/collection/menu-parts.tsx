/**
 * The pieces the collection toolbar's menus share (the viewport menu and the view menu), so they look
 * and behave alike: the trigger, the panel, its option rows (radio menu items: check, icon, name, hint)
 * and the keys that move between options.
 */
import React, { forwardRef } from 'react';

import { Button } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import { STORY_FRAME_CONTAINER } from '../frame/StoryFrameView';

/** A story frame narrower than this (px) shows its viewport menu as an icon only. */
export const NARROW_FRAME_WIDTH = 400;

/** The button that opens a menu: icon and text, the text cut with an ellipsis when long. */
export const MenuTrigger = styled(Button)(({ theme }) => ({
  maxWidth: 180,
  // A story on its own viewport in the collection (not the toolbar's): the trigger is in the accent.
  '&[data-colab-viewport-own]': { color: theme.color.secondary },
  '& > span': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // A story's own viewport menu in a narrow story frame (the frame is a `story-frame` container):
  // only its icon, so the story's title keeps room. The name stays in its tooltip and accessible name.
  [`@container ${STORY_FRAME_CONTAINER} (max-width: ${NARROW_FRAME_WIDTH - 1}px)`]: {
    '&[data-colab-viewport-menu="item"] > span': { display: 'none' },
  },
}));

/**
 * A `MenuTrigger` whose popup is only a menu. Storybook's `PopoverProvider` clones its child with
 * `aria-haspopup="dialog"`; this wrapper receives that prop and says `menu` instead. Use it only when
 * the popover holds nothing but the menu: a popover that also holds a form or buttons (the viewport
 * menu) is a dialog, and keeps `MenuTrigger` and `dialog`.
 */
export const MenuOnlyTrigger = forwardRef<HTMLButtonElement, React.ComponentPropsWithoutRef<typeof MenuTrigger>>(
  function MenuOnlyTrigger(props, ref) {
    return <MenuTrigger {...props} ref={ref} aria-haspopup="menu" />;
  },
);

/** The popover's content box. */
export const MenuPanel = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 240,
  maxWidth: 320,
  padding: 4,
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  color: theme.color.defaultText,
}));

/** One option: check (when chosen), icon, name, hint. */
export const MenuOption = styled.button(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: '16px 14px 1fr auto',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  minHeight: 32,
  // The page imports each story's module, and with it the story's CSS: Storybook's example header.css
  // has `button + button { margin-left: 10px }`, which pushed every option after the first off its row.
  margin: 0,
  padding: '4px 8px',
  border: 0,
  borderRadius: theme.appBorderRadius,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  '&:hover': { background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
  '&[aria-checked="true"]': { color: theme.color.secondary, fontWeight: theme.typography.weight.bold },
  '& svg': { display: 'block' },
}));

/** A short description of an option, after its name. */
export const MenuHint = styled.span(({ theme }) => ({
  color: theme.textMutedColor,
  fontSize: theme.typography.size.s1,
  fontVariantNumeric: 'tabular-nums',
  fontWeight: theme.typography.weight.regular,
  whiteSpace: 'nowrap',
}));

export const MenuName = styled.span({
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

/** The index an arrow, Home or End key moves to from `index` in a list of `count`, wrapping; null for any other key. */
export function menuIndexForKey(index: number, count: number, key: string): number | null {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[key];
  return step ? (index + step + count) % count : null;
}
