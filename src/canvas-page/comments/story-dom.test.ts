// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { elementAtStoryPoint, storyDocument, storyFacts, storyRendered } from './story-dom';
import { isTyping } from './use-threads';

afterEach(() => {
  delete (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__;
  document.body.innerHTML = '';
  document.body.removeAttribute('inert');
  document.body.className = '';
});

describe('elementAtStoryPoint', () => {
  it('lifts inert for the hit test (a frozen story) and puts it back as it was', () => {
    document.body.setAttribute('inert', 'true');
    const button = document.createElement('button');
    document.body.append(button);
    const seen: (string | null)[] = [];
    document.elementFromPoint = vi.fn(() => {
      seen.push(document.body.getAttribute('inert'));
      return button;
    });
    expect(elementAtStoryPoint(document, { x: 10, y: 10 })).toBe(button);
    expect(seen).toEqual([null]);
    expect(document.body.getAttribute('inert')).toBe('true');
  });

  it('leaves a body that is not inert alone, also when the hit test throws', () => {
    document.elementFromPoint = vi.fn(() => {
      throw new Error('boom');
    });
    expect(() => elementAtStoryPoint(document, { x: 0, y: 0 })).toThrow('boom');
    expect(document.body.hasAttribute('inert')).toBe(false);
    document.body.setAttribute('inert', '');
    expect(() => elementAtStoryPoint(document, { x: 0, y: 0 })).toThrow('boom');
    expect(document.body.getAttribute('inert')).toBe('');
  });
});

describe('storyRendered', () => {
  it('needs Storybook to show the story and the root to have content', () => {
    document.body.innerHTML = '<div id="storybook-root"></div>';
    expect(storyRendered(document)).toBe(false);
    document.body.classList.add('sb-show-main');
    expect(storyRendered(document)).toBe(false);
    document.getElementById('storybook-root')!.innerHTML = '<button>Hi</button>';
    expect(storyRendered(document)).toBe(true);
  });
});

describe('storyDocument', () => {
  it('is null without an iframe or a readable document', () => {
    expect(storyDocument(null)).toBeNull();
    const iframe = {
      get contentDocument() {
        throw new Error('cross-origin');
      },
    } as unknown as HTMLIFrameElement;
    expect(storyDocument(iframe)).toBeNull();
  });
});

describe('storyFacts', () => {
  it('reads title and story file from the preview’s index', () => {
    (globalThis as { __STORYBOOK_PREVIEW__?: unknown }).__STORYBOOK_PREVIEW__ = {
      storyStoreValue: {
        storyIndex: {
          entries: {
            'example-button--primary': { title: 'Example/Button', importPath: './src/stories/Button.stories.ts' },
          },
        },
      },
    };
    expect(storyFacts('example-button--primary')).toEqual({
      storyId: 'example-button--primary',
      title: 'Example/Button',
      importPath: './src/stories/Button.stories.ts',
    });
    expect(storyFacts('missing--story')).toBeNull();
  });

  it('is null without a preview', () => {
    expect(storyFacts('example-button--primary')).toBeNull();
  });
});

describe('isTyping', () => {
  const key = (target: EventTarget, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'c', bubbles: true, ...init });
    Object.defineProperty(event, 'target', { value: target });
    return event;
  };

  it('is true in fields and with modifiers, false elsewhere', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const plain = document.createElement('div');
    document.body.append(input, textarea, editable, plain);
    expect(isTyping(key(input))).toBe(true);
    expect(isTyping(key(textarea))).toBe(true);
    expect(isTyping(key(editable))).toBe(true);
    expect(isTyping(key(plain))).toBe(false);
    expect(isTyping(key(plain, { metaKey: true }))).toBe(true);
    expect(isTyping(key(plain, { ctrlKey: true }))).toBe(true);
  });
});
