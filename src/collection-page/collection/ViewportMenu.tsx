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
 * In the toolbar the menu also says which stories the setting skips (`others`): those with their own
 * viewport in this collection, with "Apply to all stories" to clear those in one write, and those
 * that set one in their story file, which keep it. It also offers "Reset temporary widths" while
 * stories have a temporary width from the Canvas view's width handle (`temporary`).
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
  /** The collection menu only: the stories the setting does not reach. */
  others?: ViewportOthers;
  /** The collection menu only: stories at a temporary width (Canvas view, this tab only). */
  temporary?: TemporaryWidthsSummary;
}

/** The stories at a temporary width, set with the Canvas view's width handle. */
export interface TemporaryWidthsSummary {
  count: number;
  /** Puts every story back at its saved viewport. */
  onReset: () => void;
}

/** The stories a collection-wide viewport skips. */
export interface ViewportOthers {
  /** Stories in the collection. */
  total: number;
  /** Stories with their own viewport in this collection (frame header menu, or an agent). */
  kept: number;
  /** Stories without one here that set a viewport in their story file. */
  fromStoryFile: number;
  /** Clears every story's own viewport in this collection, in one write. */
  onApplyToAll: () => void;
}

function storiesText(count: number): string {
  return count === 1 ? '1 story' : `${count} stories`;
}

/** What the toolbar menu says about stories at a temporary width. */
export function temporaryText(count: number): string {
  return `${storiesText(count)} ${count === 1 ? 'has a temporary width' : 'have a temporary width'} on the canvas, in this tab only. Choosing a viewport here resets ${count === 1 ? 'it' : 'them'}.`;
}

/** What the toolbar menu says about the stories it skips (`ViewportOthers`), as plain text. */
export function othersText(others: ViewportOthers): { kept?: string; fromStoryFile?: string } {
  return {
    kept: others.kept
      ? `${others.kept} of ${storiesText(others.total)} ${others.kept === 1 ? 'has its' : 'have their'} own viewport here, so this setting skips ${others.kept === 1 ? 'it' : 'them'}.`
      : undefined,
    fromStoryFile: others.fromStoryFile
      ? `${storiesText(others.fromStoryFile)} ${others.fromStoryFile === 1 ? 'sets a viewport in its' : 'set a viewport in their'} story file and ${others.fromStoryFile === 1 ? 'keeps it' : 'keep it'}.`
      : undefined,
  };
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
  '& p': { margin: 0 },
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
  others,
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
      {others && (others.kept > 0 || others.fromStoryFile > 0) && (
        <>
          <Divider />
          <Others>
            {others.kept > 0 && (
              <>
                <p data-colab-viewport-overrides="">{othersText(others).kept}</p>
                <Button
                  variant="outline"
                  size="small"
                  ariaLabel={false}
                  tooltip="Clears their own viewports, so this setting reaches every story"
                  data-colab-viewport-apply-all=""
                  onClick={() => {
                    others.onApplyToAll();
                    onHide();
                  }}
                >
                  Apply to all stories
                </Button>
              </>
            )}
            {others.fromStoryFile > 0 && <p data-colab-viewport-story-own="">{othersText(others).fromStoryFile}</p>}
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
        ariaLabel={label ? `${ariaLabel}: ${label}` : `${ariaLabel}: ${panel.defaultLabel}`}
        tooltip={label ? `${ariaLabel}: ${label}` : ariaLabel}
        data-colab-viewport-menu={scope}
        data-colab-viewport-label={label}
      >
        <ViewportIcon type={label ? type : undefined} />
        {label && <span>{label}</span>}
      </Trigger>
    </PopoverProvider>
  );
}
