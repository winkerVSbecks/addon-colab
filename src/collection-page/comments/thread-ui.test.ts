// @vitest-environment happy-dom
import { type ComponentType, type ReactNode, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';

import { MAX_MESSAGE_LENGTH } from '../../collection-file';
import { StorybookThemeProvider } from '../../ui-theme';
import { Composer, lengthHint } from './thread-ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LightTheme = ({ children }: { children?: ReactNode }) =>
  createElement(StorybookThemeProvider as ComponentType<{ theme: 'light' }>, { theme: 'light' }, children);

describe('Composer', () => {
  const field = (readOnly?: boolean) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const props = { name: 'thread', placeholder: 'Add a comment…', submitLabel: 'Comment', initial: 'Text' };
    act(() =>
      root.render(
        createElement(LightTheme, null, createElement(Composer, { ...props, readOnly, onSubmit: async () => true })),
      ),
    );
    const textarea = host.querySelector('textarea')!;
    const { readOnly: shown, value } = textarea;
    act(() => root.unmount());
    host.remove();
    return { readOnly: shown, value };
  };

  it('can make the text read-only, and leaves it editable otherwise (as on the canvas)', () => {
    expect(field(true)).toEqual({ readOnly: true, value: 'Text' });
    expect(field()).toEqual({ readOnly: false, value: 'Text' });
  });
});

describe('lengthHint', () => {
  it('says nothing well under the limit', () => {
    expect(lengthHint('')).toBeNull();
    expect(lengthHint('a'.repeat(8999))).toBeNull();
  });

  it('counts from 90% of the limit, trimmed as the message is saved', () => {
    expect(lengthHint('a'.repeat(9000))).toEqual({ over: false, message: '9,000 / 10,000' });
    expect(lengthHint(`  ${'a'.repeat(MAX_MESSAGE_LENGTH)}\n\n`)).toEqual({ over: false, message: '10,000 / 10,000' });
  });

  it('says by how much a message is over the limit', () => {
    expect(lengthHint('a'.repeat(MAX_MESSAGE_LENGTH + 1))).toEqual({
      over: true,
      message: '1 character over the 10,000 limit',
    });
    expect(lengthHint('a'.repeat(12_345))?.message).toBe('2,345 characters over the 10,000 limit');
  });
});
