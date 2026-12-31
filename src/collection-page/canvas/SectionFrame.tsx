/**
 * A section on the canvas: a box behind its stories with its name above the top-left corner. The box
 * is worked out from the stories in it (`sectionBox`), in world coordinates, and lets every press
 * through, so dragging on it still draws a selection rectangle. The name is the section's handle and
 * stays the same size on screen at any zoom (`--colab-unzoom`):
 *
 * - a click selects the section's stories, and with Shift adds the section to the selection or takes it out;
 * - a drag moves them together (as do the arrow keys on it), with every other selected section when this
 *   one is selected too;
 * - a double click, Enter or F2 renames it in place: Enter or leaving the box saves, Escape gives up;
 * - the buttons after it copy a link to the section, and remove the section and leave its stories where they are.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';

import { CloseIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { MAX_SECTION_NAME_LENGTH, type StorySection } from '../../collection-file';
import { CopyLink } from '../comments/MessageText';
import { type Point, type Rect, nudgeFor } from './canvas-geometry';

const Box = styled.div(({ theme }) => ({
  position: 'absolute',
  boxSizing: 'border-box',
  pointerEvents: 'none',
  borderRadius: 8,
  border: `calc(1px * var(--colab-unzoom, 1)) solid ${theme.base === 'dark' ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.18)'}`,
  background: theme.base === 'dark' ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.04)',
  '&[data-selected]': { borderColor: theme.color.secondary },
  '&[data-target], &[data-moving]': {
    borderColor: theme.color.secondary,
    borderWidth: 'calc(2px * var(--colab-unzoom, 1))',
  },
  '&[data-target]': { background: 'rgba(30, 150, 255, 0.12)' },
}));

/** Shown while the bar is pointed at or has focus. */
const HOVER_BUTTONS = ':is([data-colab-section-ungroup], [data-colab-copy-link])';

const Bar = styled.div(({ theme }) => ({
  position: 'absolute',
  left: 0,
  bottom: '100%',
  // Over the stories: zoomed far out, the name can reach into the row above.
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  // As wide as the section is on screen, with room for a short name on a small one.
  width: 'max-content',
  maxWidth: 'max(120px, calc(var(--colab-section-width) / var(--colab-unzoom, 1)))',
  height: 24,
  paddingBottom: 2,
  transformOrigin: 'left bottom',
  transform: 'scale(var(--colab-unzoom, 1))',
  pointerEvents: 'auto',
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  '--muted': theme.textMutedColor,
  [HOVER_BUTTONS]: { opacity: 0 },
  [`&:hover ${HOVER_BUTTONS}, &:focus-within ${HOVER_BUTTONS}`]: { opacity: 1 },
  '@media (hover: none)': { [HOVER_BUTTONS]: { opacity: 1 } },
}));

const control = {
  margin: 0,
  border: 0,
  height: 22,
  font: 'inherit',
  background: 'transparent',
} as const;

const Name = styled.button(({ theme }) => ({
  ...control,
  minWidth: 0,
  padding: '0 6px',
  borderRadius: theme.appBorderRadius,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontWeight: theme.typography.weight.bold,
  color: theme.color.defaultText,
  cursor: 'grab',
  userSelect: 'none',
  touchAction: 'none',
  '&[data-read-only]': { cursor: 'default' },
  '[data-moving] > * > &': { cursor: 'grabbing' },
  '&:hover, [data-selected] > * > &': { color: theme.color.secondary },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

const Ungroup = styled.button(({ theme }) => ({
  ...control,
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 22,
  padding: 0,
  borderRadius: theme.appBorderRadius,
  color: theme.textMutedColor,
  cursor: 'pointer',
  '&:hover': { color: theme.color.defaultText },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

const NameInput = styled.input(({ theme }) => ({
  ...control,
  boxSizing: 'border-box',
  width: 200,
  maxWidth: '100%',
  padding: '0 6px',
  borderRadius: theme.appBorderRadius,
  fontWeight: theme.typography.weight.bold,
  color: theme.input.color,
  background: theme.input.background,
  outline: `2px solid ${theme.color.secondary}`,
  outlineOffset: -2,
}));

export interface SectionActions {
  /** Selects the section's stories; with `toggle`, adds them to the selection or takes them out of it. */
  select: (sectionId: string, toggle: boolean) => void;
  /** A press on the name, which may become a move. */
  press: (sectionId: string, event: React.PointerEvent<HTMLElement>) => void;
  nudge: (sectionId: string, by: Point) => void;
  /** Starts (or, with `null`, gives up) typing a name. */
  startNaming: (sectionId: string | null) => void;
  rename: (sectionId: string, name: string) => void;
  ungroup: (sectionId: string) => void;
  linkTo: (sectionId: string) => string;
}

interface SectionFrameProps {
  section: StorySection;
  box: Rect;
  /** How many stories are in it. */
  count: number;
  /** Every story in it is selected. */
  selected: boolean;
  /** A dragged story goes into it when dropped now. */
  target: boolean;
  moving: boolean;
  naming: boolean;
  readOnly: boolean;
  actions: SectionActions;
}

export function SectionFrame({
  section,
  box,
  count,
  selected,
  target,
  moving,
  naming,
  readOnly,
  actions,
}: SectionFrameProps) {
  const { id, name } = section;
  const stories = count === 1 ? '1 story' : `${count} stories`;
  const nameRef = useRef<HTMLButtonElement>(null);
  // Focus goes back to the name after Enter or Escape, not when the person clicked somewhere else.
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (naming || !refocus.current) return;
    refocus.current = false;
    nameRef.current?.focus({ preventScroll: true });
  }, [naming]);
  return (
    <Box
      data-colab-section={id}
      data-target={target ? '' : undefined}
      data-moving={moving ? '' : undefined}
      data-selected={selected ? '' : undefined}
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        ['--colab-section-width' as string]: `${box.width}px`,
      }}
    >
      <Bar data-colab-section-bar={id} role="group" aria-label={`Section ${name}, ${stories}`}>
        {naming ? (
          <SectionNameInput
            name={name}
            onDone={(next, byKey) => {
              refocus.current = byKey;
              if (next === null) actions.startNaming(null);
              else actions.rename(id, next);
            }}
          />
        ) : (
          <Name
            ref={nameRef}
            type="button"
            title={readOnly ? name : `${name}: drag to move its stories, double-click to rename`}
            aria-label={readOnly ? `Select ${name}` : `${name}. Arrow keys move the section, Enter renames it`}
            aria-keyshortcuts={readOnly ? undefined : 'ArrowLeft ArrowRight ArrowUp ArrowDown Enter F2'}
            data-colab-section-name=""
            data-read-only={readOnly ? '' : undefined}
            onPointerDown={(event) => {
              if (!readOnly && event.button === 0) actions.press(id, event);
            }}
            onClick={(event) => actions.select(id, event.shiftKey)}
            onDoubleClick={(event) => {
              if (!readOnly && !event.shiftKey) actions.startNaming(id);
            }}
            onKeyDown={(event) => {
              if (readOnly || event.altKey || event.ctrlKey || event.metaKey) return;
              const by = nudgeFor(event.key, event.shiftKey);
              if (!by && event.key !== 'Enter' && event.key !== 'F2') return;
              event.preventDefault();
              event.stopPropagation();
              if (by) actions.nudge(id, by);
              else actions.startNaming(id);
            }}
          >
            {name}
          </Name>
        )}
        {!naming && <CopyLink url={actions.linkTo(id)} what={`section ${name}`} style={{ minWidth: 22, height: 22 }} />}
        {!readOnly && !naming && (
          <Ungroup
            type="button"
            title="Remove section, keep its stories"
            aria-label={`Remove section ${name}, keep its stories`}
            data-colab-section-ungroup=""
            onClick={() => actions.ungroup(id)}
          >
            <CloseIcon size={10} />
          </Ungroup>
        )}
      </Bar>
    </Box>
  );
}

function SectionNameInput({
  name,
  onDone,
}: {
  name: string;
  /** The name typed, or `null` to keep the old one; `byKey`: with Enter or Escape. */
  onDone: (name: string | null, byKey: boolean) => void;
}) {
  const [value, setValue] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  // Removing a focused input blurs it, after Enter or Escape already answered.
  const done = useRef(false);
  const finish = (next: string | null, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    const trimmed = next?.trim();
    onDone(trimmed && trimmed !== name ? trimmed : null, byKey);
  };
  useLayoutEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.select();
  }, []);
  return (
    <NameInput
      ref={ref}
      type="text"
      aria-label="Section name"
      data-colab-section-input=""
      value={value}
      maxLength={MAX_SECTION_NAME_LENGTH}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(value, false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === 'Enter' ? value : null, true);
      }}
    />
  );
}
