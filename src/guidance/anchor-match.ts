import { isGeneratedId, labelFacts } from '../collection-page/comments/element-target';
import { storyRoot } from '../collection-page/comments/story-dom';
import type { StoryAnchor } from './anchor';

export const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"]';

// A heading can become visible without its name changing. Check eligibility separately.
export function anchorCandidates(doc: Document, [kind, value]: StoryAnchor): HTMLElement[] {
  const root = storyRoot(doc);
  if (!root || (kind === 'id' && isGeneratedId(value))) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(kind === 'id' ? '[id]' : HEADINGS));
}

export function matchesAnchor(el: HTMLElement, [kind, value]: StoryAnchor) {
  if (kind === 'id') return el.id === value;
  const facts = labelFacts(el);
  return facts.role === 'heading' && facts.name === value;
}

export function eligibleAnchor(el: HTMLElement) {
  return (
    !el.closest('[aria-hidden="true"],[hidden]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  );
}
