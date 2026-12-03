/**
 * A menu to choose the viewport stories render at: the default (each view's own size, or the
 * story's own viewport), one of the project's Storybook viewports, or a custom width in pixels.
 * Used in the page toolbar (every story) and in each frame's header (that story only).
 *
 * Built from Storybook's `PopoverProvider`, `Button` and `Form.Input`. The options are a radio group
 * (`role="radio"`, `aria-checked`); the trigger shows the active viewport's name or width when one is
 * chosen, and only an icon for the default.
 */
import React, { useId, useState } from 'react';

import { Button, Form, PopoverProvider } from 'storybook/internal/components';
import { BrowserIcon, CheckIcon, GrowIcon, MobileIcon, RulerIcon, TabletIcon, WatchIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, type ViewportChoice } from '../../canvas-file';
import { type ViewportOption, viewportSize } from '../../viewports';

export interface ViewportMenuProps {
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
  /** `data-colab-viewport-menu` on the trigger: `canvas` or `item`. */
  scope: 'canvas' | 'item';
}

const Trigger = styled(Button)({
  maxWidth: 180,
  '& > span': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

const Panel = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 240,
  maxWidth: 320,
  padding: 4,
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  color: theme.color.defaultText,
}));

const Option = styled.button(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: '16px 14px 1fr auto',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  minHeight: 32,
  padding: '4px 8px',
  border: 0,
  borderRadius: theme.appBorderRadius,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  '&:hover': { background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
  '&[aria-checked="true"]': { color: theme.color.secondary, fontWeight: theme.typography.weight.bold },
  '& svg': { display: 'block' },
}));

const Hint = styled.span(({ theme }) => ({
  color: theme.textMutedColor,
  fontSize: theme.typography.size.s1,
  fontVariantNumeric: 'tabular-nums',
  fontWeight: theme.typography.weight.regular,
  whiteSpace: 'nowrap',
}));

const Name = styled.span({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });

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
export function ViewportIcon({ type }: { type?: string }) {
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

function ViewportPanel({
  options,
  value,
  onChange,
  defaultLabel,
  defaultHint,
  onHide,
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

  return (
    <Panel data-colab-viewport-panel="">
      <div role="radiogroup" aria-label="Viewports">
        <Option
          type="button"
          role="radio"
          aria-checked={checked(null)}
          data-colab-viewport-option="default"
          onClick={() => choose(null)}
        >
          {checked(null) ? <CheckIcon /> : <span />}
          <GrowIcon />
          <Name>{defaultLabel}</Name>
          <Hint>{defaultHint}</Hint>
        </Option>
        {options.map((option) => (
          <Option
            key={option.key}
            type="button"
            role="radio"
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
