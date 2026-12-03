// @vitest-environment happy-dom
// The viewport menu's panel, rendered with React in happy-dom: keyboard (one tab stop, arrow keys,
// Home/End) and the custom width's own error message.
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewportChoice } from '../../collection-file';
import { StorybookThemeProvider } from '../../ui-theme';
import { DEFAULT_VIEWPORT_OPTIONS } from '../../viewports';
import {
  type TemporaryWidthsSummary,
  type ViewportOthers,
  ViewportMenu,
  ViewportPanel,
  othersText,
  temporaryText,
} from './ViewportMenu';

const LightTheme = ({ children }: { children?: ReactNode }) =>
  createElement(StorybookThemeProvider as ComponentType<{ theme: 'light' }>, { theme: 'light' }, children);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function renderPanel(value?: ViewportChoice, others?: ViewportOthers, temporary?: TemporaryWidthsSummary) {
  const onChange = vi.fn();
  const onHide = vi.fn();
  act(() =>
    root.render(
      createElement(
        LightTheme,
        null,
        createElement(ViewportPanel, {
          options: DEFAULT_VIEWPORT_OPTIONS,
          value,
          onChange,
          onHide,
          defaultLabel: 'Auto',
          defaultHint: "Each view's own size",
          others,
          temporary,
        }),
      ),
    ),
  );
  const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  return { onChange, onHide, items };
}

const key = (target: Element, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });

describe('ViewportPanel', () => {
  it('is a menu of radio items with one tab stop, the checked one, focused on open', () => {
    const { items } = renderPanel({ name: 'tablet' });
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Viewports');
    expect(items.map((item) => item.dataset.colabViewportOption)).toEqual([
      'default',
      'mobile1',
      'mobile2',
      'tablet',
      'desktop',
    ]);
    expect(items.filter((item) => item.tabIndex === 0).map((item) => item.dataset.colabViewportOption)).toEqual([
      'tablet',
    ]);
    expect(document.activeElement).toBe(items[3]);
  });

  it('starts on the default when nothing or a custom width is chosen', () => {
    expect(renderPanel().items[0]!.tabIndex).toBe(0);
    act(() => root.unmount());
    root = createRoot(host);
    expect(renderPanel({ width: 390 }).items[0]!.tabIndex).toBe(0);
  });

  it('moves focus and the tab stop with the arrow keys, wrapping, and with Home and End, without choosing', () => {
    const { items, onChange } = renderPanel();
    key(items[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    expect(items[1]!.tabIndex).toBe(0);
    expect(items[0]!.tabIndex).toBe(-1);
    key(items[1]!, 'ArrowUp');
    key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[4]);
    key(items[4]!, 'ArrowRight');
    expect(document.activeElement).toBe(items[0]);
    key(items[0]!, 'End');
    expect(document.activeElement).toBe(items[4]);
    key(items[4]!, 'Home');
    expect(document.activeElement).toBe(items[0]);
    expect(items.filter((item) => item.tabIndex === 0)).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('chooses an option on click and closes', () => {
    const { items, onChange, onHide } = renderPanel();
    act(() => items[2]!.click());
    expect(onChange).toHaveBeenCalledWith({ name: 'mobile2' });
    expect(onHide).toHaveBeenCalled();
  });

  it.each(['', '12', '5000', '390.5'])('shows its own message for the custom width %j', (width) => {
    const { onChange } = renderPanel();
    const form = host.querySelector('form')!;
    expect(form.noValidate).toBe(true);
    const input = host.querySelector<HTMLInputElement>('[data-colab-viewport-width]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, width);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Enter a whole number from 40 to 4000.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('applies a valid custom width', () => {
    const { onChange } = renderPanel();
    const input = host.querySelector<HTMLInputElement>('[data-colab-viewport-width]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '390');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onChange).toHaveBeenCalledWith({ width: 390 });
  });

  it('says nothing about other stories when the setting reaches them all', () => {
    renderPanel(undefined, { total: 3, kept: 0, fromStoryFile: 0, onApplyToAll: vi.fn() });
    expect(host.querySelector('[data-colab-viewport-overrides]')).toBeNull();
    expect(host.querySelector('[data-colab-viewport-apply-all]')).toBeNull();
    expect(host.querySelector('[data-colab-viewport-story-own]')).toBeNull();
  });

  it('says how many stories keep their own viewport and applies the setting to all of them', () => {
    const onApplyToAll = vi.fn();
    const { onHide } = renderPanel({ name: 'tablet' }, { total: 4, kept: 4, fromStoryFile: 0, onApplyToAll });
    expect(host.querySelector('[data-colab-viewport-overrides]')?.textContent).toBe(
      '4 of 4 stories have their own viewport here, so this setting skips them.',
    );
    act(() => host.querySelector<HTMLButtonElement>('[data-colab-viewport-apply-all]')!.click());
    expect(onApplyToAll).toHaveBeenCalledTimes(1);
    expect(onHide).toHaveBeenCalled();
  });

  it('names stories whose story file sets a viewport, without offering to change them', () => {
    renderPanel(undefined, { total: 2, kept: 0, fromStoryFile: 1, onApplyToAll: vi.fn() });
    expect(host.querySelector('[data-colab-viewport-story-own]')?.textContent).toBe(
      '1 story sets a viewport in its story file and keeps it.',
    );
    expect(host.querySelector('[data-colab-viewport-apply-all]')).toBeNull();
  });
});

describe('temporary widths in the toolbar menu', () => {
  it('offers nothing when no story has a temporary width', () => {
    renderPanel(undefined, undefined, { count: 0, onReset: vi.fn() });
    expect(host.querySelector('[data-colab-viewport-temporary]')).toBeNull();
    expect(host.querySelector('[data-colab-viewport-reset-temporary]')).toBeNull();
  });

  it('says how many stories have one and resets them all', () => {
    const onReset = vi.fn();
    const { onHide, onChange } = renderPanel(undefined, undefined, { count: 2, onReset });
    expect(host.querySelector('[data-colab-viewport-temporary]')?.textContent).toBe(
      '2 stories have a temporary width on the canvas, in this tab only. Choosing a viewport here resets them.',
    );
    const button = host.querySelector<HTMLButtonElement>('[data-colab-viewport-reset-temporary]')!;
    expect(button.textContent).toBe('Reset temporary widths');
    act(() => button.click());
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(onHide).toHaveBeenCalled();
  });

  it('reads well for one', () => {
    expect(temporaryText(1)).toBe(
      '1 story has a temporary width on the canvas, in this tab only. Choosing a viewport here resets it.',
    );
  });
});

describe('othersText', () => {
  it('reads well for one and for several', () => {
    expect(othersText({ total: 3, kept: 1, fromStoryFile: 2, onApplyToAll: () => {} })).toEqual({
      kept: '1 of 3 stories has its own viewport here, so this setting skips it.',
      fromStoryFile: '2 stories set a viewport in their story file and keep it.',
    });
  });
});

describe('ViewportMenu trigger', () => {
  it('says it opens a dialog: the popover holds the menu and also a width form and buttons', () => {
    act(() =>
      root.render(
        createElement(
          LightTheme,
          null,
          createElement(ViewportMenu, {
            options: DEFAULT_VIEWPORT_OPTIONS,
            value: undefined,
            onChange: vi.fn(),
            defaultLabel: 'Auto',
            defaultHint: "Each view's own size",
            ariaLabel: 'Viewport for every story',
            scope: 'collection',
          }),
        ),
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[data-colab-viewport-menu]')!;
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  });
});
