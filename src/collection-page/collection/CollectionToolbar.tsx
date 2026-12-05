/**
 * The bar at the top of the collection page: the collection name (the button of the collection menu,
 * `CollectionNameMenu`, which switches, creates, renames and deletes collections and adds stories), its description (when it has one) and how
 * many stories it holds; then, on the right, the layout controls: the Arrange menu (Grid, Rows,
 * Columns; see `ArrangeMenu`) and the viewport menu (the viewport every story without its own renders at);
 * a divider (Storybook's toolbar `Separator`); and the discussion controls: the Comment button (comment mode; also `C`) and the Threads button, which
 * shows or hides the thread sidebar and counts open threads. Nothing in it moves when the stories are
 * arranged or the canvas zooms (the canvas's zoom floats on the canvas, `CanvasZoomControls`).
 *
 * Built from Storybook's `ToggleButton`, as the manager's toolbar tools are. It is not inside
 * Storybook's `Toolbar`: react-aria's toolbar would take the arrow keys the menus use.
 */
import React from 'react';

import { Separator, ToggleButton } from 'storybook/internal/components';
import { CommentAddIcon, CommentsIcon } from '@storybook/icons';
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
  /** Comment mode: shows the Comment button when `onCommentModeChange` is given. */
  commentMode?: boolean;
  onCommentModeChange?: (on: boolean) => void;
  /** The thread sidebar: shows the Threads button when `onThreadsShownChange` is given. */
  threadsShown?: boolean;
  onThreadsShownChange?: (shown: boolean) => void;
  /** Open threads in the collection, counted on the Threads button. */
  openThreads?: number;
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
 * Comment's and Threads'.
 *
 * The widths: in full the right-hand controls take about 360px, about 300px without Arrange's name and
 * 189px with icons only. With padding, gaps and the story count, these points leave a name with no
 * description about 60–80px before each step (a description shares that room), and nothing overflows
 * down to 300px.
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

const Description = styled.p(({ theme }) => ({
  flex: '0 1 auto',
  minWidth: 0,
  margin: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: theme.typography.size.s2 - 1,
  lineHeight: '20px',
  color: theme.textMutedColor,
}));

const Count = styled.span(({ theme }) => ({
  flex: 'none',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
  fontVariantNumeric: 'tabular-nums',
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
  commentMode = false,
  onCommentModeChange,
  threadsShown = false,
  onThreadsShownChange,
  openThreads = 0,
}: CollectionToolbarProps) {
  return (
    <Bar data-colab-collection-toolbar="">
      {nameMenu ?? <Title title={name}>{name}</Title>}
      {description && (
        <Description title={description} data-colab-collection-description="">
          {description}
        </Description>
      )}
      <Count data-colab-collection-count="">{storyCount(count)}</Count>
      <Right>
        <ArrangeMenu onArrange={onArrange} disabled={count === 0} label={ArrangeLabel} />
        {viewportMenu}
        {(onCommentModeChange || onThreadsShownChange) && <Separator data-colab-toolbar-divider="" />}
        {onCommentModeChange && (
          <ToggleButton
            variant="ghost"
            padding="small"
            pressed={commentMode}
            ariaLabel={false}
            aria-keyshortcuts="C"
            tooltip={commentMode ? 'Leave comment mode (C or Esc)' : 'Comment on a story or an element in it (C)'}
            data-colab-comment-mode-toggle=""
            onClick={() => onCommentModeChange(!commentMode)}
          >
            <CommentAddIcon />
            <Label collapse="later">Comment</Label>
          </ToggleButton>
        )}
        {onThreadsShownChange && (
          <ToggleButton
            variant="ghost"
            padding="small"
            pressed={threadsShown}
            ariaLabel={false}
            aria-label={`Threads, ${openThreads} open`}
            tooltip={threadsShown ? 'Hide threads' : 'Show threads'}
            data-colab-threads-toggle=""
            onClick={() => onThreadsShownChange(!threadsShown)}
          >
            <CommentsIcon />
            <Label collapse="later">Threads</Label>
            {openThreads > 0 && <Tally aria-hidden>{openThreads}</Tally>}
          </ToggleButton>
        )}
      </Right>
    </Bar>
  );
}
