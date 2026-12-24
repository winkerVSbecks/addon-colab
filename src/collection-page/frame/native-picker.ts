// Enlarging a scrollable preview can change scrollbar gutters and scroll ranges.
// Check once when entering enlarged mode, outside the camera gesture.
function canEnlargeViewport(doc: Document, iframe: HTMLIFrameElement) {
  const root = doc.documentElement;
  const win = doc.defaultView!;
  if (
    root.clientWidth < iframe.clientWidth ||
    root.scrollHeight > root.clientHeight ||
    root.scrollWidth > root.clientWidth ||
    win.getComputedStyle(root).scrollbarGutter.includes('stable')
  )
    return false;
  for (const element of doc.querySelectorAll('#storybook-root *')) {
    if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) continue;
    const { overflowX, overflowY } = win.getComputedStyle(element);
    if (overflowX === 'auto' || overflowX === 'scroll' || overflowY === 'auto' || overflowY === 'scroll') return false;
  }
  return true;
}

// Above 100% a scaled document would be clipped by its own viewport. Only
// use the larger paint area when it leaves the story on the same CSS breakpoints.
function watchPickerBreakpoints(doc: Document) {
  const win = doc.defaultView!;
  const queries = new Set<string>();
  const collect = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof win.CSSMediaRule) {
        // Storybook ships responsive padding for its error and empty screens
        // in every preview. Those screens are hidden while a story is rendered.
        const shell = Array.from(rule.cssRules).every(
          (child) => child instanceof win.CSSStyleRule && child.selectorText === '.sb-wrapper',
        );
        if (!shell || doc.querySelector('#storybook-root .sb-wrapper')) queries.add(rule.conditionText);
      }
      if (rule instanceof win.CSSGroupingRule) collect(rule.cssRules);
      if (rule instanceof win.CSSImportRule && rule.styleSheet) {
        if (rule.media.mediaText) queries.add(rule.media.mediaText);
        collect(rule.styleSheet.cssRules);
      }
    }
  };
  try {
    for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
      if (sheet.media?.mediaText) queries.add(sheet.media.mediaText);
      collect(sheet.cssRules);
    }
  } catch {
    // Cross-origin sheets may contain breakpoints we cannot inspect.
    return;
  }
  const baseline = Array.from(queries, (query) => {
    const media = win.matchMedia(query);
    return { media, matches: media.matches };
  });
  return () => baseline.every(({ media, matches }) => media.matches === matches);
}

// A frozen story can cross 100% repeatedly without changing. Keep the expensive
// scroll and stylesheet checks only for the lifetime of that unchanged preview.
export function viewportCheck(iframe: HTMLIFrameElement, doc: Document, pickerStyle: HTMLStyleElement) {
  let cached: { width: number; height: number; matches: () => boolean } | undefined;
  let observer: MutationObserver | undefined;
  const invalidate = (changes: MutationRecord[]) => {
    if (
      changes.some(
        (change) =>
          change.target !== doc.head ||
          [...change.addedNodes, ...change.removedNodes].some((node) => node !== pickerStyle),
      )
    )
      cached = undefined;
  };
  return {
    prepare() {
      if (observer) invalidate(observer.takeRecords());
      const width = iframe.clientWidth;
      const height = iframe.clientHeight;
      if (cached && cached.width === width && cached.height === height && cached.matches()) return cached.matches;
      if (!canEnlargeViewport(doc, iframe)) return;
      const matches = watchPickerBreakpoints(doc);
      if (matches && iframe.hasAttribute('data-story-frame-open')) {
        if (!observer) {
          observer = new MutationObserver(invalidate);
          const options = { subtree: true, childList: true, attributes: true, characterData: true };
          observer.observe(doc.head, options);
          observer.observe(doc.body, options);
        }
        cached = { width, height, matches };
      }
      return matches;
    },
    dispose() {
      observer?.disconnect();
    },
  };
}

// Media queries in JavaScript are not listed in stylesheets. If a resize
// rerenders the story, return to its original viewport. Limit observation to
// resize delivery and stop on input so normal Live interactions still work.
export function watchViewportResponse(doc: Document, fallback: () => void) {
  const root = doc.getElementById('storybook-root');
  if (!root) return;
  const observer = new MutationObserver(fallback);
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
  const stop = () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    doc.removeEventListener('pointerdown', stop, true);
    doc.removeEventListener('keydown', stop, true);
  };
  doc.addEventListener('pointerdown', stop, true);
  doc.addEventListener('keydown', stop, true);
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(stop);
  });
  return stop;
}
