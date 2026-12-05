/**
 * Collection icons in Storybook's sidebar: the "Collections" row shows the Category icon and each
 * collection row shows the Grid icon, in the tree, the sticky row and search results.
 *
 * A stylesheet does it, with no DOM changes: it hides Storybook's `<use>` in the row's type icon and
 * paints the addon's icon on the same `<svg>` as a mask filled with `currentColor`, so Storybook's own
 * colours apply (rest, hover, focus, selected, light and dark). Status icons (the broken-file warning)
 * are separate elements and are not touched.
 *
 * If Storybook changes this markup, the selectors stop matching and the rows show Storybook's default
 * icon. A browser without `:has()` drops the rules the same way. `check-collection-sidebar-icon.mjs`
 * fails when that happens.
 */

/** Storybook's id for the "Collections" title: the parent row of every collection. */
const PARENT_ID = 'collections';
const COLLECTION_PREFIX = 'colab-collection-';

/** Path data of `CategoryIcon` and `GridIcon` from `@storybook/icons` (14×14). */
const ICON_PATHS = {
  category: [
    'M3 1.5a.5.5 0 01.5-.5h7a.5.5 0 010 1h-7a.5.5 0 01-.5-.5zM2 3.504a.5.5 0 01.5-.5h9a.5.5 0 010 1h-9a.5.5 0 01-.5-.5z',
    'M1 5.5a.5.5 0 01.5-.5h11a.5.5 0 01.5.5v7a.5.5 0 01-.5.5h-11a.5.5 0 01-.5-.5v-7zM2 12V6h10v6H2z',
  ],
  grid: [
    'M1 1.504a.5.5 0 01.5-.5H6a.5.5 0 01.5.5v4.5a.5.5 0 01-.5.5H1.5a.5.5 0 01-.5-.5v-4.5zm1 4v-3.5h3.5v3.5H2zM7.5 1.504a.5.5 0 01.5-.5h4.5a.5.5 0 01.5.5v4.5a.5.5 0 01-.5.5H8a.5.5 0 01-.5-.5v-4.5zm1 4v-3.5H12v3.5H8.5zM1.5 7.504a.5.5 0 00-.5.5v4.5a.5.5 0 00.5.5H6a.5.5 0 00.5-.5v-4.5a.5.5 0 00-.5-.5H1.5zm.5 1v3.5h3.5v-3.5H2zM7.5 8.004a.5.5 0 01.5-.5h4.5a.5.5 0 01.5.5v4.5a.5.5 0 01-.5.5H8a.5.5 0 01-.5-.5v-4.5zm1 4v-3.5H12v3.5H8.5z',
  ],
};

const mask = (paths: string[]) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14">' +
    paths.map((d) => `<path fill-rule="evenodd" d="${d}"/>`).join('') +
    '</svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

/** Where each row appears: tree row, sticky copy at the top of the tree, search result. */
const rowsWithId = (match: string) => [
  `[role="row"][data-item-id${match}]`,
  `[data-sticky-item-id${match}]`,
  `li[data-id${match}]`,
];

/** Storybook's type icon in those rows: the `<svg>` whose `<use>` points at the given symbol. */
const typeIcons = (match: string, symbol: string) =>
  rowsWithId(match).map((row) => `${row} svg:has(> use[*|href="#icon--${symbol}"])`);

const swapRule = (targets: string[], paths: string[]) => {
  const image = mask(paths);
  return `${targets.join(',\n')} {
  background-color: currentColor;
  -webkit-mask: ${image} center / 14px 14px no-repeat;
  mask: ${image} center / 14px 14px no-repeat;
}
${targets.map((target) => `${target} > use`).join(',\n')} { visibility: hidden; }
`;
};

export const COLLECTION_ICON_CSS =
  swapRule(typeIcons(`="${PARENT_ID}"`, 'component'), ICON_PATHS.category) +
  swapRule(typeIcons(`^="${COLLECTION_PREFIX}"`, 'story'), ICON_PATHS.grid);

const STYLE_ID = 'colab-sidebar-icons';

/** Adds the stylesheet once, at manager load, so the first sidebar render already shows the icons. */
export function installCollectionIcons(doc: Document | undefined = globalThis.document): void {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = COLLECTION_ICON_CSS;
  doc.head.appendChild(style);
}
