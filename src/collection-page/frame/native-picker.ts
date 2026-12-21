// The host picker has no page event for entering or leaving comment mode.
// Opt in separately from CoLab's own Comments button.
export function nativePicking(doc: Document) {
  return !!doc.querySelector('meta[name="colab-native-picker"]');
}

// Above 100% a scaled document would be clipped by its own viewport. Only
// use the larger paint area when it leaves the story on the same CSS breakpoints.
export function watchPickerBreakpoints(doc: Document) {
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
