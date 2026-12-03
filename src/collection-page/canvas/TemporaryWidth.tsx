/**
 * The marker in a story's title bar while it has a temporary width on the canvas (`./temporary-widths`):
 * the width (and the viewport's name when it is one of the project's), so it is clear the story is not
 * at its saved viewport, and a button that resets it to that viewport.
 */
import React from 'react';

import { UndoIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { ViewportOption } from '../../viewports';

const Marker = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  flex: 'none',
  height: 20,
  paddingLeft: 6,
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
  width: 20,
  height: 20,
  margin: 0,
  marginLeft: 2,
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
  const option = viewportAtWidth(width, options);
  const text = option ? `${width} px, ${option.name}` : `${width} px`;
  const about = `Temporary width ${text}, in this tab only; not saved`;
  return (
    <Marker data-colab-temporary-width={width} title={about}>
      <span role="img" aria-label={about}>
        {width} px
      </span>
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
