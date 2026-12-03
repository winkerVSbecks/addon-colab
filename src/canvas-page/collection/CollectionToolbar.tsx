/**
 * The bar at the top of the canvas page: the canvas name and how many stories it holds, and the view
 * switcher (Grid, Rows, Canvas).
 *
 * Built from Storybook's `Toolbar`, `ToggleButton` and `Separator`, as addon-docs' story toolbar and
 * the manager's toolbar tools are. The switcher has radio semantics (exactly one view is on): a
 * `radiogroup` of `radio`s, which react-aria's toolbar moves between with the arrow keys.
 */
import React from 'react';

import { ToggleButton, Toolbar } from 'storybook/internal/components';
import { CategoryIcon, GridIcon, ListUnorderedIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { CanvasView } from '../../canvas-file';

export const VIEW_LABELS: Record<CanvasView, string> = { grid: 'Grid', rows: 'Rows', canvas: 'Canvas' };
const VIEW_HINTS: Record<CanvasView, string> = {
  grid: 'Grid: every story as an equal card',
  rows: 'Rows: one story per row, full size',
  canvas: 'Canvas: lay stories out freely (coming next)',
};
const VIEW_ICONS: Record<CanvasView, React.ReactNode> = {
  grid: <GridIcon />,
  rows: <ListUnorderedIcon />,
  canvas: <CategoryIcon />,
};
export const VIEWS: readonly CanvasView[] = ['grid', 'rows', 'canvas'];

export interface CollectionToolbarProps {
  name: string;
  count: number;
  view: CanvasView;
  onViewChange: (view: CanvasView) => void;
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
  // Storybook's Toolbar brings its own border; the bar draws one line under everything.
  '& [role="toolbar"]': { border: 'none', background: 'transparent' },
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

const Count = styled.span(({ theme }) => ({
  flex: 'none',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
  fontVariantNumeric: 'tabular-nums',
}));

const Right = styled.div({ marginLeft: 'auto', flex: 'none' });

const Group = styled.span({ display: 'inline-flex', alignItems: 'center', gap: 2 });

export function storyCount(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

export function CollectionToolbar({ name, count, view, onViewChange }: CollectionToolbarProps) {
  return (
    <Bar data-colab-collection-toolbar="">
      <Title title={name}>{name}</Title>
      <Count data-colab-collection-count="">{storyCount(count)}</Count>
      <Right>
        <Toolbar aria-label="Canvas view" innerStyle={{ gap: 2, paddingInline: 0 }}>
          <Group role="radiogroup" aria-label="View">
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
                {VIEW_LABELS[option]}
              </ToggleButton>
            ))}
          </Group>
        </Toolbar>
      </Right>
    </Bar>
  );
}
