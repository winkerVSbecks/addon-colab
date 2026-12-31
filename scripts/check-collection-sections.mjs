// Several sections with a real mouse: select them by name, drag them together at a low zoom, Arrange them
// side by side, and find it all saved.
// Run pnpm check:browser collection-sections
import { COLLECTION_URL, check, done, launch, readCollection, waitForCollection } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const items = [
  { id: 'a1', storyId: 'example-button--primary', position: { x: 0, y: 0 }, sectionId: 'a' },
  { id: 'a2', storyId: 'example-button--secondary', position: { x: 90, y: 1500 }, sectionId: 'a' },
  { id: 'b1', storyId: 'example-header--logged-in', position: { x: 0, y: 3000 }, sectionId: 'b' },
  { id: 'c1', storyId: 'example-page--logged-out', position: { x: 0, y: 6000 }, sectionId: 'c' },
  { id: 'loose', storyId: 'example-button--large', position: { x: 3000, y: 0 } },
];
await writeCommentCollection({
  view: 'canvas',
  items,
  sections: ['a', 'b', 'c'].map((id) => ({ id, name: `Section ${id.toUpperCase()}` })),
});
const saved = () => Object.fromEntries(readCollection().items.map(({ id, position }) => [id, position]));
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
try {
  page.setDefaultTimeout(8000);
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, items.length);
  const f = page.frameLocator('#storybook-preview-iframe');
  const name = (id) => f.locator(`[data-colab-section-bar="${id}"] [data-colab-section-name]`);
  const selected = () =>
    f.locator('[data-colab-section][data-selected]').evaluateAll((all) => all.map((el) => el.dataset.colabSection));
  const zoom = async () => Number(await f.locator('[data-colab-zoom-level]').getAttribute('data-colab-zoom-level'));
  const drag = async (locator, dx, dy) => {
    const box = await locator.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    // Alt: no snapping, so the distance is exact.
    await page.keyboard.down('Alt');
    await page.mouse.move(at.x + dx, at.y + dy, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await page.waitForTimeout(500);
  };
  const settle = () => page.waitForTimeout(500);
  await f.locator('[data-colab-zoom="fit"]').click();
  await settle();

  const bar = await f.locator('[data-colab-canvas-zoom]').boundingBox();
  const canvas = await f.locator('[data-colab-canvas]').boundingBox();
  const off = bar.x + bar.width / 2 - (canvas.x + canvas.width / 2);
  check('the control bar is in the middle of the canvas', Math.abs(off) <= 1, off);

  await name('a').click();
  await name('c').click({ modifiers: ['Shift'] });
  check('Shift-click on a name adds its section', (await selected()).join() === 'a,c', await selected());
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/sections-selected.png` });

  let before = saved();
  const scale = await zoom();
  await drag(name('c'), 100, 0);
  let now = saved();
  const by = Math.round(100 / scale);
  const moved = (id) => now[id].x - before[id].x;
  check(
    'dragging one selected name moves both sections',
    ['a1', 'a2', 'c1'].every((id) => Math.abs(moved(id) - by) <= 1),
    { by, before, now },
  );
  check(
    'and nothing else',
    ['b1', 'loose'].every((id) => moved(id) === 0 && now[id].y === before[id].y),
    now,
  );
  check('they stay selected', (await selected()).join() === 'a,c', await selected());

  before = now;
  await drag(name('b'), 40, 0);
  now = saved();
  check('a section that is not selected moves alone', moved('b1') > 0 && moved('a1') === 0 && moved('c1') === 0, now);
  check('and is what is selected then', (await selected()).join() === 'b', await selected());

  before = now;
  await f.locator('[data-colab-arrange-menu]').click();
  await f.locator('[data-colab-arrange-panel]').waitFor();
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/arrange-menu.png` });
  await f.locator('[data-colab-arrange-sections="columns"]').click();
  await settle();
  now = saved();
  const boxes = await f.locator('[data-colab-section]').evaluateAll((all) =>
    all.map((el) => ({
      id: el.dataset.colabSection,
      x: el.offsetLeft,
      y: el.offsetTop,
      right: el.offsetLeft + el.offsetWidth,
    })),
  );
  boxes.sort((a, b) => a.x - b.x);
  check(
    'Arrange puts the sections side by side',
    boxes.every((box, i) => !i || (box.y === boxes[0].y && box.x > boxes[i - 1].right)),
    boxes,
  );
  const inside = (at) => [at.a2.x - at.a1.x, at.a2.y - at.a1.y].join();
  check('and keeps the stories inside them as they were', inside(now) === inside(before), { before, now });
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/sections-columns.png` });

  await page.keyboard.press('Control+z');
  await settle();
  check('one undo puts them all back', JSON.stringify(saved()) === JSON.stringify(before), saved());

  await f.locator('[data-colab-arrange-menu]').click();
  await f.locator('[data-colab-arrange="columns"]').click();
  await settle();
  now = saved();
  check('the stories in a section can be arranged too', now.a1.y === now.a2.y && now.a2.x > now.a1.x, now);
  check('without moving the section', now.a1.x === before.a1.x && now.a1.y === before.a1.y, { before, now });
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
done();
