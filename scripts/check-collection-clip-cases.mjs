// Whether an element is hidden by a box inside its story (`storyClipRect` in
// src/collection-page/comments/story-dom.ts), against the browser's own hit test, for every case in
// scripts/fixtures/ClipCases.stories.tsx:
// - on the story page, an element has a mark exactly when it can be seen;
// - on the canvas, its pin is attached exactly when it can be seen, else hidden.
// $REPORT names a file for the results as JSON. Run with `pnpm check:browser clip-cases`.
import { writeFileSync } from 'node:fs';

import { check, COLLECTION_URL, done, launch, SB } from './collection-lib.mjs';
import { showItem, writeCommentCollection } from './comments-lib.mjs';

/** Cases the rule gets wrong, with what it says instead. Fixing one fails this check: take it off the list. */
const KNOWN = {
  'scroll box at scale(2) / in': 'hidden',
  'scroll box at scale(.5) / out': 'seen',
  'contain: paint, no overflow / out': 'seen',
};

const STORY = 'checks-clip-cases--all';
const entry = (await (await fetch(`${SB}/index.json`)).json()).entries[STORY];
if (!entry) throw new Error(`No story ${STORY}`);

const { browser, page, errors } = await launch({ dpr: 1, width: 2200, height: 1500 });
const preview = page.frameLocator('#storybook-preview-iframe');

// --- What the browser shows ---------------------------------------------------------------------------------
await page.goto(`${SB}/?path=/story/${STORY}`);
await preview.locator('[data-case]').first().waitFor({ state: 'attached' });
const readCases = () =>
  preview.locator('body').evaluate(() =>
    [...document.querySelectorAll('[data-case]')].map((el) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const [x, y] = [left + width / 2, top + height / 2];
      return {
        name: el.getAttribute('data-case'),
        id: el.getAttribute('data-testid'),
        html: el.outerHTML,
        box: { left, top, width, height },
        onPage: width > 0 && height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight,
        seen: document.elementsFromPoint(x, y).includes(el),
      };
    }),
  );
const cases = await readCases();
check('every target is inside the story’s viewport', cases.length > 0 && cases.every(({ onPage }) => onPage), [
  ...cases.filter(({ onPage }) => !onPage),
]);

await writeCommentCollection({
  view: 'canvas',
  items: [{ id: 'item-0', storyId: STORY, viewport: { width: 1600 }, height: 900, position: { x: 0, y: 0 } }],
  threads: cases.map(({ id, name, html }, index) => ({
    id,
    author: 'user',
    body: name,
    status: 'open',
    anchor: {
      type: 'element',
      itemId: 'item-0',
      target: {
        storyId: STORY,
        title: entry.title,
        importPath: entry.importPath,
        selector: `[data-testid="${id}"]`,
        html,
        text: '',
      },
    },
    createdAt: new Date(Date.UTC(2026, 11, 1, 9, index)).toISOString(),
    replies: [],
  })),
});

/** Reads until two readings half a second apart are the same and not empty. */
const settled = async (read) => {
  let last = '';
  for (let i = 0; i < 60; i++) {
    const value = await read();
    const key = JSON.stringify(value);
    if (value.length > 0 && key === last) return value;
    last = key;
    await page.waitForTimeout(500);
  }
  throw new Error('The page did not settle');
};

// --- Marks on the story page --------------------------------------------------------------------------------
await page.reload();
await page.getByRole('tab', { name: /^Comments/ }).click();
const marks = await settled(() =>
  preview.locator('body').evaluate(() =>
    [...document.querySelectorAll('#storybook-highlights-root > div[popover]:not(#storybook-highlights-menu)')].map(
      (el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return { left, top, width, height };
      },
    ),
  ),
);
const near = (a, b) => ['left', 'top', 'width', 'height'].every((side) => Math.abs(a[side] - b[side]) < 1.5);
const marked = new Set(
  (await readCases()).filter(({ box }) => marks.some((mark) => near(mark, box))).map(({ id }) => id),
);
check('every mark is on a target', marks.length === marked.size, [marks.length, marked.size]);

// --- Pins on the canvas ------------------------------------------------------------------------------------
await page.goto(COLLECTION_URL);
await preview.locator('[data-colab-item="item-0"]').waitFor();
await showItem(page, 'item-0');
// Pins show once Comments is turned on.
await preview.locator('[data-colab-comments-toggle]').press('c');
const pins = new Map(
  await settled(() =>
    preview
      .locator('[data-colab-pin]')
      .evaluateAll((list) => list.map((pin) => [pin.getAttribute('data-colab-pin'), pin.getAttribute('data-state')])),
  ),
);

const report = cases.map(({ id, name, seen }) => ({ name, seen, mark: marked.has(id), pin: pins.get(id) }));
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2));
for (const { name, seen, mark, pin } of report) {
  const expected = KNOWN[name] ? KNOWN[name] === 'seen' : seen;
  const note = KNOWN[name] ? ' (known to be wrong)' : '';
  check(
    `${name}: ${expected ? 'seen' : 'hidden'}${note}`,
    mark === expected && pin === (expected ? 'attached' : 'hidden') && (!KNOWN[name] || expected !== seen),
    { seen, mark, pin },
  );
}
check('no page errors', errors.length === 0, errors);
await browser.close();
done();
