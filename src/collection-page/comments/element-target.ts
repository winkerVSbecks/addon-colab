/**
 * Element targets for comments: which DOM node of a story a comment is about, described so that a
 * coding agent knows exactly what the user meant (`ElementTarget` in `src/collection-file.ts`).
 *
 * The selector is relative to the story root (the element the story renders into) and must match
 * exactly one element there. It is chosen in this order, taking the first that is unique:
 * 1. a test id (`data-testid`, `data-test-id`, `data-test`, `data-cy`, `data-qa`);
 * 2. a stable `id` (not a generated one such as React's `:r1:`);
 * 3. role and accessible name when the name comes from an attribute (`aria-label`, `alt`,
 *    `placeholder`, `title`, `name`, `for`, a short `href`), with the tag or role;
 * 4. the tag with one or two stable class names (never CSS-in-JS or CSS-module hashes, never state
 *    classes such as `active`);
 * 5. the tag alone;
 * 6. any of the above for the nearest ancestor that has one, plus a short path down to the element;
 * 7. a structural path (`tag:nth-of-type(n)` steps), as short as it can be while unique, anchored
 *    at the root with `:scope >` only when it has to be.
 *
 * Role, accessible name, text and, when other elements look the same, how many did and the text
 * that told this one apart are stored next to the selector. `resolveTarget` attaches a pin only
 * with positive evidence that it is the pinned element and not one of its look-alikes (the rule is
 * stated there); otherwise the pin falls back to its frame and is shown as detached. A wrong
 * element is worse than a detached pin.
 *
 * Works on any DOM (the preview page, or happy-dom in tests). No React.
 */
import { type ElementTarget, type TargetIdentityFacts, type ThreadMatch, isBareTarget } from '../../collection-file';

/** Story facts for a target. */
export interface TargetStory {
  storyId: string;
  title: string;
  importPath: string;
}

const TEST_ID_ATTRIBUTES = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'] as const;

/** Attributes that name an element, in order of preference (they also make good selectors). */
const NAMING_ATTRIBUTES = ['aria-label', 'name', 'alt', 'placeholder', 'title', 'for'] as const;

const MAX_TEXT = 2000;
const MAX_NAME = 200;
const MAX_ATTRIBUTE_VALUE = 120;

// ---------------------------------------------------------------------------------------------
// Escaping

/** `CSS.escape`, with a fallback for environments without it. */
function cssEscape(value: string): string {
  const css = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS;
  if (css?.escape) return css.escape(value);
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charAt(index);
    const code = value.charCodeAt(index);
    if (code === 0) result += '�';
    else if ((code >= 0x1 && code <= 0x1f) || code === 0x7f) result += `\\${code.toString(16)} `;
    else if (index === 0 && /[0-9]/.test(char)) result += `\\${code.toString(16)} `;
    else if (index === 1 && /[0-9]/.test(char) && value[0] === '-') result += `\\${code.toString(16)} `;
    else if (index === 0 && char === '-' && value.length === 1) result += `\\${char}`;
    else if (/[\w-]/.test(char) || code >= 0x80) result += char;
    else result += `\\${char}`;
  }
  return result;
}

/** A quoted CSS string (single quotes when the value has double quotes but no single ones). */
function quote(value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/\n/g, '\\a ');
  if (escaped.includes('"') && !escaped.includes("'")) return `'${escaped}'`;
  return `"${escaped.replace(/"/g, '\\"')}"`;
}

function attributeSelector(name: string, value: string): string {
  return `[${name}=${quote(value)}]`;
}

// ---------------------------------------------------------------------------------------------
// What counts as stable

/** A word-ish token of 5+ characters that mixes letters and digits: looks like a hash. */
function hasHashToken(value: string): boolean {
  return value.split(/[-_]+/).some((token) => token.length >= 5 && /\d/.test(token) && /[a-z]/i.test(token));
}

const GENERATED_CLASS_PREFIX = /^(css|sc|jsx|emotion|styled|svelte|astro|chakra-ui|mui-[a-z]+)-/i;
const STATE_CLASS =
  /^(is-|has-)|^(active|focus|focused|focus-visible|hover|hovered|selected|open|opened|closed|disabled|checked|visible|hidden|expanded|collapsed|current|pressed|loading)$/i;

/** Whether a class name is generated (CSS-in-JS, CSS modules) or a passing state, so a bad selector. */
export function isGeneratedClass(name: string): boolean {
  if (!/^-?[_a-zA-Z][\w-]*$/.test(name)) return true; // Tailwind `md:px-4`, `w-[3px]`: valid but fragile.
  if (GENERATED_CLASS_PREFIX.test(name)) return true;
  if (/__[a-z0-9]{4,}$/i.test(name) && hasHashToken(name.split('__').pop() ?? '')) return true; // Button_root__a1b2c
  if (/^_[a-z0-9]{5,}/i.test(name)) return true; // _a1b2c_ (Vite CSS modules)
  if (hasHashToken(name)) return true;
  return STATE_CLASS.test(name);
}

const GENERATED_ID = /^(:r|«r|radix-|react-aria|headlessui-|mui-|downshift-|rc-|tippy-|popper-|ember\d|ext-gen)/i;

/** Whether an id is generated (React `useId`, UI libraries) rather than written by hand. */
export function isGeneratedId(id: string): boolean {
  if (!id.trim()) return true;
  if (GENERATED_ID.test(id)) return true;
  if (/^[\d-]+$/.test(id)) return true;
  if (/\d{3,}/.test(id)) return true;
  return hasHashToken(id);
}

// ---------------------------------------------------------------------------------------------
// Role and accessible name (a practical subset of the ARIA rules)

function inputRole(input: Element): string | undefined {
  const type = (input.getAttribute('type') ?? 'text').toLowerCase();
  switch (type) {
    case 'button':
    case 'submit':
    case 'reset':
    case 'image':
      return 'button';
    case 'checkbox':
      return 'checkbox';
    case 'radio':
      return 'radio';
    case 'range':
      return 'slider';
    case 'number':
      return 'spinbutton';
    case 'search':
      return 'searchbox';
    case 'hidden':
      return undefined;
    default:
      return input.hasAttribute('list') ? 'combobox' : 'textbox';
  }
}

/** The element's explicit role, or the implicit role of its tag. */
export function roleOf(element: Element): string | undefined {
  const explicit = element.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit) return explicit;
  const tag = element.tagName.toLowerCase();
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
    case 'area':
      return element.hasAttribute('href') ? 'link' : undefined;
    case 'input':
      return inputRole(element);
    case 'textarea':
      return 'textbox';
    case 'select':
      return element.hasAttribute('multiple') || Number(element.getAttribute('size')) > 1 ? 'listbox' : 'combobox';
    case 'option':
      return 'option';
    case 'img':
      return element.getAttribute('alt') === '' ? 'presentation' : 'img';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'heading';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'header':
      return element.closest('article, aside, main, nav, section') ? undefined : 'banner';
    case 'footer':
      return element.closest('article, aside, main, nav, section') ? undefined : 'contentinfo';
    case 'aside':
      return 'complementary';
    case 'form':
      return 'form';
    case 'ul':
    case 'ol':
      return 'list';
    case 'li':
      return 'listitem';
    case 'table':
      return 'table';
    case 'tr':
      return 'row';
    case 'td':
      return 'cell';
    case 'th':
      return 'columnheader';
    case 'dialog':
      return 'dialog';
    case 'progress':
      return 'progressbar';
    case 'hr':
      return 'separator';
    case 'article':
      return 'article';
    case 'section':
      return element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby') ? 'region' : undefined;
    case 'p':
      return 'paragraph';
    default:
      return undefined;
  }
}

/** Roles whose accessible name comes from their content. */
const NAME_FROM_CONTENT = new Set([
  'button',
  'link',
  'heading',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'checkbox',
  'radio',
  'switch',
  'treeitem',
  'cell',
  'columnheader',
  'rowheader',
  'tooltip',
]);

/** Text content with whitespace collapsed. */
function collapsedText(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Display values whose text runs on with its neighbours. Any other box, inline-block buttons and
 * badges included, reads as a separate word.
 */
const INLINE_DISPLAY = /^(inline|contents|ruby)$/;

/**
 * An element's text as people read it, for labels only: like `collapsedText`, but with a space
 * between the texts of separate boxes ("Log in Sign up", not "Log inSign up"). Targets keep
 * `collapsedText`, which is what stored pins are matched by.
 */
export function readableText(element: Element | null | undefined): string {
  if (!element) return '';
  const view = element.ownerDocument.defaultView;
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const child = node as Element;
    if (child.tagName === 'BR') {
      parts.push(' ');
      return;
    }
    const display = view?.getComputedStyle(child).display || 'inline';
    if (display === 'none') return;
    const breaks = !INLINE_DISPLAY.test(display);
    if (breaks) parts.push(' ');
    child.childNodes.forEach(walk);
    if (breaks) parts.push(' ');
  };
  element.childNodes.forEach(walk);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Role, accessible name and text of an element for a label such as `button "Log in"`. A name that
 * is just the element's text is read with `readableText`, so separate boxes keep a space between them.
 */
export function labelFacts(element: Element): { role?: string; name?: string; text: string } {
  const text = readableText(element);
  const name = accessibleName(element);
  return { role: roleOf(element), name: name !== undefined && name === collapsedText(element) ? text : name, text };
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function labelFor(element: Element): string | undefined {
  const doc = element.ownerDocument;
  const id = element.getAttribute('id');
  if (id) {
    const label = doc.querySelector(`label[for=${quote(id)}]`);
    if (label) return collapsedText(label) || undefined;
  }
  const wrapping = element.closest('label');
  if (wrapping) return collapsedText(wrapping) || undefined;
  return undefined;
}

/** The accessible name, when one can be worked out (aria-labelledby, aria-label, labels, alt, title, content). */
export function accessibleName(element: Element): string | undefined {
  const name = (() => {
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => collapsedText(element.ownerDocument.getElementById(id)))
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }
    const ariaLabel = element.getAttribute('aria-label')?.trim();
    if (ariaLabel) return ariaLabel;
    const tag = element.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const type = (element.getAttribute('type') ?? '').toLowerCase();
      if (tag === 'input' && ['button', 'submit', 'reset'].includes(type)) {
        return (
          element.getAttribute('value')?.trim() || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '')
        );
      }
      if (tag === 'input' && type === 'image') return element.getAttribute('alt')?.trim();
      return labelFor(element) ?? element.getAttribute('placeholder')?.trim() ?? element.getAttribute('title')?.trim();
    }
    if (tag === 'img' || tag === 'area')
      return element.getAttribute('alt')?.trim() || element.getAttribute('title')?.trim();
    const role = roleOf(element);
    if (role && NAME_FROM_CONTENT.has(role)) {
      const text = collapsedText(element);
      if (text) return text;
      // An icon-only button: the name of an image or svg inside it.
      const image = element.querySelector('img[alt], svg[aria-label], [role="img"][aria-label]');
      const fromImage = image?.getAttribute('alt') ?? image?.getAttribute('aria-label');
      if (fromImage?.trim()) return fromImage.trim();
    }
    if (tag === 'svg') return collapsedText(element.querySelector(':scope > title')) || undefined;
    return element.getAttribute('title')?.trim();
  })();
  return name ? clip(name, MAX_NAME) : undefined;
}

// ---------------------------------------------------------------------------------------------
// Selectors

function matchesExactly(root: Element, selector: string, element: Element): boolean {
  try {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === element;
  } catch {
    return false;
  }
}

/** The one element `selector` matches inside `root`, or null when it matches none, several, or is invalid. */
export function queryUnique(root: Element, selector: string): Element | null {
  try {
    const matches = root.querySelectorAll(selector);
    return matches.length === 1 ? (matches[0] ?? null) : null;
  } catch {
    return null;
  }
}

/** How many elements a selector matches under `root`; 0 for an invalid selector. */
function selectorMatchCount(root: Element, selector: string): number {
  try {
    return root.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

/** What a resolved target tells the agent tools (see `ThreadMatch`). */
export function targetMatch(resolved: ResolvedTarget): ThreadMatch {
  if (resolved.kind === 'found') return { state: 'matched' };
  return resolved.matches ? { state: 'ambiguous', matches: resolved.matches } : { state: 'missing' };
}

function tagOf(element: Element): string {
  const tag = element.tagName.toLowerCase();
  // SVG and custom elements are fine as type selectors; escape anything odd.
  return /^[a-z][a-z0-9-]*$/.test(tag) ? tag : cssEscape(tag);
}

function stableClasses(element: Element): string[] {
  const value = element.getAttribute('class');
  if (!value) return [];
  return value
    .split(/\s+/)
    .filter(Boolean)
    .filter((name) => !isGeneratedClass(name));
}

/**
 * Selectors for the element on its own, best first. Not checked for uniqueness. The last one is
 * always the bare tag.
 */
function ownSelectors(element: Element): string[] {
  const tag = tagOf(element);
  const candidates: string[] = [];
  for (const name of TEST_ID_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value) candidates.push(attributeSelector(name, value));
  }
  const id = element.getAttribute('id');
  if (id && !isGeneratedId(id)) candidates.push(`#${cssEscape(id)}`);

  const role = element.getAttribute('role')?.trim();
  for (const name of NAMING_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (!value || value.length > MAX_ATTRIBUTE_VALUE) continue;
    if (name === 'for' && isGeneratedId(value)) continue;
    if (name === 'aria-label' && role)
      candidates.push(`${attributeSelector('role', role)}${attributeSelector(name, value)}`);
    candidates.push(`${tag}${attributeSelector(name, value)}`);
  }
  const href = element.getAttribute('href');
  if (href && href.length <= MAX_ATTRIBUTE_VALUE && !href.startsWith('javascript:')) {
    candidates.push(`${tag}${attributeSelector('href', href)}`);
  }
  if (role) candidates.push(`${tag}${attributeSelector('role', role)}`);
  const type = element.getAttribute('type');
  if (tag === 'input' && type) candidates.push(`${tag}${attributeSelector('type', type)}`);

  const classes = stableClasses(element);
  // Most specific first: later classes tend to be modifiers (`button--primary`).
  const ordered = [...classes].reverse();
  for (const name of ordered) candidates.push(`${tag}.${cssEscape(name)}`);
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      candidates.push(`${tag}.${cssEscape(ordered[i] ?? '')}.${cssEscape(ordered[j] ?? '')}`);
    }
  }
  candidates.push(tag);
  return [...new Set(candidates)];
}

/** One structural step: the tag, with `:nth-of-type` when siblings share it. */
function structuralStep(element: Element): string {
  const tag = tagOf(element);
  const parent = element.parentElement;
  if (!parent) return tag;
  const same = [...parent.children].filter((child) => child.tagName === element.tagName);
  if (same.length === 1) return tag;
  return `${tag}:nth-of-type(${same.indexOf(element) + 1})`;
}

/** The best own selector that is unique within `root`, or undefined. */
function uniqueOwnSelector(element: Element, root: Element): string | undefined {
  return ownSelectors(element).find((selector) => matchesExactly(root, selector, element));
}

/**
 * A CSS selector, relative to `root`, that matches exactly `element` (see the module comment for
 * the order of preference). `element` must be inside `root` and not `root` itself.
 */
export function selectorFor(element: Element, root: Element): string {
  if (element === root || !root.contains(element)) throw new Error('The element is not inside the story root');

  const own = uniqueOwnSelector(element, root);
  if (own) return own;

  // An ancestor with a unique selector, then the element's own selectors or a path below it.
  const ownCandidates = ownSelectors(element);
  const pathFromAncestor: string[] = [];
  let child: Element = element;
  for (let ancestor = element.parentElement; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
    pathFromAncestor.unshift(structuralStep(child));
    child = ancestor;
    // A bare tag is no better an anchor than the structural path below.
    const anchor = uniqueOwnSelector(ancestor, root);
    if (!anchor || anchor === tagOf(ancestor)) continue;
    for (const candidate of ownCandidates) {
      const selector = `${anchor} ${candidate}`;
      if (matchesExactly(root, selector, element)) return selector;
    }
    const selector = `${anchor} > ${pathFromAncestor.join(' > ')}`;
    if (matchesExactly(root, selector, element)) return selector;
    break;
  }

  // A structural path, as short as possible.
  const steps: string[] = [];
  for (let node: Element | null = element; node && node !== root; node = node.parentElement) {
    steps.unshift(structuralStep(node));
    const selector = steps.join(' > ');
    if (matchesExactly(root, selector, element)) return selector;
  }
  return `:scope > ${steps.join(' > ')}`;
}

// ---------------------------------------------------------------------------------------------
// Picking the element the user means

const INTERACTIVE =
  'button, a[href], input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="option"]';

/**
 * The element a press on `hit` is about: the element itself, except that a press on the inside of
 * an icon (an svg's paths) means the svg, and a press on a non-interactive part of a button or link
 * (its label `<span>`, its icon) means the button or link. With `exact`, the hit element itself.
 * Returns null when the press is on the story root itself (or outside it).
 */
export function pickTarget(hit: Element, root: Element, { exact = false } = {}): Element | null {
  if (hit === root || !root.contains(hit)) return null;
  if (exact) return hit;
  let element: Element = hit;
  // Inside an svg: the outermost svg (still inside the root).
  const svg = element.closest('svg');
  if (svg && root.contains(svg) && svg !== root) {
    let outer: Element = svg;
    for (let up = svg.parentElement?.closest('svg'); up && root.contains(up); up = up.parentElement?.closest('svg')) {
      outer = up;
    }
    element = outer;
  }
  const interactive = element.closest(INTERACTIVE);
  if (interactive && interactive !== root && root.contains(interactive) && !element.matches(INTERACTIVE)) {
    return interactive;
  }
  return element;
}

// ---------------------------------------------------------------------------------------------
// Snippets

/** A short HTML snippet of the element: its outer HTML, cut down to fit the contract's 2000 chars. */
export function htmlSnippet(element: Element, max = MAX_TEXT): string {
  const html = element.outerHTML;
  if (html.length <= max) return html;
  const tag = element.tagName.toLowerCase();
  const open = html.slice(0, html.indexOf('>') + 1);
  const close = `</${tag}>`;
  if (open.length + close.length + 1 >= max) return `${open.slice(0, max - 2)}…>`.slice(0, max);
  const room = max - open.length - close.length - 1;
  return `${open}${element.innerHTML.slice(0, room)}…${close}`;
}

// ---------------------------------------------------------------------------------------------
// Identity: is this the same element?

/** What a target stores about an element's identity (the rest of `ElementTarget` is about its story). */
type TargetIdentity = Pick<ElementTarget, 'selector' | 'html' | 'text' | 'role' | 'name' | 'context' | 'lookAlikes'>;

const MAX_CONTEXT = 300;

/** The tag of an HTML snippet's root element (`<button class…>` → `button`). */
function snippetTag(html: string): string | undefined {
  return /^<([a-zA-Z][\w:-]*)/.exec(html)?.[1]?.toLowerCase();
}

/** The opening tag of an HTML snippet. */
function openingTag(html: string): string {
  const end = html.indexOf('>');
  return end === -1 ? html : html.slice(0, end + 1);
}

/**
 * Whether `element` has the stored identity: the same role, and the same accessible name; without
 * a name, the same tag and text; without text either, the same opening tag. Context and look-alikes are
 * not part of this (see `resolveTarget`).
 */
function hasIdentity(element: Element, target: Omit<TargetIdentity, 'selector'>): boolean {
  if (target.role && roleOf(element) !== target.role) return false;
  if (target.name) return accessibleName(element) === target.name;
  const tag = snippetTag(target.html);
  if (tag && element.tagName.toLowerCase() !== tag) return false;
  if (target.text) return clip(collapsedText(element), MAX_TEXT) === target.text;
  return openingTag(element.outerHTML) === openingTag(target.html);
}

/** Text content with a space between text nodes (`<span>Row C</span><button>Delete</button>` → `Row C Delete`). */
function spacedText(element: Element): string {
  const parts: string[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.nodeValue ?? '');
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** The context text of each ancestor of `element` below `root`, nearest first (memoised per call). */
function ancestorTexts(element: Element, root: Element, memo: Map<Element, string>): string[] {
  const texts: string[] = [];
  for (let ancestor = element.parentElement; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
    let text = memo.get(ancestor);
    if (text === undefined) {
      text = clip(spacedText(ancestor), MAX_CONTEXT);
      memo.set(ancestor, text);
    }
    if (text) texts.push(text);
  }
  return texts;
}

/** Whether `element` sits inside an ancestor (below `root`) whose text is `context`. */
function inContext(element: Element, root: Element, context: string, memo: Map<Element, string>): boolean {
  return ancestorTexts(element, root, memo).includes(context);
}

/**
 * Text that tells `element` apart from `lookAlikes` (the other elements with its identity, such as
 * the "Delete" button of each row, or a "Save" in a header and another in a footer): the text of
 * its nearest ancestor that no look-alike is inside, so that `inContext` is true for the element
 * and false for every look-alike. Undefined when no ancestor does that (two "Save" buttons side by
 * side in one toolbar).
 */
function distinguishingContext(element: Element, root: Element, lookAlikes: Element[]): string | undefined {
  const memo = new Map<Element, string>();
  const others = lookAlikes.filter((other) => other !== element);
  const own = clip(spacedText(element), MAX_CONTEXT);
  for (const text of ancestorTexts(element, root, memo)) {
    if (text === own) continue;
    if (others.every((other) => !inContext(other, root, text, memo))) return text;
  }
  return undefined;
}

/**
 * Whether `context` is a group's number rather than what it is: "Passenger 2" among "Passenger 1",
 * "Passenger 3"… Each look-alike is inside an ancestor whose text is `context` but for one run of
 * digits, and those numbers count up from 0 or 1. Such a context names a position, which the
 * groups below a removed one take over when they renumber, so it only tells look-alikes apart
 * while none is added or removed. Real labels that hold digits ("Order 1234") do not count up.
 */
function isNumberedContext(context: string, lookAlikes: Element[], root: Element, memo: Map<Element, string>): boolean {
  if (!/\d/.test(context) || lookAlikes.length < 2) return false;
  const shape = (text: string) => text.replace(/\d+/g, '#');
  const want = shape(context);
  const runs = lookAlikes.map((element) =>
    ancestorTexts(element, root, memo)
      .find((text) => shape(text) === want)
      ?.match(/\d+/g),
  );
  if (runs.some((run) => !run)) return false;
  const columns = runs[0]!.map((_, column) => runs.map((run) => run![column]!));
  const differing = columns.filter((column) => new Set(column).size > 1);
  if (differing.length !== 1) return false;
  const numbers = differing[0]!.map(Number).sort((a, b) => a - b);
  return (numbers[0] === 0 || numbers[0] === 1) && numbers.every((n, i) => n === numbers[0]! + i);
}

function elementsWithIdentity(root: Element, target: Omit<TargetIdentity, 'selector'>): Element[] {
  return [...root.querySelectorAll('*')].filter((element) => hasIdentity(element, target));
}

const TEST_ID_SELECTOR = new RegExp(
  `^\\[(?:${TEST_ID_ATTRIBUTES.join('|')})=(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*')\\]$`,
);
const ID_SELECTOR = /^#(?:[\w\u0080-￿-]|\\[0-9a-f]{1,6} ?|\\.)+$/i;

/** Whether a selector is a test id or a hand-written id on its own: it names one element on purpose. */
function isIdentitySelector(selector: string): boolean {
  return TEST_ID_SELECTOR.test(selector) || ID_SELECTOR.test(selector);
}

/**
 * Whether a selector picks its element by where it is rather than by what it is: a structural path
 * (`:nth-of-type`, `:scope >`) or bare tags. Such a selector only tells look-alikes apart while
 * none of them is added or removed. A selector with a class, attribute or id names a property of
 * the element itself.
 */
function isPositionalSelector(selector: string): boolean {
  if (/:nth-of-type\(|:scope\b/.test(selector)) return true;
  return !/[.#[]/.test(selector);
}

// ---------------------------------------------------------------------------------------------
// Describing and finding again

/**
 * Everything a comment stores about an element (`ElementTarget`). When other elements in the story
 * look the same (same role and name, or tag and text, like each row's "Delete"), `lookAlikes`
 * records how many there were, and `context` holds the text of the nearest ancestor that only this
 * one is inside (see `distinguishingContext`), when there is one.
 */
export function describeElement(element: Element, root: Element, story: TargetStory): ElementTarget {
  const target: ElementTarget = {
    storyId: story.storyId,
    title: story.title,
    importPath: story.importPath,
    selector: selectorFor(element, root),
    html: htmlSnippet(element),
    text: clip(collapsedText(element), MAX_TEXT),
  };
  const role = roleOf(element);
  if (role) target.role = role;
  const name = accessibleName(element);
  if (name) target.name = name;
  const lookAlikes = elementsWithIdentity(root, target);
  if (lookAlikes.length > 1) {
    target.lookAlikes = lookAlikes.length;
    const context = distinguishingContext(element, root, lookAlikes);
    if (context) target.context = context;
  }
  return target;
}

/**
 * What the page fills in on a bare target (see `isBareTarget`) once its selector has found its
 * element: the same facts a pin made on the page stores, so from then on it is matched as strictly.
 */
export function identityFacts(element: Element, root: Element): TargetIdentityFacts {
  const { html, text, role, name, context, lookAlikes } = describeElement(element, root, {
    storyId: '-',
    title: '-',
    importPath: '-',
  });
  return dropUndefinedFacts({ html, text, role, name, context, lookAlikes });
}

function dropUndefinedFacts(facts: TargetIdentityFacts): TargetIdentityFacts {
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as TargetIdentityFacts;
}

/**
 * What a target resolved to. A detached bare target whose selector matches several elements says
 * how many (`matches`), so the pin and the agent can tell "ambiguous" from "nothing there".
 */
type ResolvedTarget =
  | { kind: 'found'; element: Element; by: 'selector' | 'id' | 'search' }
  | { kind: 'detached'; matches?: number };

/**
 * THE RULE. A pin attaches to an element only with positive evidence that it is the pinned element
 * and not one of the look-alikes that existed when it was pinned; in doubt it detaches.
 *
 * Evidence, derived from that rule:
 * - **Identity** (`hasIdentity`: same role and name, else tag and text) is always required. It is
 *   enough on its own only when the element had no look-alikes when pinned (no `lookAlikes`).
 * - **Context**: when look-alikes existed and an ancestor's text told the element apart, the
 *   element must still be inside an ancestor with that text, however many look-alikes are left
 *   (filtering a list down to Row D does not make Row D's "Delete" Row C's). A context that is a
 *   group's number (`isNumberedContext`: "Passenger 2" among "Passenger 1", "Passenger 3") is a
 *   position, so it only counts while the number of look-alikes is what it was.
 * - **Selector**: when look-alikes existed and nothing but the selector told them apart, only the
 *   selector's element can be the one, never one found by searching. A positional selector
 *   (`button:nth-of-type(1)`) only counts while the number of look-alikes is what it was: once one
 *   is removed or added, the position may now hold a different one. A class, attribute or id
 *   selector names the element itself and counts as long as it matches it.
 * - **Author id**: a test-id or hand-written `#id` selector names the element on purpose, so its
 *   element is accepted even when renamed (by design, also if the id is reused), unless it has the
 *   identity and is outside the stored context: then the id is index-based (`delete-${i}`) and
 *   now names another row's look-alike, and the element is searched for instead.
 *
 * A bare target (a selector and nothing else, as an agent may write it) is found by its selector
 * alone when it matches exactly one element (and that element has the target's role, if any).
 *
 * Order: (1) the selector's element if it has the evidence; (2) a test-id / `#id` selector's
 * element; (3) the one element in the story that has the evidence, when the evidence is a name,
 * text or context (not a position); otherwise detached. Targets saved before `lookAlikes` existed
 * are treated as having had no look-alikes unless they carry a `context`.
 */
export function resolveTarget(root: Element, target: TargetIdentity): ResolvedTarget {
  // A selector and nothing to confirm it with (an agent's start_thread): the one element it matches
  // is the evidence, never one of several. A role, when given, must still match.
  if (isBareTarget(target)) {
    const count = selectorMatchCount(root, target.selector);
    if (count > 1) return { kind: 'detached', matches: count };
    const element = queryUnique(root, target.selector);
    if (!element || (target.role && roleOf(element) !== target.role)) return { kind: 'detached' };
    return { kind: 'found', element, by: 'selector' };
  }
  const memo = new Map<Element, string>();
  const bySelector = queryUnique(root, target.selector);
  const lookAlikes = elementsWithIdentity(root, target);
  const { context } = target;
  const hadLookAlikes = context !== undefined || (target.lookAlikes ?? 1) > 1;
  // A group number ("Passenger 2") is a position: once a group is added or removed, the others renumber.
  const contextMoved =
    context !== undefined &&
    target.lookAlikes !== undefined &&
    lookAlikes.length !== target.lookAlikes &&
    isNumberedContext(context, lookAlikes, root, memo);

  const hasEvidence = (element: Element, viaSelector: boolean): boolean => {
    if (!lookAlikes.includes(element)) return false;
    if (context !== undefined) return !contextMoved && inContext(element, root, context, memo);
    if (!hadLookAlikes) return true;
    // Look-alikes and no context: only the selector's own element, and a position only while the set is unchanged.
    if (!viaSelector) return false;
    return !isPositionalSelector(target.selector) || lookAlikes.length === target.lookAlikes;
  };

  if (bySelector && hasEvidence(bySelector, true)) return { kind: 'found', element: bySelector, by: 'selector' };
  // An author id names the element on purpose, so it is followed even after a rename, unless its
  // element is a look-alike that the stored context rules out: an index-based id
  // (`data-testid={`delete-${i}`}`) now on another row. Then the search below decides.
  const idContradicted =
    bySelector !== null &&
    context !== undefined &&
    lookAlikes.includes(bySelector) &&
    !inContext(bySelector, root, context, memo);
  if (bySelector && isIdentitySelector(target.selector) && !idContradicted) {
    return { kind: 'found', element: bySelector, by: 'id' };
  }

  // With neither a name, text nor context, a look-alike elsewhere is no evidence: only the selector counts.
  if (!target.name && !target.text && context === undefined) return { kind: 'detached' };
  const candidates = lookAlikes.filter((element) => hasEvidence(element, false));
  const [only] = candidates;
  if (only && candidates.length === 1) return { kind: 'found', element: only, by: 'search' };
  return { kind: 'detached' };
}
