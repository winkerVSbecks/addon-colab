// @vitest-environment happy-dom
// The viewport menu's panel, rendered with React in happy-dom: keyboard (one tab stop, arrow keys,
// Home/End), the custom width's own error message, and the actions on every story.
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewportChoice } from '../../collection-file';
import { StorybookThemeProvider } from '../../ui-theme';
import { DEFAULT_VIEWPORT_OPTIONS } from '../../viewports';
import {
  type ApplyToAllSummary,
  type TemporaryWidthsSummary,
  ViewportMenu,
  ViewportPanel,
  applyText,
  ownText,
  storyFileText,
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

function applyToAll(overrides: Partial<ApplyToAllSummary> = {}): ApplyToAllSummary {
  return {
    label: 'Tablet',
    done: false,
    fromStoryFile: 0,
    onApply: vi.fn(),
    auto: { hint: '480 wide', done: false, onApply: vi.fn() },
    ...overrides,
  };
}

function renderPanel(
  value?: ViewportChoice,
  apply?: ApplyToAllSummary,
  temporary?: TemporaryWidthsSummary,
  own?: string,
) {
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
          defaultHint: '480px wide',
          applyToAll: apply,
          own,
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

  it("in a story's header, says when the story has its own viewport, above the way back", () => {
    renderPanel({ name: 'tablet' }, undefined, undefined, 'Tablet');
    const line = host.querySelector('[data-colab-viewport-own]')!;
    expect(line.textContent).toBe(ownText('Tablet'));
    expect(line.textContent).toBe(
      'Its own viewport in this collection: Tablet. Applying a viewport to all stories clears it.',
    );
    expect(
      line.compareDocumentPosition(host.querySelector('[role="menu"]')!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    act(() => root.unmount());
    root = createRoot(host);
    renderPanel();
    expect(host.querySelector('[data-colab-viewport-own]')).toBeNull();
  });
});

describe('the actions on every story', () => {
  const actions = () => [
    ...host.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="All stories"] [role="menuitem"]'),
  ];
  const description = (button: Element) =>
    host.ownerDocument.getElementById(button.getAttribute('aria-describedby')!)?.textContent;

  it("applies this story's viewport to all stories, said with its effect, and closes", () => {
    const apply = applyToAll();
    const { onHide, onChange } = renderPanel({ name: 'tablet' }, apply);
    const [button] = actions();
    expect(button!.dataset.colabViewportApplyAll).toBe('');
    expect(button!.textContent).toBe('Apply to all storiesTablet');
    expect(description(button!)).toBe(
      "Every story renders at Tablet. Clears each story's own viewport and temporary width.",
    );
    act(() => button!.click());
    expect(apply.onApply).toHaveBeenCalledTimes(1);
    expect(apply.auto.onApply).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(onHide).toHaveBeenCalled();
  });

  it('is disabled, and says why, while every story already renders at it', () => {
    const apply = applyToAll({ done: true });
    const { onHide } = renderPanel(undefined, apply);
    const [button] = actions();
    expect(button!.getAttribute('aria-disabled')).toBe('true');
    expect(description(button!)).toBe('Every story already renders at Tablet.');
    act(() => button!.click());
    expect(apply.onApply).not.toHaveBeenCalled();
    expect(onHide).not.toHaveBeenCalled();
  });

  it('names stories whose story file sets a viewport, which keep it', () => {
    renderPanel(undefined, applyToAll({ fromStoryFile: 1 }));
    expect(host.querySelector('[data-colab-viewport-story-own]')?.textContent).toBe(
      '1 story sets a viewport in its story file and keeps\u00a0it.',
    );
    expect(storyFileText(2)).toBe('2 stories set a viewport in their story file and keep\u00a0it.');
  });

  it('says every other story already renders at it while stories whose story file sets a viewport keep theirs', () => {
    renderPanel(undefined, applyToAll({ done: true, fromStoryFile: 1 }));
    const [button] = actions();
    expect(button!.getAttribute('aria-disabled')).toBe('true');
    expect(description(button!)).toBe(
      'Every other story already renders at Tablet. 1 story sets a viewport in its story file and keeps\u00a0it.',
    );
  });

  it('offers Auto for all stories unless this story is at Auto', () => {
    const apply = applyToAll();
    renderPanel(undefined, apply);
    const auto = host.querySelector<HTMLButtonElement>('[data-colab-viewport-apply-auto]')!;
    expect(description(auto)).toBe(applyText('Auto', false));
    act(() => auto.click());
    expect(apply.auto.onApply).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    root = createRoot(host);
    renderPanel(undefined, applyToAll({ label: 'Auto' }));
    expect(host.querySelector('[data-colab-viewport-apply-auto]')).toBeNull();
  });

  it('is its own menu: one tab stop, and the arrow keys move between its items', () => {
    renderPanel(undefined, applyToAll(), { count: 2, onReset: vi.fn() });
    const list = actions();
    expect(list.map((item) => item.tabIndex)).toEqual([0, -1, -1]);
    list[0]!.focus();
    key(list[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(list[2]);
    expect(list.map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
  });

  it('offers no temporary widths reset when no story has one', () => {
    renderPanel(undefined, applyToAll(), { count: 0, onReset: vi.fn() });
    expect(host.querySelector('[data-colab-viewport-temporary]')).toBeNull();
    expect(host.querySelector('[data-colab-viewport-reset-temporary]')).toBeNull();
  });

  it('says how many stories have a temporary width and resets them all', () => {
    const onReset = vi.fn();
    const { onHide, onChange } = renderPanel(undefined, undefined, { count: 2, onReset });
    const button = host.querySelector<HTMLButtonElement>('[data-colab-viewport-reset-temporary]')!;
    expect(button.textContent).toBe('Reset temporary widths2 stories');
    expect(button.tabIndex).toBe(0);
    expect(description(button)).toBe('2 stories have a temporary width on the canvas, in this tab only.');
    act(() => button.click());
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(onHide).toHaveBeenCalled();
    expect(temporaryText(1)).toBe('1 story has a temporary width on the canvas, in this tab only.');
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
            defaultHint: '480px wide',
            ariaLabel: 'Viewport for Button',
          }),
        ),
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[data-colab-viewport-menu]')!;
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it("marks a story's own viewport on the trigger and in its name", () => {
    act(() =>
      root.render(
        createElement(
          LightTheme,
          null,
          createElement(ViewportMenu, {
            options: DEFAULT_VIEWPORT_OPTIONS,
            value: { name: 'tablet' },
            onChange: vi.fn(),
            defaultLabel: 'Use collection viewport',
            defaultHint: 'Small mobile',
            label: 'Tablet',
            type: 'tablet',
            ariaLabel: 'Viewport for Button',
            own: 'Tablet',
          }),
        ),
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[data-colab-viewport-menu]')!;
    expect(button.hasAttribute('data-colab-viewport-own')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Viewport for Button: Tablet, its own');
  });
});
