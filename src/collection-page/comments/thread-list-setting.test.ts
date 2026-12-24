// @vitest-environment happy-dom
// Whether the thread sidebar shows: remembered in localStorage, shared by the page, followed across tabs.
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  THREAD_LIST_STORAGE_KEY,
  readThreadListShown,
  resetThreadListCache,
  setThreadListShown,
  useThreadListShown,
} from './thread-list-setting';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
beforeEach(() => {
  localStorage.clear();
  resetThreadListCache();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
});

function render() {
  const host = document.createElement('div');
  const Probe = () => createElement('i', null, String(useThreadListShown()));
  root = createRoot(host);
  act(() => root!.render(createElement('div', null, createElement(Probe), createElement(Probe))));
  return () => host.textContent;
}

it('shows the sidebar until it is closed, whatever else is stored', () => {
  expect(readThreadListShown()).toBe(true);
  localStorage.setItem(THREAD_LIST_STORAGE_KEY, 'nonsense');
  expect(readThreadListShown()).toBe(true);
});

it('remembers the choice and updates every page', () => {
  const text = render();
  expect(text()).toBe('truetrue');
  act(() => setThreadListShown(false));
  expect(text()).toBe('falsefalse');
  resetThreadListCache();
  expect(readThreadListShown()).toBe(false);
  act(() => setThreadListShown(true));
  expect(text()).toBe('truetrue');
  expect(readThreadListShown()).toBe(true);
});

it('follows a change made in another tab', () => {
  const text = render();
  localStorage.setItem(THREAD_LIST_STORAGE_KEY, 'closed');
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' })));
  expect(text()).toBe('truetrue');
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: THREAD_LIST_STORAGE_KEY })));
  expect(text()).toBe('falsefalse');
});

it('still works for the page when storage refuses', () => {
  const text = render();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  act(() => setThreadListShown(false));
  expect(text()).toBe('falsefalse');
});
