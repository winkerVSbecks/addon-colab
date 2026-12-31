// @vitest-environment happy-dom
// The Arrange menu, rendered with React in happy-dom: the button (name, popup, ArrowDown opens) and the
// panel's keyboard (one tab stop, arrow keys, Home/End) and choices (actions, never checked).
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorybookThemeProvider } from '../../ui-theme';
import { ArrangeMenu, ArrangePanel } from './ArrangeMenu';

const LightTheme = ({ children }: { children?: ReactNode }) =>
  createElement(StorybookThemeProvider as ComponentType<{ theme: 'light' }>, { theme: 'light' }, children);
const Label = ({ children }: { children: ReactNode }) => createElement('span', null, children);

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

function renderPanel() {
  const onArrange = vi.fn();
  const onHide = vi.fn();
  act(() => root.render(createElement(LightTheme, null, createElement(ArrangePanel, { onArrange, onHide }))));
  const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  return { onArrange, onHide, items };
}

const key = (target: Element, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });

describe('ArrangePanel', () => {
  it('lists the three arrangements as plain menu items, none checked, the first focused and the only tab stop', () => {
    const { items } = renderPanel();
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Arrange');
    expect(items.map((item) => item.dataset.colabArrange)).toEqual(['grid', 'rows', 'columns']);
    expect(items.every((item) => !item.hasAttribute('aria-checked'))).toBe(true);
    expect(items.filter((item) => item.tabIndex === 0)).toEqual([items[0]]);
    expect(document.activeElement).toBe(items[0]);
  });

  it('moves focus with the arrow keys, wrapping, and with Home and End, without choosing', () => {
    const { items, onArrange } = renderPanel();
    key(items[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    expect(items[1]!.tabIndex).toBe(0);
    key(items[1]!, 'ArrowUp');
    key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[2]);
    key(items[2]!, 'Home');
    expect(document.activeElement).toBe(items[0]);
    key(items[0]!, 'End');
    expect(document.activeElement).toBe(items[2]);
    expect(onArrange).not.toHaveBeenCalled();
  });

  it('arranges on click (Enter and Space click a button) and closes, every time', () => {
    const { items, onArrange, onHide } = renderPanel();
    act(() => items[1]!.click());
    act(() => items[1]!.click());
    expect(onArrange.mock.calls).toEqual([['rows'], ['rows']]);
    expect(onHide).toHaveBeenCalledTimes(2);
  });
});

describe('ArrangePanel with sections', () => {
  it('offers the arrangements for the sections, then for the stories in them, as one list for the arrow keys', () => {
    const [onArrange, onArrangeSections, onHide] = [vi.fn(), vi.fn(), vi.fn()];
    act(() =>
      root.render(
        createElement(LightTheme, null, createElement(ArrangePanel, { onArrange, onArrangeSections, onHide })),
      ),
    );
    const groups = [...host.querySelectorAll('[role="group"]')];
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual(['Sections', 'Stories in each section']);
    const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(items).toHaveLength(6);
    expect(items.filter((item) => item.tabIndex === 0)).toEqual([items[0]]);
    key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[5]);
    act(() => items[2]!.click());
    expect(onArrangeSections.mock.calls).toEqual([['columns']]);
    act(() => items[3]!.click());
    expect(onArrange.mock.calls).toEqual([['grid']]);
  });
});

describe('ArrangeMenu', () => {
  function renderMenu(disabled = false) {
    act(() =>
      root.render(
        createElement(LightTheme, null, createElement(ArrangeMenu, { onArrange: vi.fn(), disabled, label: Label })),
      ),
    );
    return host.querySelector<HTMLButtonElement>('[data-colab-arrange-menu]')!;
  }

  it('is named Arrange and says it opens a menu', () => {
    const button = renderMenu();
    expect(button.getAttribute('aria-label')).toBe('Arrange stories');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.textContent).toBe('Arrange');
  });

  it('opens on ArrowDown', () => {
    const button = renderMenu();
    key(button, 'ArrowDown');
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('does not open with nothing to arrange', () => {
    const button = renderMenu(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    key(button, 'ArrowDown');
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});
