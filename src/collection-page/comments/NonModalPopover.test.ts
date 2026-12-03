// @vitest-environment happy-dom
// The new-thread composer's popover: it must leave the rest of the page usable (the thread sidebar),
// unlike Storybook's modal PopoverProvider.
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StorybookThemeProvider } from '../../ui-theme';
import { NonModalPopover, popoverPosition } from './NonModalPopover';

const LightTheme = ({ children }: { children?: ReactNode }) =>
  createElement(StorybookThemeProvider as ComponentType<{ theme: 'light' }>, { theme: 'light' }, children);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let anchor: HTMLButtonElement;
let sidebar: HTMLButtonElement;

beforeEach(() => {
  host = document.createElement('div');
  anchor = document.createElement('button');
  sidebar = document.createElement('button');
  sidebar.setAttribute('data-sidebar', '');
  document.body.append(host, anchor, sidebar);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function render(onClose = vi.fn()) {
  act(() =>
    root.render(
      createElement(
        LightTheme,
        null,
        createElement(
          NonModalPopover,
          { anchor, ariaLabel: 'New thread', onClose },
          createElement('textarea', { 'data-composer': '' }),
        ),
      ),
    ),
  );
  return onClose;
}

const pointerDown = (target: Element) =>
  act(() => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  });

describe('NonModalPopover', () => {
  it('renders in a portal on the body, as a non-modal dialog', () => {
    render();
    const dialog = document.querySelector('[data-colab-popover]')!;
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('New thread');
    expect(dialog.getAttribute('aria-modal')).toBeNull();
    expect(dialog.querySelector('[data-composer]')).not.toBeNull();
  });

  it('leaves the rest of the page usable: nothing made inert or hidden, presses reach their target', () => {
    render();
    for (const element of [host, anchor, sidebar]) {
      expect(element.hasAttribute('inert')).toBe(false);
      expect(element.getAttribute('aria-hidden')).toBeNull();
    }
    const clicked = vi.fn();
    sidebar.addEventListener('click', clicked);
    pointerDown(sidebar);
    act(() => sidebar.click());
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('tells its owner about a press outside, with the target, but not about one inside or on the anchor', () => {
    const onClose = render();
    pointerDown(document.querySelector('[data-composer]')!);
    pointerDown(anchor);
    expect(onClose).not.toHaveBeenCalled();
    pointerDown(sidebar);
    expect(onClose).toHaveBeenCalledWith('outside', sidebar);
  });

  it('closes on Escape and gives focus back to its anchor', () => {
    const onClose = render();
    const box = document.querySelector<HTMLTextAreaElement>('[data-composer]')!;
    box.focus();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      box.dispatchEvent(event);
    });
    expect(onClose).toHaveBeenCalledWith('escape');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(anchor);
  });
});

describe('popoverPosition', () => {
  const view = { width: 1000, height: 800 };
  const size = { width: 300, height: 200 };

  it('goes to the right of the anchor, top-aligned', () => {
    expect(popoverPosition({ left: 100, top: 50, right: 120 }, size, view)).toEqual({ left: 128, top: 50 });
  });

  it('goes to the left when there is no room on the right', () => {
    expect(popoverPosition({ left: 800, top: 50, right: 820 }, size, view)).toEqual({ left: 492, top: 50 });
  });

  it('stays inside the window', () => {
    expect(popoverPosition({ left: 100, top: 700, right: 120 }, size, view)).toEqual({ left: 128, top: 592 });
    expect(popoverPosition({ left: 100, top: -40, right: 120 }, size, view).top).toBe(8);
    expect(popoverPosition({ left: 150, top: 0, right: 170 }, { width: 990, height: 100 }, view).left).toBe(8);
  });
});
