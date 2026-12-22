// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';

import { elementTargetSchema } from '../../collection-file';
import {
  accessibleName,
  describeElement,
  htmlSnippet,
  identityFacts,
  isGeneratedClass,
  isGeneratedId,
  labelFacts,
  pickTarget,
  queryUnique,
  readableText,
  resolveTarget,
  roleOf,
  selectorFor,
  targetMatch,
} from './element-target';

/** A story root (like a story's `#storybook-root`) holding `html`, with a twin next to it. */
function story(html: string): HTMLElement {
  document.body.innerHTML = `<div data-colab-story-root="a">${html}</div><div data-colab-story-root="b">${html}</div>`;
  return document.querySelector('[data-colab-story-root="a"]') as HTMLElement;
}

function q(root: Element, selector: string): Element {
  const element = root.querySelector(selector);
  if (!element) throw new Error(`no ${selector}`);
  return element;
}

/** The selector for `element`, checked to match exactly that element inside `root`. */
function select(root: Element, element: Element): string {
  const selector = selectorFor(element, root);
  expect(queryUnique(root, selector)).toBe(element);
  return selector;
}

// The Header story's markup as rendered (src/stories/Header.tsx, logged out).
const HEADER = `
<header>
  <div class="storybook-header">
    <div>
      <svg width="32" height="32" viewBox="0 0 32 32"><g fill="none"><path d="M10 0h12"></path><path d="M5 10"></path></g></svg>
      <h1>Acme</h1>
    </div>
    <div>
      <button type="button" class="storybook-button storybook-button--small storybook-button--secondary">Log in</button>
      <button type="button" class="storybook-button storybook-button--small storybook-button--primary">Sign up</button>
    </div>
  </div>
</header>`;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('selectorFor: order of preference', () => {
  it('prefers a test id over an id, attributes and classes', () => {
    const root = story(`<button data-testid="save" id="save-button" aria-label="Save" class="btn">Save</button>`);
    expect(select(root, q(root, 'button'))).toBe('[data-testid="save"]');
  });

  it('accepts the other common test id attributes', () => {
    for (const attribute of ['data-test-id', 'data-test', 'data-cy', 'data-qa']) {
      const root = story(`<div><span ${attribute}="total">1</span><span>2</span></div>`);
      expect(select(root, q(root, `[${attribute}]`))).toBe(`[${attribute}="total"]`);
    }
  });

  it('uses a hand-written id, but never a generated one', () => {
    let root = story(`<div><input id="email"><input id="name"></div>`);
    expect(select(root, q(root, '#email'))).toBe('#email');
    root = story(`<div><input id=":r1:" name="email"><input id=":r2:" name="name"></div>`);
    expect(select(root, q(root, '[name="email"]'))).toBe('input[name="email"]');
    root = story(`<div><div id="radix-12"><b>x</b></div><div id="radix-13"><b>y</b></div></div>`);
    expect(select(root, q(root, '#radix-13'))).not.toContain('radix');
  });

  it('uses role and accessible name when the name is an attribute', () => {
    const root = story(
      `<div role="toolbar"><div role="button" aria-label="Bold">B</div><div role="button" aria-label="Italic">I</div></div>`,
    );
    expect(select(root, q(root, '[aria-label="Italic"]'))).toBe('[role="button"][aria-label="Italic"]');
    const images = story(`<img alt="Logo" src="a.png"><img alt="Avatar" src="b.png">`);
    expect(select(images, q(images, '[alt="Avatar"]'))).toBe('img[alt="Avatar"]');
    const fields = story(`<input placeholder="Search"><input placeholder="Filter">`);
    expect(select(fields, q(fields, '[placeholder="Filter"]'))).toBe('input[placeholder="Filter"]');
    const links = story(`<a href="/docs">Docs</a><a href="/blog">Blog</a>`);
    expect(select(links, q(links, '[href="/blog"]'))).toBe('a[href="/blog"]');
  });

  it("picks the Header story's Log in button by its stable class, not its position", () => {
    const root = story(HEADER);
    const logIn = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Log in') as Element;
    const signUp = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Sign up') as Element;
    expect(select(root, logIn)).toBe('button.storybook-button--secondary');
    expect(select(root, signUp)).toBe('button.storybook-button--primary');
    expect(select(root, q(root, 'h1'))).toBe('h1');
  });

  it('never uses CSS-in-JS or CSS-module hashes when a stable alternative exists', () => {
    const root = story(`
      <div class="css-1x2y3zq card"><span class="css-9a8b7c">A</span></div>
      <div class="css-4k5l6mq card card--wide"><span class="Title_title__a1b2c">B</span></div>`);
    const wide = q(root, '.card--wide');
    expect(select(root, wide)).toBe('div.card--wide');
    const title = q(root, '.card--wide span');
    const selector = select(root, title);
    expect(selector).not.toMatch(/css-|__a1b2c/);
    expect(selector).toBe('div.card--wide span');
  });

  it('never uses state classes, which change as the user interacts', () => {
    const root = story(`<ul><li class="item active">A</li><li class="item">B</li></ul>`);
    expect(select(root, q(root, '.active'))).toBe('li:nth-of-type(1)');
  });

  it('goes through the nearest ancestor with a unique selector, then a short path', () => {
    const root = story(`
      <nav data-testid="main-nav"><a>Home</a><a>About</a></nav>
      <nav data-testid="footer-nav"><a>Home</a><a>About</a></nav>`);
    const about = root.querySelectorAll('[data-testid="footer-nav"] a')[1] as Element;
    expect(select(root, about)).toBe('[data-testid="footer-nav"] > a:nth-of-type(2)');
  });

  it('falls back to a structural path, anchored at the story root only when it has to be', () => {
    const root = story(`<ul><li>one</li><li>two</li><li>three</li></ul>`);
    expect(select(root, root.querySelectorAll('li')[2] as Element)).toBe('li:nth-of-type(3)');
    const nested = story(`<div><p>top</p></div><section><div><p>deep</p></div></section>`);
    expect(select(nested, q(nested, ':scope > div > p'))).toBe(':scope > div > p');
  });

  it('is unique within its own story root even when another story has the same markup', () => {
    const root = story(HEADER);
    const twin = document.querySelector('[data-colab-story-root="b"]') as Element;
    const selector = select(root, q(root, 'h1'));
    expect(document.querySelectorAll(selector).length).toBe(2);
    expect(queryUnique(twin, selector)).toBe(q(twin, 'h1'));
  });

  it('escapes ids, attribute values and class names', () => {
    const root = story(
      `<div><span id="price.total">1</span><span aria-label='Say "hi"' role="note">2</span><i class="icon:big">3</i><i>4</i></div>`,
    );
    expect(select(root, root.querySelector('span') as Element)).toBe('#price\\.total');
    expect(select(root, q(root, '[role="note"]'))).toBe(`[role="note"][aria-label='Say "hi"']`);
    // `icon:big` is a valid but fragile class (Tailwind-style): left out.
    expect(select(root, root.querySelectorAll('i')[0] as Element)).toBe('i:nth-of-type(1)');
  });

  it('matches exactly the element for every element of a larger story', () => {
    const items = Array.from(
      { length: 6 },
      (_, i) =>
        `<li class="row ${i % 2 ? 'odd' : 'even'}"><span>Item</span><button class="css-abc123">Edit</button></li>`,
    ).join('');
    const root = story(`
      ${HEADER}
      <main><section aria-label="List"><ul>${items}</ul></section>
      <form><label for="q">Query</label><input id="q"><label>Agree <input type="checkbox"></label><button type="submit">Go</button></form>
      <table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table></main>`);
    const all = [...root.querySelectorAll('*')];
    expect(all.length).toBeGreaterThan(40);
    for (const element of all) select(root, element);
  });

  it('refuses the story root itself or elements outside it', () => {
    const root = story(`<p>x</p>`);
    expect(() => selectorFor(root, root)).toThrow();
    const twin = document.querySelector('[data-colab-story-root="b"] p') as Element;
    expect(() => selectorFor(twin, root)).toThrow();
  });
});

describe('generated names', () => {
  it.each([
    'css-1x2y3z',
    'sc-bdVaJa',
    'jsx-123456',
    'emotion-0',
    'Button_root__a1b2c',
    '_a1b2c_3',
    'svelte-xyz123',
    'btn-a8f3k2',
    'md:px-4',
    'w-[3px]',
    'active',
    'is-open',
  ])('class %s is generated or a state', (name) => expect(isGeneratedClass(name)).toBe(true));
  it.each(['storybook-button', 'storybook-button--primary', 'card', 'px-4', 'h-10', 'col-12', 'Header', 'nav__item'])(
    'class %s is stable',
    (name) => expect(isGeneratedClass(name)).toBe(false),
  );
  it.each([
    ':r1:',
    '«r2»',
    'radix-:r3:',
    'react-aria123-4',
    'headlessui-menu-button-1',
    'mui-42',
    '12345',
    'field-9f8e7d6',
    'item-2024',
  ])('id %s is generated', (id) => expect(isGeneratedId(id)).toBe(true));
  it.each(['email', 'main-nav', 'price.total', 'step-2'])('id %s is stable', (id) =>
    expect(isGeneratedId(id)).toBe(false),
  );
});

describe('role and accessible name', () => {
  it('reads implicit roles', () => {
    const root = story(
      `<button>a</button><a href="/x">b</a><a>c</a><input><input type="checkbox"><h2>d</h2><nav></nav><img alt="e"><img alt="">`,
    );
    const roles = [...root.children].map((element) => roleOf(element) ?? null);
    expect(roles).toEqual([
      'button',
      'link',
      null,
      'textbox',
      'checkbox',
      'heading',
      'navigation',
      'img',
      'presentation',
    ]);
    expect(roleOf(q(story(`<div role="tab button">x</div>`), 'div'))).toBe('tab');
  });

  it('names from content, labels, aria and images', () => {
    const root = story(`
      <button> Log
        in </button>
      <label for="mail">E-mail</label><input id="mail">
      <label>Remember me <input type="checkbox" class="remember"></label>
      <span id="t">Total</span><output aria-labelledby="t">3</output>
      <button class="icon"><svg aria-label="Close"></svg></button>
      <input placeholder="Search" class="search">
      <div>Plain</div>`);
    expect(accessibleName(q(root, 'button'))).toBe('Log in');
    expect(accessibleName(q(root, '#mail'))).toBe('E-mail');
    expect(accessibleName(q(root, '.remember'))).toBe('Remember me');
    expect(accessibleName(q(root, 'output'))).toBe('Total');
    expect(accessibleName(q(root, '.icon'))).toBe('Close');
    expect(accessibleName(q(root, '.search'))).toBe('Search');
    expect(accessibleName(q(root, 'div'))).toBeUndefined();
  });
});

describe('pickTarget', () => {
  it('means the button when the press is on its label or icon', () => {
    const root = story(`<button><svg><path d="M0"></path></svg><span>Save</span></button><a href="/"><b>Home</b></a>`);
    expect(pickTarget(q(root, 'path'), root)).toBe(q(root, 'button'));
    expect(pickTarget(q(root, 'span'), root)).toBe(q(root, 'button'));
    expect(pickTarget(q(root, 'b'), root)).toBe(q(root, 'a'));
    expect(pickTarget(q(root, 'path'), root, { exact: true })).toBe(q(root, 'path'));
  });

  it('means the whole icon for a press inside a free-standing svg', () => {
    const root = story(HEADER);
    expect(pickTarget(q(root, 'path'), root)).toBe(q(root, 'svg'));
  });

  it('is nothing for the story root itself', () => {
    const root = story(`<p>x</p>`);
    expect(pickTarget(root, root)).toBeNull();
  });
});

describe('describeElement', () => {
  it('fills a valid ElementTarget for the Log in button', () => {
    const root = story(HEADER);
    const target = describeElement(q(root, '.storybook-button--secondary'), root, {
      storyId: 'example-header--logged-out',
      title: 'Example/Header',
      importPath: './src/stories/Header.stories.ts',
    });
    expect(target).toEqual({
      storyId: 'example-header--logged-out',
      title: 'Example/Header',
      importPath: './src/stories/Header.stories.ts',
      selector: 'button.storybook-button--secondary',
      html: '<button type="button" class="storybook-button storybook-button--small storybook-button--secondary">Log in</button>',
      text: 'Log in',
      role: 'button',
      name: 'Log in',
    });
    expect(elementTargetSchema.safeParse(target).success).toBe(true);
  });

  it('keeps html and text within the 2000-character limit', () => {
    const long = 'x'.repeat(5000);
    const root = story(`<section class="big"><p>${long}</p></section>`);
    const target = describeElement(q(root, 'section'), root, { storyId: 's', title: 't', importPath: './a.ts' });
    expect(target.html.length).toBeLessThanOrEqual(2000);
    expect(target.html.startsWith('<section class="big">')).toBe(true);
    expect(target.html.endsWith('</section>')).toBe(true);
    expect(target.text.length).toBeLessThanOrEqual(2000);
    expect(elementTargetSchema.safeParse(target).success).toBe(true);
    expect(htmlSnippet(q(root, 'p'), 50).length).toBeLessThanOrEqual(50);
  });
});

const STORY = { storyId: 's', title: 't', importPath: './a.ts' };

/** Pins `element` the way comment mode does, so tests resolve what a real comment stores. */
function pin(root: Element, element: Element) {
  return describeElement(element, root, STORY);
}

/** The Page story's header buttons, logged out or in (src/stories/Header.tsx). */
function headerButtons(user: boolean) {
  return user
    ? `<div><span class="welcome">Welcome, <b>Jane Doe</b>!</span><button type="button" class="storybook-button storybook-button--small storybook-button--secondary">Log out</button></div>`
    : `<div><button type="button" class="storybook-button storybook-button--small storybook-button--secondary">Log in</button><button type="button" class="storybook-button storybook-button--small storybook-button--primary">Sign up</button></div>`;
}

const rows = (names: string[]) =>
  `<ul class="rows">${names.map((name) => `<li><span>${name}</span><button>Delete</button></li>`).join('')}</ul>`;

describe('resolveTarget', () => {
  it('finds the element by selector', () => {
    const root = story(HEADER);
    const login = q(root, '.storybook-button--secondary');
    expect(resolveTarget(root, pin(root, login))).toEqual({ kind: 'found', element: login, by: 'selector' });
  });

  it('finds it by role and name after a re-render changed its classes', () => {
    const root = story(HEADER);
    const target = pin(root, q(root, '.storybook-button--secondary'));
    q(root, '.storybook-button--secondary').className = 'storybook-button storybook-button--large';
    const result = resolveTarget(root, target);
    expect(result.kind === 'found' && result.by).toBe('search');
    expect(result.kind === 'found' && result.element.textContent).toBe('Log in');
  });

  it('detaches "Log in" after logging in, instead of moving onto "Log out", and comes back after logging out', () => {
    const root = story(headerButtons(false));
    const target = pin(root, q(root, '.storybook-button--secondary'));
    expect(target.selector).toBe('button.storybook-button--secondary');
    root.innerHTML = headerButtons(true);
    expect(queryUnique(root, target.selector)?.textContent).toBe('Log out');
    expect(resolveTarget(root, target)).toEqual({ kind: 'detached' });
    root.innerHTML = headerButtons(false);
    expect(resolveTarget(root, target)).toMatchObject({ kind: 'found', by: 'selector' });
  });

  it('detaches a class-selected button whose text was edited (a rename is not proof it is the same button)', () => {
    const root = story(`<button class="cta">Log in</button>`);
    const target = pin(root, q(root, 'button'));
    q(root, 'button').textContent = 'Sign in';
    expect(resolveTarget(root, target)).toEqual({ kind: 'detached' });
  });

  it('follows a rename when the selector is a test id or a hand-written id', () => {
    const root = story(`<button data-testid="login" class="cta">Log in</button><a id="help" href="/h">Help</a>`);
    const byTestId = pin(root, q(root, 'button'));
    const byId = pin(root, q(root, 'a'));
    expect(byTestId.selector).toBe('[data-testid="login"]');
    expect(byId.selector).toBe('#help');
    q(root, 'button').textContent = 'Sign in';
    q(root, 'a').textContent = 'Support';
    expect(resolveTarget(root, byTestId)).toEqual({ kind: 'found', element: q(root, 'button'), by: 'id' });
    expect(resolveTarget(root, byId)).toEqual({ kind: 'found', element: q(root, 'a'), by: 'id' });
  });

  it('follows a row by its text when a row is prepended (structural selector, no role or name)', () => {
    const root = story(rows(['Row A', 'Row B', 'Row C']));
    const target = pin(root, q(root, 'li:nth-of-type(3) > span'));
    expect(target.selector).toContain('nth-of-type(3)');
    q(root, 'ul').insertAdjacentHTML('afterbegin', '<li><span>Row 0</span><button>Delete</button></li>');
    const result = resolveTarget(root, target);
    expect(result.kind === 'found' && result.element.textContent).toBe('Row C');
  });

  it("stores the row's text for a button every row has, and follows that row when one is prepended", () => {
    const root = story(rows(['Row A', 'Row B', 'Row C']));
    const target = pin(root, q(root, 'li:nth-of-type(3) > button'));
    expect(target.name).toBe('Delete');
    expect(target.context).toBe('Row C Delete');
    expect(elementTargetSchema.safeParse(target).success).toBe(true);
    q(root, 'ul').insertAdjacentHTML('afterbegin', '<li><span>Row 0</span><button>Delete</button></li>');
    const result = resolveTarget(root, target);
    expect(result.kind).toBe('found');
    expect(result.kind === 'found' && result.element.parentElement?.textContent).toBe('Row CDelete');
  });

  it('follows a keyed reorder and detaches when the row is removed', () => {
    const root = story(rows(['Row A', 'Row B', 'Row C']));
    const span = pin(root, q(root, 'li:nth-of-type(1) > span'));
    const button = pin(root, q(root, 'li:nth-of-type(1) > button'));
    const ul = q(root, 'ul');
    ul.append(ul.firstElementChild as Element); // B, C, A
    for (const target of [span, button]) {
      const result = resolveTarget(root, target);
      expect(result.kind === 'found' && result.element.closest('li')?.querySelector('span')?.textContent).toBe('Row A');
    }
    ul.lastElementChild?.remove();
    expect(resolveTarget(root, span)).toEqual({ kind: 'detached' });
    expect(resolveTarget(root, button)).toEqual({ kind: 'detached' });
  });

  it('does not store context for an element that is unique', () => {
    const root = story(HEADER);
    expect(pin(root, q(root, '.storybook-button--secondary')).context).toBeUndefined();
  });

  it('is detached when the element is gone or look-alikes leave no way to tell which', () => {
    const root = story(`<button>Go</button><button>Go</button>`);
    const base = { html: '<button>Go</button>', text: 'Go', role: 'button', name: 'Go' };
    expect(resolveTarget(root, { ...base, selector: '#missing' })).toEqual({ kind: 'detached' });
    expect(resolveTarget(root, { ...base, selector: 'button' })).toEqual({ kind: 'detached' });
    expect(resolveTarget(root, { selector: '#missing', html: '<i></i>', text: '' })).toEqual({ kind: 'detached' });
    expect(resolveTarget(root, { selector: '[[invalid', html: '<i></i>', text: '' })).toEqual({ kind: 'detached' });
  });

  it('checks the opening tag of an element with no name and no text', () => {
    const root = story(`<div class="a"><i class="dot"></i></div><div class="b"><i class="dot"></i></div>`);
    const target = pin(root, q(root, '.b > i'));
    expect(resolveTarget(root, target).kind).toBe('found');
    q(root, '.b > i').className = 'square';
    expect(resolveTarget(root, target)).toEqual({ kind: 'detached' });
  });
});

// ---------------------------------------------------------------------------------------------
// The rule, case by case. A pin attaches only with positive evidence that it is the pinned element
// and not one of the look-alikes that existed when it was pinned; in doubt it detaches. Each row:
// the story, the element pinned, what changes, and the element the pin must be on afterwards
// (null = detached). Never another element.

/** The `<li>` of a row by its label (`rows()` markup). */
function row(root: Element, label: string): Element | null {
  return [...root.querySelectorAll('li')].find((li) => li.querySelector('span')?.textContent === label) ?? null;
}
const rowLabel = (root: Element, label: string) => row(root, label)?.querySelector('span') ?? null;
const rowDelete = (root: Element, label: string) => row(root, label)?.querySelector('button') ?? null;
const keepRows = (root: Element, labels: string[]) => {
  for (const li of [...root.querySelectorAll('li')]) {
    if (!labels.includes(li.querySelector('span')?.textContent ?? '')) li.remove();
  }
};
/** React without keys: the same `<li>` nodes stay, their contents are rewritten. */
const unkeyedReverse = (root: Element) => {
  const spans = [...root.querySelectorAll('li > span')];
  const labels = spans.map((span) => span.textContent).reverse();
  spans.forEach((span, index) => (span.textContent = labels[index] ?? ''));
};
const keyedReverse = (root: Element) => {
  const ul = q(root, 'ul');
  for (const li of [...ul.children].reverse()) ul.append(li);
};
const byText = (root: Element, selector: string, text: string) =>
  [...root.querySelectorAll(selector)].find((element) => element.textContent === text) ?? null;

const ROWS = rows(['Row A', 'Row B', 'Row C', 'Row D']);
/** Rows whose Delete has an index-based test id or id (`data-testid={`delete-${i}`}`). */
const indexedRows = (names: string[], attribute: 'data-testid' | 'id') =>
  `<ul class="rows">${names
    .map((name, index) => `<li><span>${name}</span><button ${attribute}="delete-${index}">Delete</button></li>`)
    .join('')}</ul>`;
/** Re-renders indexed rows without `label`, so every row below it takes the next index down. */
const removeIndexedRow = (attribute: 'data-testid' | 'id', label: string) => (root: Element) => {
  const labels = [...root.querySelectorAll('li > span')].map((span) => span.textContent ?? '');
  root.innerHTML = indexedRows(
    labels.filter((name) => name !== label),
    attribute,
  );
};
const LABELS = ['Row A', 'Row B', 'Row C', 'Row D'];
const INDEXED_CASES: Case[] = (['data-testid', 'id'] as const).flatMap((attribute) => [
  {
    name: `Row C Delete (index-based ${attribute}), Row A removed → Row C, not Row D`,
    html: indexedRows(LABELS, attribute),
    pick: (r) => rowDelete(r, 'Row C'),
    change: removeIndexedRow(attribute, 'Row A'),
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: `Row C Delete (index-based ${attribute}), Row C removed → detached, not Row D`,
    html: indexedRows(LABELS, attribute),
    pick: (r) => rowDelete(r, 'Row C'),
    change: removeIndexedRow(attribute, 'Row C'),
    expected: () => null,
  },
  {
    name: `Row C Delete (index-based ${attribute}), Row D removed → Row C`,
    html: indexedRows(LABELS, attribute),
    pick: (r) => rowDelete(r, 'Row C'),
    change: removeIndexedRow(attribute, 'Row D'),
    expected: (r) => rowDelete(r, 'Row C'),
  },
]);
/** Numbered groups ("Passenger 1", "Passenger 2"…), re-rendered so they always count up from 1. */
const passengers = (count: number) =>
  `<form>${Array.from(
    { length: count },
    (_, index) =>
      `<fieldset><legend>Passenger ${index + 1}</legend><label>Name <input></label><button>Remove</button></fieldset>`,
  ).join('')}</form>`;
const passengerRemove = (root: Element, number: number) =>
  [...root.querySelectorAll('fieldset')]
    .find((group) => group.querySelector('legend')?.textContent === `Passenger ${number}`)
    ?.querySelector('button') ?? null;
/** Orders labelled by a number that is theirs, not a position. */
const orders = (numbers: number[]) =>
  `<ul>${numbers.map((n) => `<li><span>Order ${n}</span><button>Cancel</button></li>`).join('')}</ul>`;
const NUMBERED_CASES: Case[] = [
  {
    name: 'Passenger 2 Remove, Passenger 1 removed and the groups renumber → detached, not Passenger 3',
    html: passengers(3),
    pick: (r) => passengerRemove(r, 2),
    change: (r) => (r.innerHTML = passengers(2)),
    expected: () => null,
  },
  {
    name: 'Passenger 2 Remove, Passenger 3 added → detached (the numbers may have moved)',
    html: passengers(2),
    pick: (r) => passengerRemove(r, 2),
    change: (r) => (r.innerHTML = passengers(3)),
    expected: () => null,
  },
  {
    name: 'Passenger 2 Remove, same groups re-rendered → Passenger 2',
    html: passengers(3),
    pick: (r) => passengerRemove(r, 2),
    change: (r) => (r.innerHTML = passengers(3)),
    expected: (r) => passengerRemove(r, 2),
  },
  {
    name: 'Order 5678 Cancel, Order 1234 removed → still Order 5678 (its number is a label)',
    html: orders([1234, 5678, 9012]),
    pick: (r) => byText(r, 'li', 'Order 5678Cancel')?.querySelector('button') ?? null,
    change: (r) => (r.innerHTML = orders([5678, 9012])),
    expected: (r) => byText(r, 'li', 'Order 5678Cancel')?.querySelector('button') ?? null,
  },
];
const CARDS = ['Alpha', 'Beta']
  .map(
    (name) => `<div class="card"><h3>${name}</h3><button class="icon"><svg aria-label="Close"></svg>×</button></div>`,
  )
  .join('');
const CARDS_ICON_ONLY = ['Alpha', 'Beta']
  .map((name) => `<div class="card"><h3>${name}</h3><button aria-label="Close" class="icon">×</button></div>`)
  .join('');
const HEADER_FOOTER = `<header><span>Profile</span><button class="save-top">Save</button></header><main><p>Body</p></main><footer><span>©</span><button>Save</button></footer>`;
const TWO_CLASSED = `<div class="bar"><button class="a">Save</button><button class="b">Save</button></div>`;
const TWO_SIBLINGS = `<div class="bar"><button>Save</button><button>Save</button></div>`;

interface Case {
  name: string;
  html: string;
  pick: (root: Element) => Element | null;
  change: (root: Element) => void;
  /** The element the pin must be on after `change`, or null for detached. */
  expected: (root: Element, pinned: Element) => Element | null;
}

const CASES: Case[] = [
  // Repeated rows: stored row context must be honoured whatever the count.
  {
    name: 'Row C Delete, list filtered down to Row D → detached',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => keepRows(r, ['Row D']),
    expected: () => null,
  },
  {
    name: 'Row A Delete, list filtered down to Row D → detached',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row A'),
    change: (r) => keepRows(r, ['Row D']),
    expected: () => null,
  },
  {
    name: 'Row C Delete, list filtered to Row C and Row D → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => keepRows(r, ['Row C', 'Row D']),
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C Delete, list filtered down to Row C → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => keepRows(r, ['Row C']),
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C Delete, row prepended → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => q(r, 'ul').insertAdjacentHTML('afterbegin', '<li><span>Row 0</span><button>Delete</button></li>'),
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C text, row prepended → Row C',
    html: ROWS,
    pick: (r) => rowLabel(r, 'Row C'),
    change: (r) => q(r, 'ul').insertAdjacentHTML('afterbegin', '<li><span>Row 0</span><button>Delete</button></li>'),
    expected: (r) => rowLabel(r, 'Row C'),
  },
  {
    name: 'Row C Delete, keyed reverse → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: keyedReverse,
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C text, keyed reverse → Row C',
    html: ROWS,
    pick: (r) => rowLabel(r, 'Row C'),
    change: keyedReverse,
    expected: (r) => rowLabel(r, 'Row C'),
  },
  {
    name: 'Row C Delete, unkeyed reverse → the Delete now in Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: unkeyedReverse,
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C text, unkeyed reverse → the span now saying Row C',
    html: ROWS,
    pick: (r) => rowLabel(r, 'Row C'),
    change: unkeyedReverse,
    expected: (r) => rowLabel(r, 'Row C'),
  },
  {
    name: 'Row C Delete, Row B removed → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => row(r, 'Row B')?.remove(),
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: 'Row C Delete, Row C removed → detached',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => row(r, 'Row C')?.remove(),
    expected: () => null,
  },
  {
    name: 'Row C text, Row C removed → detached',
    html: ROWS,
    pick: (r) => rowLabel(r, 'Row C'),
    change: (r) => row(r, 'Row C')?.remove(),
    expected: () => null,
  },
  {
    name: 'Row C Delete, Row C removed then the list reset → Row C',
    html: ROWS,
    pick: (r) => rowDelete(r, 'Row C'),
    change: (r) => {
      row(r, 'Row C')?.remove();
      r.innerHTML = ROWS;
    },
    expected: (r) => rowDelete(r, 'Row C'),
  },
  {
    name: "Row C text changed to equal Row B's → detached",
    html: ROWS,
    pick: (r) => rowLabel(r, 'Row C'),
    change: (r) => {
      const span = rowLabel(r, 'Row C');
      if (span) span.textContent = 'Row B';
    },
    expected: () => null,
  },
  // Cards: an icon button named by its icon.
  {
    name: "Alpha's × (svg icon), card Alpha removed → detached",
    html: CARDS,
    pick: (r) => q(r, '.card:nth-of-type(1) button'),
    change: (r) => q(r, '.card').remove(),
    expected: () => null,
  },
  {
    name: "Alpha's Close (aria-label), card Alpha removed → detached",
    html: CARDS_ICON_ONLY,
    pick: (r) => q(r, '.card:nth-of-type(1) button'),
    change: (r) => q(r, '.card').remove(),
    expected: () => null,
  },
  {
    name: "Beta's Close, card Alpha removed → Beta's",
    html: CARDS,
    pick: (r) => q(r, '.card:nth-of-type(2) button'),
    change: (r) => q(r, '.card').remove(),
    expected: (_r, pinned) => pinned,
  },
  // Look-alikes that are not sibling rows.
  {
    name: 'header Save, unchanged → header Save',
    html: HEADER_FOOTER,
    pick: (r) => q(r, 'header button'),
    change: () => undefined,
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'header Save, header Save removed → detached (not the footer one)',
    html: HEADER_FOOTER,
    pick: (r) => q(r, 'header button'),
    change: (r) => q(r, 'header button').remove(),
    expected: () => null,
  },
  {
    name: 'header Save, footer Save removed → header Save',
    html: HEADER_FOOTER,
    pick: (r) => q(r, 'header button'),
    change: (r) => q(r, 'footer button').remove(),
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'footer Save, header Save removed → footer Save',
    html: HEADER_FOOTER,
    pick: (r) => q(r, 'footer button'),
    change: (r) => q(r, 'header button').remove(),
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'button.a Save, button.a removed → detached (not button.b)',
    html: TWO_CLASSED,
    pick: (r) => q(r, 'button.a'),
    change: (r) => q(r, 'button.a').remove(),
    expected: () => null,
  },
  {
    name: 'button.a Save, button.b removed → button.a',
    html: TWO_CLASSED,
    pick: (r) => q(r, 'button.a'),
    change: (r) => q(r, 'button.b').remove(),
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'first of two sibling Saves, unchanged → the first',
    html: TWO_SIBLINGS,
    pick: (r) => q(r, 'button:nth-of-type(1)'),
    change: () => undefined,
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'first of two sibling Saves, first removed → detached (not the second)',
    html: TWO_SIBLINGS,
    pick: (r) => q(r, 'button:nth-of-type(1)'),
    change: (r) => q(r, 'button:nth-of-type(1)').remove(),
    expected: () => null,
  },
  {
    name: 'second of two sibling Saves, a Save prepended → detached (its position now holds another)',
    html: TWO_SIBLINGS,
    pick: (r) => q(r, 'button:nth-of-type(2)'),
    change: (r) => q(r, '.bar').insertAdjacentHTML('afterbegin', '<button>Save</button>'),
    expected: () => null,
  },
  // Unlabeled duplicates: no name, no text.
  {
    name: 'first of two unlabeled inputs, first removed → detached',
    html: `<form><input type="text"><input type="text"></form>`,
    pick: (r) => q(r, 'input:nth-of-type(1)'),
    change: (r) => q(r, 'input:nth-of-type(1)').remove(),
    expected: () => null,
  },
  {
    name: 'first of two unlabeled images, first removed → detached',
    html: `<div><img src="a.png"><img src="a.png"></div>`,
    pick: (r) => q(r, 'img:nth-of-type(1)'),
    change: (r) => q(r, 'img:nth-of-type(1)').remove(),
    expected: () => null,
  },
  {
    name: 'first of two empty boxes, first removed → detached',
    html: `<div><div class="box"></div><div class="box"></div></div>`,
    pick: (r) => q(r, '.box'),
    change: (r) => q(r, '.box').remove(),
    expected: () => null,
  },
  // Unique elements: identity is the evidence.
  {
    name: 'Log in, logged in → detached (never Log out)',
    html: headerButtons(false),
    pick: (r) => byText(r, 'button', 'Log in'),
    change: (r) => (r.innerHTML = headerButtons(true)),
    expected: () => null,
  },
  {
    name: 'Log in, logged in then out → Log in',
    html: headerButtons(false),
    pick: (r) => byText(r, 'button', 'Log in'),
    change: (r) => {
      r.innerHTML = headerButtons(true);
      r.innerHTML = headerButtons(false);
    },
    expected: (r) => byText(r, 'button', 'Log in'),
  },
  {
    name: 'Submit swapped for a disabled secondary Submit → the new Submit',
    html: `<form><input name="q"><button class="primary" type="submit">Submit</button></form>`,
    pick: (r) => q(r, 'button'),
    change: (r) => (q(r, 'form').innerHTML = '<input name="q"><button class="secondary" disabled>Submit</button>'),
    expected: (r) => q(r, 'button'),
  },
  {
    name: 'unique button moved to a different parent → follows',
    html: `<div class="left"><button class="go">Go</button></div><div class="right"></div>`,
    pick: (r) => q(r, 'button'),
    change: (r) => q(r, '.right').append(q(r, 'button')),
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'colour, padding and an added class → still attached',
    html: `<div><button class="cta">Buy</button><p>Price</p></div>`,
    pick: (r) => q(r, 'button'),
    change: (r) => {
      const button = q(r, 'button');
      button.setAttribute('style', 'color: red; padding: 20px');
      button.classList.add('cta--large');
    },
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'layout wrapper added around a unique element → still attached',
    html: `<div><button class="cta">Buy</button><p>Price</p></div>`,
    pick: (r) => q(r, 'button'),
    change: (r) => {
      const wrapper = document.createElement('section');
      const button = q(r, 'button');
      button.replaceWith(wrapper);
      wrapper.append(button);
    },
    expected: (_r, pinned) => pinned,
  },
  {
    name: 'unique Save, a second Save added elsewhere → still the first',
    html: `<header><button class="save">Save</button></header><footer></footer>`,
    pick: (r) => q(r, 'button'),
    change: (r) => q(r, 'footer').insertAdjacentHTML('beforeend', '<button>Save</button>'),
    expected: (_r, pinned) => pinned,
  },
  // Index-based test ids and ids: the stored row context overrules an id that moved to another row.
  ...INDEXED_CASES,
  // Numbered groups that renumber (#6): a group number is a position, valid only while the count holds.
  ...NUMBERED_CASES,
];

describe('resolveTarget: the rule, case by case', () => {
  it.each(CASES)('$name', ({ html, pick, change, expected }) => {
    const root = story(html);
    const pinned = pick(root);
    if (!pinned) throw new Error('nothing to pin');
    const target = pin(root, pinned);
    expect(elementTargetSchema.safeParse(target).success).toBe(true);
    expect(resolveTarget(root, target)).toMatchObject({ kind: 'found', element: pinned });
    change(root);
    const want = expected(root, pinned);
    const got = resolveTarget(root, target);
    if (want === null) expect(got).toEqual({ kind: 'detached' });
    else {
      expect(got.kind).toBe('found');
      expect(got.kind === 'found' && got.element).toBe(want);
    }
  });
});

describe('describeElement: look-alikes', () => {
  it('stores the header text for a Save that a footer also has', () => {
    const root = story(HEADER_FOOTER);
    expect(pin(root, q(root, 'header button'))).toMatchObject({ lookAlikes: 2, context: 'Profile Save' });
    expect(pin(root, q(root, 'footer button'))).toMatchObject({ lookAlikes: 2, context: '© Save' });
  });

  it("stores the card's text for its icon button", () => {
    const root = story(CARDS);
    expect(pin(root, q(root, 'button'))).toMatchObject({ name: '×', lookAlikes: 2, context: 'Alpha ×' });
  });

  it('records look-alikes without context when nothing tells them apart', () => {
    const root = story(TWO_SIBLINGS);
    const target = pin(root, q(root, 'button'));
    expect(target.lookAlikes).toBe(2);
    expect(target).not.toHaveProperty('context');
  });

  it('records nothing extra for a unique element', () => {
    const root = story(HEADER);
    const target = pin(root, q(root, '.storybook-button--secondary'));
    expect(target).not.toHaveProperty('lookAlikes');
    expect(target).not.toHaveProperty('context');
  });
});

describe('resolveTarget: targets saved by earlier versions', () => {
  it('honours a context saved without lookAlikes (files written before lookAlikes existed)', () => {
    const root = story(ROWS);
    const target = { ...pin(root, rowDelete(root, 'Row C') as Element) };
    delete target.lookAlikes;
    expect(target.context).toBe('Row C Delete');
    keepRows(root, ['Row D']);
    expect(resolveTarget(root, target)).toEqual({ kind: 'detached' });
  });

  it('still resolves a target with neither context nor lookAlikes by its selector', () => {
    const root = story(ROWS);
    const target = {
      selector: 'li:nth-of-type(3) > button',
      html: '<button>Delete</button>',
      text: 'Delete',
      role: 'button',
      name: 'Delete',
    };
    expect(elementTargetSchema.safeParse({ ...target, storyId: 's', title: 't', importPath: './a.ts' }).success).toBe(
      true,
    );
    expect(resolveTarget(root, target)).toEqual({ kind: 'found', element: rowDelete(root, 'Row C'), by: 'selector' });
  });

  it('rejects an invalid lookAlikes value', () => {
    const base = { storyId: 's', title: 't', importPath: './a.ts', selector: 'b', html: '<b></b>', text: '' };
    expect(elementTargetSchema.safeParse({ ...base, lookAlikes: 1 }).success).toBe(false);
    expect(elementTargetSchema.safeParse({ ...base, lookAlikes: 2.5 }).success).toBe(false);
    expect(elementTargetSchema.safeParse({ ...base, lookAlikes: 3 }).success).toBe(true);
  });
});

describe('resolveTarget: a target with a selector only (an agent’s start_thread)', () => {
  const bare = (selector: string, extra: { role?: string } = {}) => ({ selector, html: '', text: '', ...extra });

  it('attaches to the one element its selector matches', () => {
    const root = story(HEADER);
    const signUp = q(root, '.storybook-button--primary');
    expect(resolveTarget(root, bare('button.storybook-button--primary'))).toEqual({
      kind: 'found',
      element: signUp,
      by: 'selector',
    });
    expect(resolveTarget(root, bare('h1'))).toMatchObject({ kind: 'found', element: q(root, 'h1') });
  });

  it('never attaches to one of several matches, nor to none, nor with an invalid selector', () => {
    const root = story(ROWS);
    expect(resolveTarget(root, bare('button'))).toEqual({ kind: 'detached', matches: 4 });
    expect(resolveTarget(root, bare('li button'))).toEqual({ kind: 'detached', matches: 4 });
    expect(resolveTarget(root, bare('table'))).toEqual({ kind: 'detached' });
    expect(resolveTarget(root, bare('button[[['))).toEqual({ kind: 'detached' });
  });

  it('tells "several elements match" (ambiguous, with the count) from "none does" (missing)', () => {
    const root = story(ROWS);
    expect(targetMatch(resolveTarget(root, bare('button')))).toEqual({ state: 'ambiguous', matches: 4 });
    expect(targetMatch(resolveTarget(root, bare('li:nth-of-type(2) > button')))).toEqual({ state: 'matched' });
    expect(targetMatch(resolveTarget(root, bare('table')))).toEqual({ state: 'missing' });
    expect(targetMatch(resolveTarget(root, bare('button[[[')))).toEqual({ state: 'missing' });
    expect(targetMatch(resolveTarget(root, bare('li:nth-of-type(2) > button', { role: 'link' })))).toEqual({
      state: 'missing',
    });
  });

  it('checks a role it was given', () => {
    const root = story(HEADER);
    expect(resolveTarget(root, bare('h1', { role: 'heading' }))).toMatchObject({ kind: 'found' });
    expect(resolveTarget(root, bare('h1', { role: 'button' }))).toEqual({ kind: 'detached' });
  });

  it('once filled in, is matched as strictly as a pin made on the page', () => {
    const root = story(ROWS);
    const rowC = rowDelete(root, 'Row C') as Element;
    const selector = 'li:nth-of-type(3) > button';
    expect(resolveTarget(root, bare(selector))).toMatchObject({ kind: 'found', element: rowC });

    const facts = identityFacts(rowC, root);
    expect(facts).toEqual({
      html: rowC.outerHTML,
      text: 'Delete',
      role: 'button',
      name: 'Delete',
      lookAlikes: 4,
      context: 'Row C Delete',
    });
    const filled = { selector, ...facts };
    expect(resolveTarget(root, filled)).toMatchObject({ kind: 'found', element: rowC });
    // Row B removed: the selector now matches Row D's button. Bare, it would follow; filled, it stays on Row C.
    keepRows(root, ['Row A', 'Row C', 'Row D']);
    expect(resolveTarget(root, bare(selector)).kind === 'found').toBe(true);
    expect(resolveTarget(root, filled)).toMatchObject({ kind: 'found', element: rowDelete(root, 'Row C') });
    keepRows(root, ['Row A', 'Row D']);
    expect(resolveTarget(root, filled)).toEqual({ kind: 'detached' });
  });

  it('fills in only what a unique element has', () => {
    const root = story(HEADER);
    const facts = identityFacts(q(root, 'h1'), root);
    expect(facts).toEqual({ html: '<h1>Acme</h1>', text: 'Acme', role: 'heading', name: 'Acme' });
  });
});

describe('readableText and labelFacts (labels only)', () => {
  it('puts a space between separate boxes, not inside a run of inline text', () => {
    const root = story('<div id="bar"><div>Acme</div><div><button>Log in</button><button>Sign up</button></div></div>');
    expect(readableText(q(root, '#bar'))).toBe('Acme Log in Sign up');
    const inline = story('<p id="p">Hello, <b>wor</b><i>ld</i><br>again</p>');
    expect(readableText(q(inline, '#p'))).toBe('Hello, world again');
  });

  it('leaves out hidden boxes', () => {
    const root = story('<div id="d"><span>Shown</span><div style="display: none">Hidden</div></div>');
    expect(readableText(q(root, '#d'))).toBe('Shown');
  });

  it("reads a name taken from the element's text the same way; keeps any other name", () => {
    const root = story(
      '<a id="a" href="#"><div>Plans</div><div>Pricing</div></a><button id="b" aria-label="Close">x</button>',
    );
    expect(labelFacts(q(root, '#a'))).toMatchObject({ role: 'link', name: 'Plans Pricing', text: 'Plans Pricing' });
    expect(labelFacts(q(root, '#b'))).toMatchObject({ role: 'button', name: 'Close', text: 'x' });
  });
});
