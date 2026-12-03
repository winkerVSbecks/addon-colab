// @vitest-environment happy-dom
// The view menu, rendered with React in happy-dom: the button (name, popup, ArrowDown opens) and the
// panel's keyboard (one tab stop on the current view, arrow keys, Home/End) and choices.
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CollectionView } from '../../collection-file';
import { StorybookThemeProvider } from '../../ui-theme';
import { ViewMenu, ViewPanel } from './ViewMenu';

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

function renderPanel(view: CollectionView) {
  const onChange = vi.fn();
  const onHide = vi.fn();
  act(() => root.render(createElement(LightTheme, null, createElement(ViewPanel, { view, onChange, onHide }))));
  const items = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  return { onChange, onHide, items };
}

const key = (target: Element, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });

describe('ViewPanel', () => {
  it('lists the four views as radio menu items, the current one checked, focused and the only tab stop', () => {
    const { items } = renderPanel('columns');
    expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Views');
    expect(items.map((item) => item.dataset.colabView)).toEqual(['grid', 'rows', 'columns', 'canvas']);
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false']);
    expect(items.filter((item) => item.tabIndex === 0)).toEqual([items[2]]);
    expect(document.activeElement).toBe(items[2]);
    expect(items[2]!.textContent).toContain('Columns');
  });

  it('moves focus with the arrow keys, wrapping, and with Home and End, without choosing', () => {
    const { items, onChange } = renderPanel('grid');
    key(items[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    expect(items[1]!.tabIndex).toBe(0);
    key(items[1]!, 'ArrowUp');
    key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[3]);
    key(items[3]!, 'Home');
    expect(document.activeElement).toBe(items[0]);
    key(items[0]!, 'End');
    expect(document.activeElement).toBe(items[3]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('chooses a view on click (Enter and Space click a button) and closes', () => {
    const { items, onChange, onHide } = renderPanel('grid');
    act(() => items[3]!.click());
    expect(onChange).toHaveBeenCalledWith('canvas');
    expect(onHide).toHaveBeenCalled();
  });

  it('closes without a change when the current view is chosen', () => {
    const { items, onChange, onHide } = renderPanel('rows');
    act(() => items[1]!.click());
    expect(onChange).not.toHaveBeenCalled();
    expect(onHide).toHaveBeenCalled();
  });
});

describe('ViewMenu', () => {
  function renderMenu(view: CollectionView) {
    act(() =>
      root.render(createElement(LightTheme, null, createElement(ViewMenu, { view, onChange: vi.fn(), label: Label }))),
    );
    return host.querySelector<HTMLButtonElement>('[data-colab-view-menu]')!;
  }

  it('names the current view and says it opens a menu', () => {
    const button = renderMenu('rows');
    expect(button.getAttribute('aria-label')).toBe('View: Rows');
    // Storybook's PopoverProvider opens a dialog, which holds the menu (as in the viewport menu).
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.dataset.colabViewCurrent).toBe('rows');
    expect(button.textContent).toBe('Rows');
  });

  it('opens on ArrowDown', () => {
    const button = renderMenu('grid');
    key(button, 'ArrowDown');
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });
});
