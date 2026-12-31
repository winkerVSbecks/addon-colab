/**
 * The bar at the top of the collection page: the collection name (the button of the collection menu,
 * `CollectionNameMenu`, which switches, creates, renames and deletes collections and adds stories), its description (when it has one) and how
 * many stories it holds (those two hide in a narrow bar, `NARROW_BAR`); then, on the right, the layout controls: the Section menu (named
 * groups of the selected stories; see `SectionMenu`) and the Arrange menu (Grid, Rows, Columns; see `ArrangeMenu`); a divider (Storybook's toolbar `Separator`); the Comments button (also `C`), which shows
 * pins and turns comment mode on, or turns both off, and counts open threads; and the thread sidebar's button, which shows or
 * closes the sidebar without touching the pins. Nothing in it moves when the stories are
 * arranged or the canvas zooms (the canvas's zoom floats on the canvas, `CanvasZoomControls`). Before them, when the project
 * has toolbar globals (theme, locale, …), a menu for each, as Storybook's hidden toolbar has (`GlobalsMenus`).
 *
 * Built from Storybook's `ToggleButton`, as the manager's toolbar tools are. It is not inside
 * Storybook's `Toolbar`: react-aria's toolbar would take the arrow keys the menus use.
 */
import React from 'react';

import { Separator, ToggleButton } from 'storybook/internal/components';
import { CommentsIcon, SidebarAltIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { Arrangement } from '../canvas/canvas-geometry';
import { ArrangeMenu } from './ArrangeMenu';
import { SectionMenu, type SectionMenuProps } from './SectionMenu';
import type { ToolbarGlobal } from './globals';
import { GlobalsMenus } from './GlobalsMenus';

interface CollectionToolbarProps {
  name: string;
  /** Shown in place of the name: the collection menu, whose button is the name. */
  nameMenu?: React.ReactNode;
  /** The collection's description, shown after the name (in full in its tooltip). */
  description?: string;
  count: number;
  /** Moves every story into an arrangement, once. Without it there is no Arrange menu. */
  onArrange?: (arrangement: Arrangement) => void;
  /** Moves the sections into an arrangement, once, when there are any to arrange. */
  onArrangeSections?: (arrangement: Arrangement) => void;
  /** What the Section menu does with the selected stories. Without it there is no Section menu. */
  section?: SectionMenuProps;
  /** Says the collection can't be changed here (a static build), and why. */
  readOnly?: boolean;
  /** Commenting (pins and comment mode): shows the Comments button when `onCommentingChange` is given. */
  commenting?: boolean;
  onCommentingChange?: (on: boolean) => void;
  /** Whether the thread sidebar shows: its button is there when `onThreadListChange` is given. */
  threadList?: boolean;
  onThreadListChange?: (shown: boolean) => void;
  /** Open threads in the collection, counted on the Comments button. */
  openThreads?: number;
  /** The project's toolbar globals (theme, locale, …), shown as menus when `onGlobalChange` is given. */
  globals?: readonly ToolbarGlobal[];
  globalValues?: Record<string, unknown>;
  onGlobalChange?: (id: string, value: string | undefined) => void;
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
 * read out, so the button keeps its name and its tooltip says it: Section's and Arrange's names go
 * first, then Comments'.
 *
 * The globals' titles (when the project has toolbar globals with icons) hide first, below a 770px bar.
 * Section's and Arrange's names hide below a 640px bar and Comments' below 520px, which leaves the name
 * room before each step (a description shares that room) and nothing overflows down to 300px. Re-measure them when the
 * right-hand controls grow.
 */
const COLLAPSE_AT = { globals: 770, first: 640, later: 520 } as const;

const Label = styled.span<{ collapse: keyof typeof COLLAPSE_AT }>(({ collapse }) => ({
  [`@container (max-width: ${COLLAPSE_AT[collapse]}px)`]: visuallyHidden,
}));

/** The globals' menus (theme, locale, …) are icons first, below a 770px bar, so the name keeps its room. */
const GlobalLabel = ({ children }: { children: React.ReactNode }) => <Label collapse="globals">{children}</Label>;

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
const NARROW_BAR = 440;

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

/** "Read-only", after the story count, in a static build. */
const ReadOnlyBadge = styled.span(({ theme }) => ({
  flex: 'none',
  padding: '0 6px',
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: theme.appBorderRadius,
  fontSize: theme.typography.size.s1,
  lineHeight: '18px',
  color: theme.textMutedColor,
  whiteSpace: 'nowrap',
}));

/** Why a deployed collection can't be changed. */
export const READ_ONLY_HINT = 'Read-only in a deployed Storybook. Run storybook dev to edit this collection.';

const Right = styled.div({
  marginLeft: 'auto',
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  // Closer together, without dividers, so that every button and some of the name fit at 300px.
  [narrow]: { gap: 2, '& [data-colab-toolbar-divider]': { display: 'none' } },
});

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
  onArrangeSections,
  section,
  readOnly = false,
  commenting = false,
  onCommentingChange,
  threadList = false,
  onThreadListChange,
  openThreads = 0,
  globals = [],
  globalValues = {},
  onGlobalChange,
}: CollectionToolbarProps) {
  const showGlobals = !!onGlobalChange && globals.length > 0;
  return (
    <Bar data-colab-collection-toolbar="">
      {nameMenu ?? <Title title={name}>{name}</Title>}
      {description && (
        <Description title={description} length={description.length} data-colab-collection-description="">
          {description}
        </Description>
      )}
      <Count data-colab-collection-count="">{storyCount(count)}</Count>
      {readOnly && (
        <ReadOnlyBadge title={READ_ONLY_HINT} aria-label={READ_ONLY_HINT} data-colab-read-only="">
          Read-only
        </ReadOnlyBadge>
      )}
      <Right>
        {showGlobals && (
          <>
            <GlobalsMenus globals={globals} values={globalValues} onChange={onGlobalChange} label={GlobalLabel} />
            {(onArrange || onCommentingChange) && <Separator data-colab-toolbar-divider="" />}
          </>
        )}
        {section && <SectionMenu {...section} disabled={count === 0} label={ArrangeLabel} />}
        {onArrange && (
          <ArrangeMenu
            onArrange={onArrange}
            onArrangeSections={onArrangeSections}
            disabled={count === 0}
            label={ArrangeLabel}
          />
        )}
        {onCommentingChange && (
          <>
            {onArrange && <Separator data-colab-toolbar-divider="" />}
            <ToggleButton
              variant="ghost"
              padding="small"
              pressed={commenting}
              ariaLabel={false}
              aria-label={
                readOnly
                  ? `Comments: show pins, ${openThreads} open`
                  : `Comments: show pins and comment on stories, ${openThreads} open`
              }
              aria-keyshortcuts="C"
              tooltip={
                readOnly
                  ? commenting
                    ? 'Hide comments (C or Esc). Shift+C: pins only'
                    : 'Show comments (C). Shift+C: pins only'
                  : commenting
                    ? 'Stop commenting (C or Esc). Shift+C: pins only'
                    : 'Show pins and comment on stories (C). Shift+C: pins only'
              }
              data-colab-comments-toggle=""
              onClick={() => onCommentingChange(!commenting)}
            >
              <CommentsIcon />
              <Label collapse="later">Comments</Label>
              {openThreads > 0 && <Tally aria-hidden>{openThreads}</Tally>}
            </ToggleButton>
            {onThreadListChange && (
              <ToggleButton
                variant="ghost"
                padding="small"
                pressed={threadList}
                ariaLabel={false}
                aria-label="Thread sidebar"
                tooltip={threadList ? 'Hide the thread sidebar' : 'Show the thread sidebar'}
                data-colab-thread-list-toggle=""
                onClick={() => onThreadListChange(!threadList)}
              >
                <SidebarAltIcon />
              </ToggleButton>
            )}
          </>
        )}
      </Right>
    </Bar>
  );
}
