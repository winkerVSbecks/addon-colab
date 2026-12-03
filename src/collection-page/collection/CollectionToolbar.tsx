/**
 * The bar at the top of the collection page: the collection name, its description (when it has one) and how
 * many stories it holds, the viewport menu (the viewport every story without its own renders at),
 * the Comment button (comment mode; also `C`), the canvas view's zoom controls (in that view only), the
 * view switcher (Grid, Rows, Columns, Canvas), and the Threads button, which shows or hides the thread
 * sidebar and counts open threads.
 *
 * Built from Storybook's `ToggleButton`, as the manager's toolbar tools are. The switcher follows the
 * ARIA radio group pattern (exactly one view is on): a `radiogroup` of `radio`s with one tab stop,
 * where the arrow keys select the previous or next view (wrapping) and move focus to it. It is not
 * inside Storybook's `Toolbar`: react-aria's toolbar takes the arrow keys to only move focus.
 */
import React, { useRef } from 'react';

import { ToggleButton } from 'storybook/internal/components';
import {
  CommentAddIcon,
  CommentsIcon,
  CategoryIcon,
  GridIcon,
  ListUnorderedIcon,
  SideBySideIcon,
} from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { CollectionView } from '../../collection-file';

const VIEW_LABELS: Record<CollectionView, string> = {
  grid: 'Grid',
  rows: 'Rows',
  columns: 'Columns',
  canvas: 'Canvas',
};
const VIEW_HINTS: Record<CollectionView, string> = {
  grid: 'Grid: every story as an equal card',
  rows: 'Rows: one story per row, full size',
  columns: 'Columns: stories side by side, full size',
  canvas: 'Canvas: place stories anywhere, full size; pan and zoom',
};
const VIEW_ICONS: Record<CollectionView, React.ReactNode> = {
  grid: <GridIcon />,
  rows: <ListUnorderedIcon />,
  columns: <SideBySideIcon />,
  canvas: <CategoryIcon />,
};
const VIEWS: readonly CollectionView[] = ['grid', 'rows', 'columns', 'canvas'];

interface CollectionToolbarProps {
  name: string;
  /** The collection's description, shown after the name (in full in its tooltip). */
  description?: string;
  count: number;
  view: CollectionView;
  onViewChange: (view: CollectionView) => void;
  /** Shown before the view switcher (the collection-wide viewport menu). */
  viewportMenu?: React.ReactNode;
  /** Shown before the viewport menu (the canvas view's zoom controls). */
  zoomControls?: React.ReactNode;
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
 * A toolbar button's text. In a narrow bar it is hidden but still read out, so the button keeps its
 * name and its tooltip says it: the views' labels go first, then Comment's and Threads'.
 */
const Label = styled.span<{ collapse: 'first' | 'later' }>(({ collapse }) => ({
  [`@container (max-width: ${collapse === 'first' ? 960 : 720}px)`]: visuallyHidden,
}));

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

const Group = styled.span({ display: 'inline-flex', alignItems: 'center', gap: 2 });

function storyCount(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

/** The view an arrow key selects from `view`, or `null` for any other key. Wraps at either end. */
export function viewForKey(view: CollectionView, key: string): CollectionView | null {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[key];
  if (!step) return null;
  const index = VIEWS.indexOf(view);
  return VIEWS[(index + step + VIEWS.length) % VIEWS.length]!;
}

export function CollectionToolbar({
  name,
  description,
  count,
  view,
  onViewChange,
  viewportMenu,
  zoomControls,
  commentMode = false,
  onCommentModeChange,
  threadsShown = false,
  onThreadsShownChange,
  openThreads = 0,
}: CollectionToolbarProps) {
  const groupRef = useRef<HTMLSpanElement>(null);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const next = viewForKey(view, event.key);
    if (!next) return;
    event.preventDefault();
    onViewChange(next);
    groupRef.current?.querySelector<HTMLElement>(`[data-colab-view="${next}"]`)?.focus();
  };
  return (
    <Bar data-colab-collection-toolbar="">
      <Title title={name}>{name}</Title>
      {description && (
        <Description title={description} data-colab-collection-description="">
          {description}
        </Description>
      )}
      <Count data-colab-collection-count="">{storyCount(count)}</Count>
      <Right>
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
        {zoomControls}
        {viewportMenu}
        <Group role="radiogroup" aria-label="View" ref={groupRef} onKeyDown={onKeyDown}>
          {VIEWS.map((option) => (
            <ToggleButton
              key={option}
              role="radio"
              variant="ghost"
              padding="small"
              pressed={option === view}
              tabIndex={option === view ? 0 : -1}
              ariaLabel={false}
              tooltip={VIEW_HINTS[option]}
              data-colab-view={option}
              onClick={() => option !== view && onViewChange(option)}
            >
              {VIEW_ICONS[option]}
              <Label collapse="first">{VIEW_LABELS[option]}</Label>
            </ToggleButton>
          ))}
        </Group>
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
