// Collection icons in Storybook's sidebar (src/manager/sidebar-icon.ts), in light and dark:
// - the "Collections" row shows the Category icon, and each collection row the Grid icon, in the tree
//   (selected and not), the sticky row and search results; the icon has Storybook's row colour;
// - story, docs and component rows keep Storybook's own icon;
// - a broken collection file keeps its warning status and gets the Grid icon;
// - the stylesheet is there before the first collection row renders (no flash of the story icon), and
//   the icon has the same box as a story row's icon (no layout shift);
// - if Storybook's markup changes (simulated by renaming the attribute the rules match), rows show
//   Storybook's default icon again;
// - light and dark screenshots of the tree and of search results.
// Run with `pnpm check:browser sidebar-icon`.
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SB, check, COLLECTION_FILE, done, launch, writeCollection } from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
const DIR = new URL('.', COLLECTION_FILE);
const EXTRA = Array.from({ length: 24 }, (_, i) => `icon-check-${String(i + 1).padStart(2, '0')}`);
const BROKEN = 'icon-check-broken';
const fileOf = (id) => fileURLToPath(new URL(`${id}.json`, DIR));

/** Markers from the icons' path data, to tell which mask a row has. */
const CATEGORY_MARK = encodeURIComponent('M3 1.5a.5.5');
const GRID_MARK = encodeURIComponent('M1 1.504a.5.5');

await writeCollection();
for (const [index, id] of EXTRA.entries()) {
  writeFileSync(
    fileOf(id),
    JSON.stringify({
      schemaVersion: 3,
      id,
      name: `Icon check ${index + 1}`,
      view: 'grid',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      items: [],
      threads: [],
    }) + '\n',
  );
}
writeFileSync(fileOf(BROKEN), '{ "schemaVersion": 3, ');
await new Promise((resolve) => setTimeout(resolve, 1500));

/** The type icon of each matching row: its mask, whether `<use>` is hidden, its box and colours. */
const icons = (page, selector) =>
  page.evaluate((selector) => {
    return [...document.querySelectorAll(selector)].map((row) => {
      const svg = row.querySelector('svg:has(> use)');
      const use = svg?.querySelector('use');
      const style = svg && getComputedStyle(svg);
      const box = svg?.getBoundingClientRect();
      return {
        id: row.dataset.itemId ?? row.dataset.stickyItemId ?? row.dataset.id,
        symbol: use?.getAttribute('href') ?? use?.getAttribute('xlink:href'),
        mask: style ? style.maskImage || style.webkitMaskImage : 'none',
        useHidden: use
          ? getComputedStyle(use).visibility === 'hidden' || getComputedStyle(use).display === 'none'
          : null,
        paint: style?.backgroundColor,
        color: style?.color,
        box: box && { x: Math.round(box.x), w: Math.round(box.width), h: Math.round(box.height) },
      };
    });
  }, selector);

const hasMask = (icon, mark) =>
  !!icon && icon.mask.includes(mark) && icon.useHidden === true && icon.paint === icon.color;
const isDefault = (icon) => !!icon && (icon.mask === 'none' || icon.mask === '') && icon.useHidden === false;

const treeContainer = `(() => {
  const row = document.querySelector('[role="row"][data-item-id]');
  let el = row?.parentElement;
  while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement;
  return el;
})()`;

for (const scheme of ['light', 'dark']) {
  const { browser, page, errors } = await launch({ dpr: 2, width: 1200, height: 640, colorScheme: scheme });
  // Records whether the stylesheet was in the page when the first collection row appeared.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[data-item-id^="colab-collection-"]')) return;
      window.__iconStyleAtFirstRow = !!document.getElementById('colab-sidebar-icons');
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  try {
    await page.goto(`${SB}/?path=/story/colab-collection-collection--collection`);
    await page.waitForSelector('[role="row"][data-item-id="colab-collection-collection--collection"]', {
      timeout: 60000,
    });
    await page.waitForSelector(`[role="row"][data-item-id="colab-collection-${BROKEN}--collection"]`, {
      timeout: 20000,
    });
    await page.waitForTimeout(800);

    check(
      `${scheme}: the icon stylesheet is in place before the first collection row renders`,
      (await page.evaluate(() => window.__iconStyleAtFirstRow)) === true,
    );

    const [parent] = await icons(page, '[role="row"][data-item-id="collections"]');
    check(`${scheme}: "Collections" row shows the Category icon`, hasMask(parent, CATEGORY_MARK), parent);

    const collections = await icons(page, '[role="row"][data-item-id^="colab-collection-"]');
    check(
      `${scheme}: every collection row shows the Grid icon (${collections.length} rows)`,
      ['collection', ...EXTRA, BROKEN].every((id) =>
        collections.some((icon) => icon.id === `colab-collection-${id}--collection`),
      ) && collections.every((icon) => hasMask(icon, GRID_MARK)),
      collections.filter((icon) => !hasMask(icon, GRID_MARK)),
    );
    const selected = collections.find((icon) => icon.id === 'colab-collection-collection--collection');
    const other = collections.find(
      (icon) => icon.id !== selected?.id && icon.id !== `colab-collection-${BROKEN}--collection`,
    );
    check(
      `${scheme}: the selected collection row's icon takes the selected colour`,
      !!selected && !!other && selected.color !== other.color,
      { selected: selected?.color, other: other?.color },
    );

    const broken = await page.evaluate((id) => {
      const row = document.querySelector(`[role="row"][data-item-id="colab-collection-${id}--collection"]`);
      return { svgs: row?.querySelectorAll('svg').length ?? 0, text: row?.textContent };
    }, BROKEN);
    const normal = await page.evaluate(() => {
      const row = document.querySelector('[role="row"][data-item-id="colab-collection-icon-check-01--collection"]');
      return { svgs: row?.querySelectorAll('svg').length ?? 0 };
    });
    check(`${scheme}: the broken collection keeps its warning status`, broken.svgs > normal.svgs, { broken, normal });

    // Search results.
    await page.click('#storybook-explorer-searchfield');
    await page.keyboard.type('Collection');
    await page.waitForSelector('li[data-id^="colab-collection-"]', { timeout: 5000 });
    await page.waitForTimeout(400);
    const [searchParent] = await icons(page, 'li[data-id="collections"]');
    const searchCollections = await icons(page, 'li[data-id^="colab-collection-"]');
    check(
      `${scheme}: search shows the Category icon on "Collections"`,
      hasMask(searchParent, CATEGORY_MARK),
      searchParent,
    );
    check(
      `${scheme}: search shows the Grid icon on collections`,
      searchCollections.length > 0 && searchCollections.every((icon) => hasMask(icon, GRID_MARK)),
      searchCollections,
    );
    await page.screenshot({
      path: `${OUT}/sidebar-icon-search-${scheme}.png`,
      clip: { x: 0, y: 0, width: 300, height: 420 },
    });
    await page.fill('#storybook-explorer-searchfield', 'Primary');
    await page.waitForSelector('li[data-id="example-button--primary"]', { timeout: 5000 });
    const [searchStory] = await icons(page, 'li[data-id="example-button--primary"]');
    check(`${scheme}: search keeps the story icon on stories`, isDefault(searchStory), searchStory);
    // Story, docs and component rows: Storybook's own icons, in the same box as the collection icon.
    // Open the story from search, so the tree expands to it.
    await page.click('li[data-id="example-button--primary"]');
    await page.fill('#storybook-explorer-searchfield', '').catch(() => {});
    await page.waitForSelector('[role="row"][data-item-id="example-button--primary"]', { timeout: 10000 });
    await page.waitForTimeout(300);
    const [story] = await icons(page, '[role="row"][data-item-id="example-button--primary"]');
    const [docs] = await icons(page, '[role="row"][data-nodetype="document"]');
    const [component] = await icons(page, '[role="row"][data-item-id="example-button"]');
    check(`${scheme}: a story row keeps the story icon`, isDefault(story) && /icon--story/.test(story.symbol), story);
    check(`${scheme}: a docs row keeps the docs icon`, isDefault(docs) && /icon--document/.test(docs.symbol), docs);
    check(
      `${scheme}: a component row keeps the component icon`,
      isDefault(component) && /icon--component/.test(component.symbol),
      component,
    );
    check(
      `${scheme}: the collection icon has the story icon's size`,
      !!other && !!story && other.box.w === story.box.w && other.box.h === story.box.h,
      { collection: other?.box, story: story?.box },
    );

    await page.goto(`${SB}/?path=/story/colab-collection-collection--collection`);
    await page.waitForSelector('[role="row"][data-item-id="colab-collection-collection--collection"]', {
      timeout: 30000,
    });
    await page.evaluate(`${treeContainer}.scrollTop = 0`);
    await page.mouse.move(900, 600);
    await page.waitForTimeout(300);
    await page.screenshot({
      path: `${OUT}/sidebar-icon-tree-${scheme}.png`,
      clip: { x: 0, y: 0, width: 300, height: 640 },
    });

    // Sticky row: scroll the tree until "Collections" sticks at the top.
    await page.evaluate(`(() => {
      const tree = ${treeContainer};
      const row = document.querySelector('[role="row"][data-item-id="collections"]');
      tree.scrollTop += row.getBoundingClientRect().top - tree.getBoundingClientRect().top + 200;
    })()`);
    await page.waitForSelector('[data-sticky-item-id="collections"]', { timeout: 5000 }).catch(() => {});
    const [sticky] = await icons(page, '[data-sticky-item-id="collections"]');
    check(`${scheme}: the sticky "Collections" row shows the Category icon`, hasMask(sticky, CATEGORY_MARK), sticky);
    await page.screenshot({
      path: `${OUT}/sidebar-icon-sticky-${scheme}.png`,
      clip: { x: 0, y: 0, width: 300, height: 320 },
    });
    await page.evaluate(`${treeContainer}.scrollTop = 0`);

    // Markup change: the rules no longer match, and rows fall back to Storybook's icons.
    if (scheme === 'light') {
      await page.waitForSelector('[role="row"][data-item-id="collections"]', { timeout: 5000 });
      const before = await icons(page, '[role="row"][data-item-id^="colab-collection-"]');
      await page.evaluate(() => {
        const style = document.getElementById('colab-sidebar-icons');
        style.textContent = style.textContent.replaceAll('data-item-id', 'data-renamed-id');
      });
      const [fallbackParent] = await icons(page, '[role="row"][data-item-id="collections"]');
      const fallback = await icons(page, '[role="row"][data-item-id^="colab-collection-"]');
      check(
        "if the markup changes, rows show Storybook's own icons",
        isDefault(fallbackParent) && fallback.length > 0 && fallback.every(isDefault),
        { fallbackParent, fallback: fallback.slice(0, 2) },
      );
      check(
        'the default and collection icons sit in the same place (no layout shift)',
        JSON.stringify(before.map((icon) => icon.box)) === JSON.stringify(fallback.map((icon) => icon.box)),
        { before: before[0]?.box, after: fallback[0]?.box },
      );
    }

    check(`${scheme}: no page errors`, errors.length === 0, errors);
  } finally {
    await browser.close();
  }
}

for (const id of [...EXTRA, BROKEN]) rmSync(fileOf(id), { force: true });
done();
