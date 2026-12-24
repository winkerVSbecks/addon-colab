// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';

import { changedElement, lastStoryChange, restyledElement, snapshotStory, watchStoryChanges } from './story-change';

const PAGE = `<article>
  <header><h1>Ship faster</h1><a href="/signup">Sign up</a></header>
  <ul><li class="card">Fast</li><li class="card">Safe</li></ul>
  <footer id="foot"><p>Contact</p></footer>
</article>`;

let root: HTMLElement;
beforeEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '<div id="storybook-root"></div>';
  root = document.getElementById('storybook-root')!;
});

const render = (html: string) => {
  root.innerHTML = html;
  return snapshotStory(root);
};
/** The element that an edit from `PAGE` changes. */
const edit = (from: string, to: string) => {
  const before = render(PAGE);
  expect(PAGE).toContain(from);
  return changedElement(before, render(PAGE.replace(from, to)), root);
};

describe('changedElement', () => {
  it('finds changed text, attributes, tags and added elements', () => {
    expect(edit('Contact', 'Contact us')).toBe(root.querySelector('footer p'));
    expect(edit('"/signup"', '"/join"')).toBe(root.querySelector('a'));
    expect(edit('<h1>Ship faster</h1>', '<h2>Ship faster</h2>')).toBe(root.querySelector('h2'));
    expect(edit('<p>Contact</p>', '<p>Contact</p><small>2026</small>')).toBe(root.querySelector('small'));
  });

  it('points at what held a removed element', () => {
    expect(edit('<li class="card">Fast</li>', '')).toBe(root.querySelector('ul'));
  });

  it('takes the nearest element around several changes', () => {
    const before = render(PAGE);
    const after = render(PAGE.replace('Fast', 'Quick').replace('Safe', 'Secure'));
    expect(changedElement(before, after, root)).toBe(root.querySelector('ul'));
  });

  it('finds nothing in a render that is the same, or differs only in generated ids', () => {
    expect(changedElement(render(PAGE), render(PAGE), root)).toBeUndefined();
    const field = (id: string) => `<label for="${id}">Name</label><input id="${id}">`;
    expect(changedElement(render(field(':r1:')), render(field(':r2:')), root)).toBeUndefined();
  });

  it('is no element in particular when the story as a whole differs', () => {
    expect(changedElement(render('<p>a</p><p>b</p>'), render('<p>c</p><p>d</p>'), root)).toBeNull();
  });
});

describe('restyledElement', () => {
  const CSS = 'h1 { color: red } .card { padding: 4px } a { color: blue } @media (min-width: 1px) { p { margin: 0 } }';
  const restyle = (from: string, to: string) => {
    render(PAGE);
    expect(CSS).toContain(from);
    return restyledElement(CSS, CSS.replace(from, to), root, window as unknown as Window & typeof globalThis);
  };

  it('finds what a changed rule matches', () => {
    expect(restyle('color: red', 'color: green')).toBe(root.querySelector('h1'));
    expect(restyle('margin: 0', 'margin: 8px')).toBe(root.querySelector('p'));
  });

  it('takes the nearest element around several matches', () => {
    expect(restyle('padding: 4px', 'padding: 8px')).toBe(root.querySelector('ul'));
  });

  it('takes a rule for a state as one for its element', () => {
    expect(restyle('a { color: blue }', 'a { color: blue } a:hover { color: navy }')).toBe(root.querySelector('a'));
  });

  it('is on no element when nothing in the story matches, and finds nothing when no rule changed', () => {
    expect(restyle('h1 { color: red }', 'h1 { color: red } .modal { color: red }')).toBeNull();
    expect(restyle('color: red', 'color:  red')).toBeUndefined();
  });
});

describe('watchStoryChanges', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const mount = (html: string) => {
    const story = document.createElement('div');
    story.innerHTML = html;
    root.replaceChildren(story);
    return settle();
  };

  it('compares first renders, so what the story does afterwards is not taken for the edit', async () => {
    const iframe = document.createElement('iframe');
    watchStoryChanges(iframe, document);
    await mount(PAGE);
    expect(lastStoryChange(iframe)).toBeUndefined();
    // A play function, or the user.
    root.querySelector('h1')!.textContent = 'Clicked';
    await settle();
    await mount(PAGE.replace('Contact', 'Contact us'));
    const change = lastStoryChange(iframe);
    expect(root.querySelector(change!.selector!)).toBe(root.querySelector('footer p'));
    // An update to some other story renders this one again, with nothing changed.
    await mount(PAGE.replace('Contact', 'Contact us'));
    expect(lastStoryChange(iframe)).toBe(change);
  });

  it("follows Vite's stylesheets", async () => {
    document.head.innerHTML = '<style data-vite-dev-id="/page.css">h1 { color: red }</style>';
    const iframe = document.createElement('iframe');
    watchStoryChanges(iframe, document);
    await mount(PAGE);
    document.querySelector('style')!.textContent = 'h1 { color: green }';
    await settle();
    expect(root.querySelector(lastStoryChange(iframe)!.selector!)).toBe(root.querySelector('h1'));
  });
});
