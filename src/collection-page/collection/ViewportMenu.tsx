/**
 * A menu to choose the viewport stories render at: the default (each view's own size, or the
 * story's own viewport), one of the project's Storybook viewports, or a custom width in pixels.
 * Used in the page toolbar (every story) and in each frame's header (that story only).
 *
 * Built from Storybook's `PopoverProvider`, `Button` and `Form.Input`. The options follow the ARIA
 * menu pattern with radio items (`role="menuitemradio"`, `aria-checked`): one tab stop (the checked
 * option, focused when the menu opens), arrow keys and Home/End move between options, and Enter or
 * Space chooses one. The trigger shows the active viewport's name or width when one is chosen, and
 * only an icon for the default.
 *
 * In the toolbar, choosing any entry (even the checked one) sets the collection's viewport and
 * clears every story's own viewport in this collection, in one write: the page does that in its
 * `onChange`. The menu names the stories that set a viewport in their story file (`fromStoryFile`),
 * which keep it. It also offers "Reset temporary widths" while stories have a temporary width from
 * the Canvas view's width handle (`temporary`).
 *
 * In a frame's header, `own` says the story has its own viewport in this collection: the menu says
 * so at the top, and its default entry is the way back ("Use collection viewport").
 */
import React, { useEffect, useId, useRef, useState } from 'react';

import { Button, Form, PopoverProvider } from 'storybook/internal/components';
import { BrowserIcon, CheckIcon, GrowIcon, MobileIcon, RulerIcon, TabletIcon, WatchIcon } from '@storybook/icons';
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
  /** What the default means here, e.g. "Each view's own size" or "Its own viewport: Small mobile". */
  defaultHint: string;
  /**
   * The trigger's text: the active viewport's name or width. Undefined shows only the icon (the
   * view's default size is in effect).
   */
  label?: string;
  /** Storybook's viewport type of what is in effect, for the icon. */
  type?: string;
  /** What the menu sets, for screen readers and the tooltip: "Viewport for every story". */
  ariaLabel: string;
  /** `data-colab-viewport-menu` on the trigger: `collection` or `item`. */
  scope: 'collection' | 'item';
  /** The collection menu only: stories that set a viewport in their story file, which keep it. */
  fromStoryFile?: number;
  /** The story menu only: what the story's own viewport in this collection is, when it has one. */
  own?: string;
  /** The collection menu only: stories at a temporary width (Canvas view, this tab only). */
  temporary?: TemporaryWidthsSummary;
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

/** What the toolbar menu says about stories at a temporary width. */
export function temporaryText(count: number): string {
  return `${storiesText(count)} ${count === 1 ? 'has a temporary width' : 'have a temporary width'} on the canvas, in this tab only. Choosing a viewport here resets ${count === 1 ? 'it' : 'them'}.`;
}

/** What the toolbar menu says about stories that set a viewport in their story file. */
export function storyFileText(count: number): string {
  // A no-break space keeps "it." from wrapping onto a line of its own where `text-wrap: pretty` is unsupported.
  return `${storiesText(count)} ${count === 1 ? 'sets a viewport in its' : 'set a viewport in their'} story file and ${count === 1 ? 'keeps' : 'keep'}\u00a0it.`;
}

/** What a story's menu says at the top while the story has its own viewport in this collection. */
export function ownText(label: string): string {
  return `Its own viewport in this collection: ${label}. The next choice in the toolbar clears it.`;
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
  fromStoryFile,
  own,
  temporary,
}: Omit<ViewportMenuProps, 'label' | 'type' | 'ariaLabel' | 'scope'> & { onHide: () => void }) {
  const inputId = useId();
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
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
  useEffect(() => {
    // Only when the menu opens.
    items()[stop]?.focus();
  }, []);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    const next = menuIndexForKey(index, list.length, event.key);
    if (next === null) return;
    event.preventDefault();
    list.forEach((item, i) => (item.tabIndex = i === next ? 0 : -1));
    list[next]!.focus();
  };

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
      <div role="menu" aria-label="Viewports" ref={menuRef} onKeyDown={onKeyDown}>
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
      {!!fromStoryFile && (
        <>
          <Divider />
          <Others>
            <p data-colab-viewport-story-own="">{storyFileText(fromStoryFile)}</p>
          </Others>
        </>
      )}
      {temporary && temporary.count > 0 && (
        <>
          <Divider />
          <Others>
            <p data-colab-viewport-temporary="">{temporaryText(temporary.count)}</p>
            <Button
              variant="outline"
              size="small"
              ariaLabel={false}
              tooltip="Puts every story back at its saved viewport"
              data-colab-viewport-reset-temporary=""
              onClick={() => {
                temporary.onReset();
                onHide();
              }}
            >
              Reset temporary widths
            </Button>
          </Others>
        </>
      )}
    </Panel>
  );
}

export function ViewportMenu({ label, type, ariaLabel, scope, ...panel }: ViewportMenuProps) {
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
        data-colab-viewport-menu={scope}
        data-colab-viewport-label={label}
        data-colab-viewport-own={panel.own ? '' : undefined}
      >
        <ViewportIcon type={label ? type : undefined} />
        {label && <span>{label}</span>}
      </Trigger>
    </PopoverProvider>
  );
}
