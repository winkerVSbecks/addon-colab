/**
 * Which element of a story a hot update changed, worked out inside the story's own document (a Live frame).
 *
 * Storybook renders a story again from nothing on every JavaScript update, also one that has nothing to do with
 * it, so the elements that were replaced say nothing. What does:
 * - a story's first render before and after the update. First renders are compared because what comes after them
 *   (a play function, a timer, what the user did) is not the edit;
 * - the rules that differ in a stylesheet Vite replaced, and what they match in the story.
 *
 * Several changes give the nearest element around all of them. Nothing found is `null`, never a guess. It can
 * still be wrong for a story whose first render differs every time (a clock, random data).
 *
 * The result is kept on the iframe, for the collection page to read: the update and the message that the agent
 * is at the story (`../../agent-presence.ts`) arrive in either order.
 */
import { isGeneratedId, selectorFor } from '../comments/element-target';

export interface StoryChange {
  /** The element, by a selector under the story root; null when the change is on no element in particular. */
  selector: string | null;
  /** `Date.now()` when it was seen. */
  at: number;
}

const KEY = '__colabStoryChange';
type MarkedFrame = Element & { [KEY]?: StoryChange };

/** The last change seen in the document the iframe holds now. */
export const lastStoryChange = (iframe: Element): StoryChange | undefined => (iframe as MarkedFrame)[KEY];

/** Attributes that hold ids, which libraries number anew on each render. */
const ID_ATTRIBUTES = ['id', 'for', 'name', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns'];

/** A copy to compare later, in a document that loads nothing and runs nothing. */
export function snapshotStory(root: Element): Element {
  const copy = root.ownerDocument.implementation.createHTMLDocument('').importNode(root, true);
  for (const element of copy.querySelectorAll(ID_ATTRIBUTES.map((name) => `[${name}]`).join())) {
    for (const name of ID_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value !== null && value.split(/\s+/).some(isGeneratedId)) element.removeAttribute(name);
    }
  }
  return copy;
}

/** An element without what is inside its child elements: tag, attributes and its own text. */
function sameItself(a: Element, b: Element): boolean {
  if (a.tagName !== b.tagName || a.attributes.length !== b.attributes.length) return false;
  if ([...a.attributes].some(({ name, value }) => b.getAttribute(name) !== value)) return false;
  const text = (element: Element) =>
    [...element.childNodes]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.nodeValue)
      .join('\0');
  return text(a) === text(b);
}

/** Adds the elements of `live` that differ. `after` is a snapshot of `live`, so their children line up. */
function collectChanges(before: Element, after: Element, live: Element, found: Set<Element>): void {
  if (before.isEqualNode(after)) return;
  if (!sameItself(before, after)) {
    found.add(live);
    return;
  }
  const [old, now] = [[...before.children], [...after.children]];
  let start = 0;
  while (start < old.length && start < now.length && old[start]!.isEqualNode(now[start]!)) start += 1;
  let end = 0;
  while (
    end < old.length - start &&
    end < now.length - start &&
    old[old.length - 1 - end]!.isEqualNode(now[now.length - 1 - end]!)
  )
    end += 1;
  const added = now.length - end - start;
  if (added === 0) {
    // Something was removed: only the element it was in is left to point at.
    found.add(live);
  } else if (old.length === now.length) {
    for (let i = start; i < now.length - end; i += 1) collectChanges(old[i]!, now[i]!, live.children[i]!, found);
  } else {
    for (let i = start; i < now.length - end; i += 1) found.add(live.children[i]!);
  }
}

/** The nearest element that holds all of `elements`, or null when only the story as a whole does. */
function around(elements: ReadonlySet<Element>, root: Element): Element | null {
  const [first, ...rest] = elements;
  let element: Element | null = first ?? null;
  while (element && element !== root && !rest.every((other) => element!.contains(other)))
    element = element.parentElement;
  return element === root ? null : element;
}

/** Where a story differs from `before`, a snapshot. Undefined when it does not. */
export function changedElement(before: Element, after: Element, root: Element): Element | null | undefined {
  const found = new Set<Element>();
  collectChanges(before, after, root, found);
  return found.size ? around(found, root) : undefined;
}

/** A stylesheet's rules by selector (and the conditions around them). */
function rulesOf(css: string, win: Window & typeof globalThis): Map<string, { selector: string; text: string }> {
  const rules = new Map<string, { selector: string; text: string }>();
  const read = (list: CSSRuleList, conditions: string) => {
    for (const rule of list) {
      const selector = (rule as CSSStyleRule).selectorText;
      if (selector !== undefined) {
        const key = `${conditions}|${selector}`;
        rules.set(key, { selector, text: (rules.get(key)?.text ?? '') + rule.cssText });
      } else if ((rule as CSSGroupingRule).cssRules) {
        // `@media (…)`, `@layer …`: what comes before the block.
        read((rule as CSSGroupingRule).cssRules, `${conditions}|${rule.cssText.split('{')[0]}`);
      }
    }
  };
  const sheet = new win.CSSStyleSheet();
  sheet.replaceSync(css);
  read(sheet.cssRules, '');
  return rules;
}

/** States and generated boxes: a rule for `.link:hover` or `.link::before` is about `.link`. */
const STATES = /::[\w-]+(\([^)]*\))?|:(hover|focus-visible|focus-within|focus|active|visited|before|after)(?![\w-])/g;

/** What the rules that differ between two versions of a stylesheet match in the story. Undefined when none differ. */
export function restyledElement(
  before: string,
  after: string,
  root: Element,
  win: Window & typeof globalThis,
): Element | null | undefined {
  const [old, now] = [rulesOf(before, win), rulesOf(after, win)];
  const changed = [...new Set([...old.keys(), ...now.keys()])].filter(
    (key) => old.get(key)?.text !== now.get(key)?.text,
  );
  if (!changed.length) return undefined;
  const found = new Set<Element>();
  for (const key of changed) {
    try {
      const { selector } = (now.get(key) ?? old.get(key))!;
      for (const element of root.querySelectorAll(selector.replace(STATES, ''))) found.add(element);
    } catch {
      // `::selection` alone, or a selector that is only a state: on no element.
    }
  }
  return around(found, root);
}

/** Watches the story in `doc`, from before its first render, and keeps its last change on `iframe`. */
export function watchStoryChanges(iframe: Element, doc: Document): void {
  const root = doc.getElementById('storybook-root');
  const win = doc.defaultView;
  if (!root || !win) return;
  delete (iframe as MarkedFrame)[KEY];
  const report = (element: Element | null | undefined) => {
    if (element === undefined) return;
    (iframe as MarkedFrame)[KEY] = { selector: element && selectorFor(element, root), at: Date.now() };
  };

  let first: Element | undefined;
  let rendered: Element[] = [];
  new win.MutationObserver(() => {
    // The story adds to or removes from its own top level: not a new render.
    if (!root.children.length || rendered.some((element) => element.parentNode === root)) return;
    rendered = [...root.children];
    const next = snapshotStory(root);
    if (first) report(changedElement(first, next, root));
    first = next;
  }).observe(root, { childList: true });

  new win.MutationObserver((records) => {
    // Vite replaces a stylesheet's text: by sheet, what went and what came.
    const css = (nodes: NodeList) => [...nodes].map((node) => node.nodeValue ?? '').join('');
    const sheets = new Map<Element, { before: string; after: string }>();
    for (const { target, removedNodes, addedNodes } of records) {
      const style = target as Element;
      if (!style.matches('style[data-vite-dev-id]')) continue;
      const known = sheets.get(style);
      sheets.set(style, { before: known?.before || css(removedNodes), after: css(addedNodes) || (known?.after ?? '') });
    }
    for (const { before, after } of sheets.values()) {
      if (before && after) report(restyledElement(before, after, root, win));
    }
  }).observe(doc.head, { childList: true, subtree: true });
}
