/**
 * The marker in a story's title bar while it has a temporary width on the canvas (`./temporary-widths`):
 * the width, so it is clear the story is not at its saved viewport, and a button that resets it to
 * that viewport. When the width is one of the project's viewports, the marker also names it, but only
 * on a story wide enough to have room (`TEMPORARY_NAME_MIN_WIDTH`): on a narrow story the title keeps
 * that space, and the name is in the tooltip and the spoken label. The marker is kept compact for the
 * same reason; a long name is cut with an ellipsis.
 */
import React from 'react';

import { UndoIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { ViewportOption } from '../../viewports';

const Marker = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  flex: 'none',
  minWidth: 0,
  height: 20,
  paddingLeft: 5,
  borderRadius: 10,
  fontSize: theme.typography.size.s1,
  fontWeight: theme.typography.weight.bold,
  lineHeight: '20px',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  color: theme.color.secondary,
  background: `color-mix(in srgb, ${theme.color.secondary} 14%, transparent)`,
}));

const Reset = styled.button(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 18,
  height: 20,
  margin: 0,
  marginLeft: 1,
  padding: 0,
  border: 0,
  borderRadius: 10,
  color: 'inherit',
  background: 'transparent',
  cursor: 'pointer',
  '& svg': { width: 10, height: 10 },
  '&:hover': { background: `color-mix(in srgb, ${theme.color.secondary} 18%, transparent)` },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

const Value = styled.span({ display: 'inline-flex', minWidth: 0 });

const Name = styled.span(({ theme }) => ({
  maxWidth: 96,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  fontWeight: theme.typography.weight.regular,
}));

/** A story at least this wide (px) has room for the viewport's name in its marker. */
export const TEMPORARY_NAME_MIN_WIDTH = 560;

/** What the marker shows: the width, and the viewport's name when it is one and there is room. */
export function temporaryWidthLabel(
  width: number,
  options: readonly ViewportOption[],
): { width: string; name?: string; about: string } {
  const option = viewportAtWidth(width, options);
  const text = option ? `${width} px, ${option.name}` : `${width} px`;
  return {
    width: `${width} px`,
    name: option && width >= TEMPORARY_NAME_MIN_WIDTH ? option.name : undefined,
    about: `Temporary width ${text}, in this tab only; not saved`,
  };
}

/** The viewport whose width this is, if any. */
export function viewportAtWidth(width: number, options: readonly ViewportOption[]): ViewportOption | undefined {
  return options.find((option) => option.width === width);
}

interface TemporaryWidthProps {
  width: number;
  options: readonly ViewportOption[];
  /** The story's title, for screen readers. */
  title: string;
  onReset: () => void;
}

export function TemporaryWidth({ width, options, title, onReset }: TemporaryWidthProps) {
  const label = temporaryWidthLabel(width, options);
  return (
    <Marker data-colab-temporary-width={width} title={label.about}>
      <Value role="img" aria-label={label.about}>
        {label.width}
        {label.name && <Name data-colab-temporary-width-name="">&nbsp;·&nbsp;{label.name}</Name>}
      </Value>
      <Reset
        type="button"
        aria-label={`Reset ${title} to its saved viewport`}
        title="Reset to its saved viewport"
        data-colab-temporary-width-reset=""
        onClick={onReset}
      >
        <UndoIcon aria-hidden />
      </Reset>
    </Marker>
  );
}
