/**
 * The bar at the top of the collection page: the collection name (the button of the collection menu,
 * `CollectionNameMenu`, which switches, creates, renames and deletes collections and adds stories), its description (when it has one) and how
 * many stories it holds (those two hide in a narrow bar, `NARROW_BAR`); then, on the right, the layout controls: the Arrange menu (Grid, Rows,
 * Columns; see `ArrangeMenu`), the viewport menu (the viewport every story without its own renders at) and,
 * when a story in the collection has Chromatic modes, the Modes switch (on, the default: each such story shows
 * a frame per mode, side by side as one unit on the canvas; off: every story once);
 * a divider (Storybook's toolbar `Separator`); and the Comments button (also `C`), which shows the
 * thread sidebar and turns comment mode on together, or turns both off, and counts open threads. Nothing in it moves when the stories are
 * arranged or the canvas zooms (the canvas's zoom floats on the canvas, `CanvasZoomControls`).
 *
 * Built from Storybook's `ToggleButton`, as the manager's toolbar tools are. It is not inside
 * Storybook's `Toolbar`: react-aria's toolbar would take the arrow keys the menus use.
 */
import React from 'react';

import { Separator, ToggleButton } from 'storybook/internal/components';
import { CommentsIcon, MirrorIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { Arrangement } from '../canvas/canvas-geometry';
import { ArrangeMenu } from './ArrangeMenu';

interface CollectionToolbarProps {
  name: string;
  /** Shown in place of the name: the collection menu, whose button is the name. */
  nameMenu?: React.ReactNode;
  /** The collection's description, shown after the name (in full in its tooltip). */
  description?: string;
  count: number;
  /** Moves every story into an arrangement, once. */
  onArrange: (arrangement: Arrangement) => void;
  /** Shown after the Arrange menu (the collection-wide viewport menu). */
  viewportMenu?: React.ReactNode;
  /** Commenting (the thread sidebar and comment mode): shows the Comments button when `onCommentingChange` is given. */
  commenting?: boolean;
  onCommentingChange?: (on: boolean) => void;
  /** Open threads in the collection, counted on the Comments button. */
  openThreads?: number;
  /** Shows the Modes toggle (when some story has modes): whether stories are shown in their modes. */
  modes?: { shown: boolean; onChange: (shown: boolean) => void };
}

const Bar = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  minHeight: 40,
  padding: '0 8px 0 16px',
  boxSizing: 'border-box',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  background: theme.barBg,
  // Button labels give way to their icons when the bar gets narrow (`Label`).
  containerType: 'inline-size',
}));

const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const;

/**
 * A toolbar button's text, shown while the bar has room for it. In a narrow bar it is hidden but still
 * read out, so the button keeps its name and its tooltip says it: Arrange's name goes first, then
 * Comments'.
 *
 * Arrange's name hides below a 520px bar and Comments' below 440px. The points were set when the bar
 * had two comment buttons, so the one Comments button leaves the name at least as much room before each
 * step (a description shares that room) and nothing overflows down to 300px. Re-measure them when the
 * right-hand controls grow.
 */
const Label = styled.span<{ collapse: 'first' | 'later' }>(({ collapse }) => ({
  [`@container (max-width: ${collapse === 'first' ? 520 : 440}px)`]: visuallyHidden,
}));

const ArrangeLabel = ({ children }: { children: React.ReactNode }) => <Label collapse="first">{children}</Label>;

const Title = styled.h1(({ theme }) => ({
  margin: 0,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: theme.typography.size.s2,
  fontWeight: theme.typography.weight.bold,
  lineHeight: '20px',
  color: theme.color.defaultText,
}));

/**
 * Below this bar width the description and the story count are hidden (still read out), so the name
 * keeps room for several characters next to the icon-only buttons.
 */
const NARROW_BAR = 360;

const narrow = `@container (max-width: ${NARROW_BAR}px)`;

const Description = styled.p<{ length: number }>(({ theme, length }) => ({
  // Grows from nothing into the room the name leaves, so it gives way before the name loses a pixel,
  // but keeps a few characters before its ellipsis (`min(8ch, max-content)`; CSS can't say that).
  flex: '1 1 0',
  minWidth: `${Math.min(length, 8)}ch`,
  maxWidth: 'max-content',
  margin: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: theme.typography.size.s2 - 1,
  lineHeight: '20px',
  color: theme.textMutedColor,
  [narrow]: visuallyHidden,
}));

const Count = styled.span(({ theme }) => ({
  flex: 'none',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
  fontVariantNumeric: 'tabular-nums',
  [narrow]: visuallyHidden,
}));

const Right = styled.div({ marginLeft: 'auto', flex: 'none', display: 'flex', alignItems: 'center', gap: 8 });

const Tally = styled.span(({ theme }) => ({
  minWidth: 16,
  padding: '0 4px',
  boxSizing: 'border-box',
  borderRadius: 8,
  fontSize: 11,
  lineHeight: '16px',
  fontWeight: theme.typography.weight.bold,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
  color: theme.color.lightest,
  background: theme.color.secondary,
}));

function storyCount(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

export function CollectionToolbar({
  name,
  nameMenu,
  description,
  count,
  onArrange,
  viewportMenu,
  commenting = false,
  onCommentingChange,
  openThreads = 0,
  modes,
}: CollectionToolbarProps) {
  return (
    <Bar data-colab-collection-toolbar="">
      {nameMenu ?? <Title title={name}>{name}</Title>}
      {description && (
        <Description title={description} length={description.length} data-colab-collection-description="">
          {description}
        </Description>
      )}
      <Count data-colab-collection-count="">{storyCount(count)}</Count>
      <Right>
        <ArrangeMenu onArrange={onArrange} disabled={count === 0} label={ArrangeLabel} />
        {viewportMenu}
        {modes && (
          <ToggleButton
            variant="ghost"
            padding="small"
            pressed={modes.shown}
            ariaLabel={false}
            aria-label="Modes"
            tooltip={modes.shown ? 'Show every story once' : 'Show each story in its modes'}
            data-colab-modes-toggle=""
            onClick={() => modes.onChange(!modes.shown)}
          >
            <MirrorIcon />
            <Label collapse="first">Modes</Label>
          </ToggleButton>
        )}
        {onCommentingChange && (
          <>
            <Separator data-colab-toolbar-divider="" />
            <ToggleButton
              variant="ghost"
              padding="small"
              pressed={commenting}
              ariaLabel={false}
              aria-label={`Comments: show threads and comment on stories, ${openThreads} open`}
              aria-keyshortcuts="C"
              tooltip={
                commenting ? 'Hide threads and stop commenting (C or Esc)' : 'Show threads and comment on stories (C)'
              }
              data-colab-comments-toggle=""
              onClick={() => onCommentingChange(!commenting)}
            >
              <CommentsIcon />
              <Label collapse="later">Comments</Label>
              {openThreads > 0 && <Tally aria-hidden>{openThreads}</Tally>}
            </ToggleButton>
          </>
        )}
      </Right>
    </Bar>
  );
}
