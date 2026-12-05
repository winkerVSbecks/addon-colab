/**
 * The viewport menu in each story frame's header: the viewport that story renders at, the default
 * (the collection's viewport, or the story's own from its story file), one of the project's Storybook
 * viewports, or a custom width in pixels. The collection bar has no viewport menu: a story's menu
 * also acts on every story.
 *
 * Built from Storybook's `PopoverProvider`, `Button` and `Form.Input`. The options follow the ARIA
 * menu pattern with radio items (`role="menuitemradio"`, `aria-checked`): one tab stop (the checked
 * option, focused when the menu opens), arrow keys and Home/End move between options, and Enter or
 * Space chooses one. The trigger shows the active viewport's name or width when one is chosen, and
 * only an icon for the default.
 *
 * `own` says the story has its own viewport in this collection: the menu says so at the top, and its
 * default entry is the way back ("Use collection viewport").
 *
 * Below the custom width, a second menu (`role="menuitem"`, same keys) acts on every story, each item
 * described by the note under it (`aria-describedby`):
 * - "Apply to all stories" (`applyToAll`) sets the collection viewport to the one this story renders
 *   at and clears every story's own viewport and temporary width, in one write (the page does that in
 *   `onApply`). The note names the stories that set a viewport in their story file, which keep it. It
 *   is disabled (`aria-disabled`, still focusable) while every story already renders at that viewport.
 * - "Apply Auto to all stories" does the same with no collection viewport, while this story is not at Auto.
 * - "Reset temporary widths" (`temporary`), while stories have one from the Canvas view's width handle.
 */
import React, { useEffect, useId, useRef, useState } from 'react';

import { Button, Form, PopoverProvider } from 'storybook/internal/components';
import {
  BrowserIcon,
  CheckIcon,
  GrowIcon,
  MobileIcon,
  RulerIcon,
  ShareAltIcon,
  TabletIcon,
  UndoIcon,
  WatchIcon,
} from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, type ViewportChoice } from '../../collection-file';
import { type ViewportOption, viewportSize } from '../../viewports';
import {
  MenuHint as Hint,
  MenuName as Name,
  MenuOption as Option,
  MenuPanel as Panel,
  MenuTrigger as Trigger,
  menuIndexForKey,
} from './menu-parts';

interface ViewportMenuProps {
  /** The project's viewports. */
  options: readonly ViewportOption[];
  /** The stored choice; undefined is the default. */
  value: ViewportChoice | undefined;
  /** `null` goes back to the default. */
  onChange: (choice: ViewportChoice | null) => void;
  /** The default option's name, e.g. "Auto" or "Default". */
  defaultLabel: string;
  /** What the default means here, e.g. "480px wide" or "Its own viewport: Small mobile". */
  defaultHint: string;
  /**
   * The trigger's text: the active viewport's name or width. Undefined shows only the icon (the
   * view's default size is in effect).
   */
  label?: string;
  /** Storybook's viewport type of what is in effect, for the icon. */
  type?: string;
  /** What the menu sets, for screen readers and the tooltip: "Viewport for Button". */
  ariaLabel: string;
  /** What the story's own viewport in this collection is, when it has one. */
  own?: string;
  /** "Apply to all stories": this story's viewport for every story. */
  applyToAll?: ApplyToAllSummary;
  /** Stories at a temporary width (Canvas view, this tab only). */
  temporary?: TemporaryWidthsSummary;
}

/** "Apply to all stories" from one story's menu. */
export interface ApplyToAllSummary {
  /** The viewport this story renders at: "Tablet", "390px" or "Auto". */
  label: string;
  /** Every story already renders at it: applying would change nothing. */
  done: boolean;
  /** Stories that set a viewport in their story file, which keep it. */
  fromStoryFile: number;
  onApply: () => void;
  /** "Apply Auto to all stories", the way back to no collection viewport: offered while `label` is not Auto. */
  auto: { hint: string; done: boolean; onApply: () => void };
}

/** The stories at a temporary width, set with the Canvas view's width handle. */
export interface TemporaryWidthsSummary {
  count: number;
  /** Puts every story back at its saved viewport. */
  onReset: () => void;
}

function storiesText(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

/** What the menu says about stories at a temporary width. */
export function temporaryText(count: number): string {
  return `${storiesText(count)} ${count === 1 ? 'has a temporary width' : 'have a temporary width'} on the canvas, in this tab only.`;
}

/** What "Apply to all stories" does, or why it is disabled. Stories that set a viewport in their story file are named after it. */
export function applyText(label: string, done: boolean, fromStoryFile = 0): string {
  if (!done) return `Every story renders at ${label}. Clears each story's own viewport and temporary width.`;
  return `Every ${fromStoryFile > 0 ? 'other ' : ''}story already renders at ${label}.`;
}

/** What the menu says about stories that set a viewport in their story file. */
export function storyFileText(count: number): string {
  // A no-break space keeps "it." from wrapping onto a line of its own where `text-wrap: pretty` is unsupported.
  return `${storiesText(count)} ${count === 1 ? 'sets a viewport in its' : 'set a viewport in their'} story file and ${count === 1 ? 'keeps' : 'keep'}\u00a0it.`;
}

/** What a story's menu says at the top while the story has its own viewport in this collection. */
export function ownText(label: string): string {
  return `Its own viewport in this collection: ${label}. Applying a viewport to all stories clears it.`;
}

const Others = styled.div(({ theme }) => ({
  display: 'grid',
  justifyItems: 'start',
  gap: 6,
  maxWidth: 260,
  padding: '4px 8px 6px',
  color: theme.textMutedColor,
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  // `pretty`: no word left alone on a note's last line.
  '& p': { margin: 0, textWrap: 'pretty' },
}));

const Divider = styled.hr(({ theme }) => ({
  width: '100%',
  margin: '4px 0',
  border: 0,
  borderTop: `1px solid ${theme.appBorderColor}`,
}));

const Custom = styled.form(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: '1fr auto',
  alignItems: 'center',
  gap: 6,
  padding: '4px 8px 6px',
  '& label': { gridColumn: '1 / -1', color: theme.textMutedColor, fontSize: theme.typography.size.s1 },
  '& input': { minWidth: 0 },
}));

const ErrorText = styled.p(({ theme }) => ({
  gridColumn: '1 / -1',
  margin: 0,
  color: theme.color.negativeText,
  fontSize: theme.typography.size.s1,
}));

/** The label of the collection's default, no viewport. */
export const AUTO = 'Auto';

const VisuallyHidden = styled.span({
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
});

// An action, not a choice: aligned with the options' icons and names, under the check column.
const Action = styled(Option)(({ theme }) => ({
  '&[aria-disabled="true"]': { color: theme.textMutedColor, cursor: 'default', background: 'transparent' },
  '& > svg': { gridColumn: 2 },
}));

/** Arrow keys and Home/End move focus, and the one tab stop, between the items of the menu they are pressed in. */
function moveInMenu(event: React.KeyboardEvent<HTMLElement>) {
  const list = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const index = list.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  const next = menuIndexForKey(index, list.length, event.key);
  if (next === null) return;
  event.preventDefault();
  list.forEach((item, i) => (item.tabIndex = i === next ? 0 : -1));
  list[next]!.focus();
}

/** The icon for a Storybook viewport type. */
function ViewportIcon({ type }: { type?: string }) {
  switch (type) {
    case 'mobile':
      return <MobileIcon />;
    case 'tablet':
      return <TabletIcon />;
    case 'watch':
      return <WatchIcon />;
    case 'desktop':
      return <BrowserIcon />;
    case 'custom':
      return <RulerIcon />;
    default:
      return <GrowIcon />;
  }
}

export function ViewportPanel({
  options,
  value,
  onChange,
  defaultLabel,
  defaultHint,
  onHide,
  own,
  applyToAll,
  temporary,
}: Omit<ViewportMenuProps, 'label' | 'type' | 'ariaLabel'> & { onHide: () => void }) {
  const inputId = useId();
  const applyNoteId = useId();
  const autoNoteId = useId();
  const temporaryNoteId = useId();
  const temporaryCount = temporary?.count ?? 0;
  const [width, setWidth] = useState(value && 'width' in value ? String(value.width) : '');
  const [error, setError] = useState<string | null>(null);
  const choose = (choice: ViewportChoice | null) => {
    onChange(choice);
    onHide();
  };
  const checked = (key: string | null) =>
    key === null ? !value : !!value && 'name' in value && value.name === key ? true : false;
  // The tab stop: the checked option, or the first one when the choice is a custom width.
  const keys = [null, ...options.map((option) => option.key)];
  const stop = Math.max(
    0,
    keys.findIndex((key) => checked(key)),
  );
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only when the menu opens.
    menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[stop]?.focus();
  }, []);

  return (
    <Panel data-colab-viewport-panel="">
      {own && (
        <>
          <Others>
            <p data-colab-viewport-own="">{ownText(own)}</p>
          </Others>
          <Divider />
        </>
      )}
      <div role="menu" aria-label="Viewports" ref={menuRef} onKeyDown={moveInMenu}>
        <Option
          type="button"
          role="menuitemradio"
          tabIndex={stop === 0 ? 0 : -1}
          aria-checked={checked(null)}
          data-colab-viewport-option="default"
          onClick={() => choose(null)}
        >
          {checked(null) ? <CheckIcon /> : <span />}
          <GrowIcon />
          <Name>{defaultLabel}</Name>
          <Hint>{defaultHint}</Hint>
        </Option>
        {options.map((option, index) => (
          <Option
            key={option.key}
            type="button"
            role="menuitemradio"
            tabIndex={stop === index + 1 ? 0 : -1}
            aria-checked={checked(option.key)}
            data-colab-viewport-option={option.key}
            onClick={() => choose({ name: option.key })}
          >
            {checked(option.key) ? <CheckIcon /> : <span />}
            <ViewportIcon type={option.type} />
            <Name title={option.name}>{option.name}</Name>
            <Hint>{viewportSize(option)}</Hint>
          </Option>
        ))}
      </div>
      <Divider />
      <Custom
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const number = Number(width);
          if (!Number.isInteger(number) || number < MIN_VIEWPORT_WIDTH || number > MAX_VIEWPORT_WIDTH) {
            setError(`Enter a whole number from ${MIN_VIEWPORT_WIDTH} to ${MAX_VIEWPORT_WIDTH}.`);
            return;
          }
          choose({ width: number });
        }}
      >
        <label htmlFor={inputId}>Custom width (px)</label>
        <Form.Input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={MIN_VIEWPORT_WIDTH}
          max={MAX_VIEWPORT_WIDTH}
          step={1}
          size="flex"
          placeholder="e.g. 390"
          value={width}
          valid={error ? 'error' : undefined}
          data-colab-viewport-width=""
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            setWidth(event.target.value);
            setError(null);
          }}
        />
        <Button type="submit" variant="outline" size="small" ariaLabel={false} data-colab-viewport-apply="">
          Apply
        </Button>
        {error && <ErrorText role="alert">{error}</ErrorText>}
      </Custom>
      {(applyToAll || temporaryCount > 0) && (
        <>
          <Divider />
          <div role="menu" aria-label="All stories" onKeyDown={moveInMenu}>
            {applyToAll && (
              <Action
                type="button"
                role="menuitem"
                tabIndex={0}
                aria-disabled={applyToAll.done || undefined}
                aria-describedby={applyNoteId}
                data-colab-viewport-apply-all=""
                onClick={() => {
                  if (applyToAll.done) return;
                  applyToAll.onApply();
                  onHide();
                }}
              >
                <ShareAltIcon />
                <Name>Apply to all stories</Name>
                <Hint>{applyToAll.label}</Hint>
              </Action>
            )}
            {applyToAll && applyToAll.label !== AUTO && (
              <Action
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-disabled={applyToAll.auto.done || undefined}
                aria-describedby={autoNoteId}
                data-colab-viewport-apply-auto=""
                onClick={() => {
                  if (applyToAll.auto.done) return;
                  applyToAll.auto.onApply();
                  onHide();
                }}
              >
                <GrowIcon />
                <Name>Apply Auto to all stories</Name>
                <Hint>{applyToAll.auto.hint}</Hint>
              </Action>
            )}
            {temporary && temporaryCount > 0 && (
              <Action
                type="button"
                role="menuitem"
                tabIndex={applyToAll ? -1 : 0}
                aria-describedby={temporaryNoteId}
                data-colab-viewport-reset-temporary=""
                onClick={() => {
                  temporary.onReset();
                  onHide();
                }}
              >
                <UndoIcon />
                <Name>Reset temporary widths</Name>
                <Hint>{storiesText(temporaryCount)}</Hint>
              </Action>
            )}
          </div>
          <Others>
            {applyToAll && (
              <p id={applyNoteId} data-colab-viewport-apply-note="">
                {applyText(applyToAll.label, applyToAll.done, applyToAll.fromStoryFile)}
                {applyToAll.fromStoryFile > 0 && (
                  <>
                    {' '}
                    <span data-colab-viewport-story-own="">{storyFileText(applyToAll.fromStoryFile)}</span>
                  </>
                )}
              </p>
            )}
            {applyToAll && applyToAll.label !== AUTO && (
              <VisuallyHidden id={autoNoteId}>
                {applyText(AUTO, applyToAll.auto.done, applyToAll.fromStoryFile)}
                {applyToAll.fromStoryFile > 0 && ` ${storyFileText(applyToAll.fromStoryFile)}`}
              </VisuallyHidden>
            )}
            {temporaryCount > 0 && (
              <p id={temporaryNoteId} data-colab-viewport-temporary="">
                {temporaryText(temporaryCount)}
              </p>
            )}
          </Others>
        </>
      )}
    </Panel>
  );
}

export function ViewportMenu({ label, type, ariaLabel, ...panel }: ViewportMenuProps) {
  const shown = label ? (panel.own ? `${label}, its own` : label) : panel.defaultLabel;
  return (
    <PopoverProvider
      ariaLabel={ariaLabel}
      placement="bottom-end"
      padding={0}
      popover={({ onHide }) => <ViewportPanel {...panel} onHide={onHide} />}
    >
      <Trigger
        variant="ghost"
        padding="small"
        size="small"
        ariaLabel={`${ariaLabel}: ${shown}`}
        tooltip={label ? `${ariaLabel}: ${shown}` : ariaLabel}
        data-colab-viewport-menu="item"
        data-colab-viewport-label={label}
        data-colab-viewport-own={panel.own ? '' : undefined}
      >
        <ViewportIcon type={label ? type : undefined} />
        {label && <span>{label}</span>}
      </Trigger>
    </PopoverProvider>
  );
}
