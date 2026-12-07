// @vitest-environment happy-dom
// The canvas background menu, rendered with React in happy-dom: the button (name, popup), and the
// panel's items (Show dots checkbox, one radio per colour), keyboard and choices.
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorybookThemeProvider } from '../../ui-theme';
import { CanvasBackgroundMenu, CanvasBackgroundPanel } from './CanvasBackgroundMenu';
import { type CanvasBackground, DEFAULT_CANVAS_BACKGROUND } from './canvas-background';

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

const key = (target: Element, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });

function renderPanel(value: CanvasBackground = DEFAULT_CANVAS_BACKGROUND) {
  const onChange = vi.fn();
  act(() => root.render(createElement(LightTheme, null, createElement(CanvasBackgroundPanel, { value, onChange }))));
  const dots = host.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')!;
  const fills = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  return { onChange, dots, fills };
}

describe('CanvasBackgroundPanel', () => {
  it('shows the dots checkbox and one radio per colour, the current ones checked', () => {
    const { dots, fills } = renderPanel({ dots: false, fill: 'dark' });
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Canvas background');
    expect(dots.getAttribute('aria-checked')).toBe('false');
    expect(dots.textContent).toBe('Show dots');
    expect(fills.map((item) => item.dataset.colabCanvasFill)).toEqual(['theme', 'white', 'light', 'dark', 'black']);
    expect(
      fills.filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.textContent),
    ).toEqual(['Dark grey']);
    const group = host.querySelector('[role="group"]')!;
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe('Background');
  });

  it('focuses Show dots on open and moves with the arrow keys, Home and End', () => {
    const { dots, fills } = renderPanel();
    expect(document.activeElement).toBe(dots);
    key(dots, 'ArrowDown');
    expect(document.activeElement).toBe(fills[0]);
    key(fills[0]!, 'End');
    expect(document.activeElement).toBe(fills[4]);
    key(fills[4]!, 'ArrowDown');
    expect(document.activeElement).toBe(dots);
    expect([dots, ...fills].filter((item) => item.tabIndex === 0)).toEqual([dots]);
  });

  it('toggles the dots and chooses a colour', () => {
    const { dots, fills, onChange } = renderPanel();
    act(() => dots.click());
    act(() => fills[4]!.click());
    expect(onChange.mock.calls).toEqual([[{ dots: false }], [{ fill: 'black' }]]);
  });
});

describe('CanvasBackgroundMenu', () => {
  it('is a button named Canvas background that opens a menu on ArrowUp', () => {
    act(() =>
      root.render(
        createElement(
          LightTheme,
          null,
          createElement(CanvasBackgroundMenu, { value: DEFAULT_CANVAS_BACKGROUND, onChange: vi.fn() }),
        ),
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[data-colab-canvas-background-menu]')!;
    expect(button.getAttribute('aria-label')).toBe('Canvas background');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    key(button, 'ArrowUp');
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });
});
