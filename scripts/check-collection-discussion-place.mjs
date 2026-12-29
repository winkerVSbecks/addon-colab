// An open thread leaves the element it is about in view, and can be moved: by dragging its header, and with the
// arrow keys on its grip. It stays where it was put while the canvas moves, until it is put back or closes.
// Run pnpm check:browser collection-discussion-place
import { COLLECTION_URL, check, done, launch, waitForCollection } from './collection-lib.mjs';
import { waitForFramesReady, writeCommentCollection } from './comments-lib.mjs';

const items = [
  { id: 'header', storyId: 'example-header--logged-in', position: { x: 0, y: 0 } },
  { id: 'button', storyId: 'example-button--primary', position: { x: 0, y: 400 } },
  { id: 'page', storyId: 'example-page--logged-out', position: { x: 1500, y: 0 } },
];
const thread = (id, itemId, selector, point) => ({
  id,
  status: 'open',
  author: 'agent',
  createdAt: '2026-12-01T10:00:00.000Z',
  body: `I changed ${id}. `.repeat(6),
  replies: [{ id: `reply-${id}`, author: 'user', body: 'Looks better.', createdAt: '2026-12-01T10:05:00.000Z' }],
  anchor: {
    type: 'element',
    itemId,
    target: {
      storyId: items.find((item) => item.id === itemId).storyId,
      title: 'Example',
      importPath: './example',
      selector,
      html: '',
      text: '',
    },
    point,
  },
});
const threads = [
  thread('wide', 'header', 'header', { u: 0.4, v: 0.5, x: 400, y: 30 }),
  thread('small', 'button', 'button', { u: 0.5, v: 0.5, x: 60, y: 30 }),
  thread('whole', 'page', 'article', { u: 0.1, v: 0.3, x: 100, y: 200 }),
];
await writeCommentCollection({ view: 'canvas', items, threads });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
try {
  page.setDefaultTimeout(8000);
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, items.length);
  const f = page.frameLocator('#storybook-preview-iframe');
  const card = (id) => f.locator(`[data-colab-popover]:has([data-colab-discussion="${id}"])`);
  const row = (id) => f.locator(`[data-colab-thread-row="${id}"]`);
  const box = (locator) => locator.boundingBox();
  const overlap = (a, b) => {
    const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return width > 0 && height > 0 ? Math.round(width * height) : 0;
  };
  const near = (a, b, by = 2) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;
  /** The card once it has stopped moving. */
  const settled = async (id) => {
    await card(id).waitFor();
    let last = await box(card(id));
    for (let same = 0; same < 3; ) {
      await page.waitForTimeout(100);
      const next = await box(card(id));
      same = near(last, next, 0) ? same + 1 : 0;
      last = next;
    }
    return last;
  };

  /** How much of the page story's text is under `at`. */
  const textUnder = async (at) => {
    const iframe = f.locator('[data-story-frame="example-page--logged-out"] iframe[data-story-frame-iframe]');
    const outer = await box(iframe);
    const { width, rects } = await iframe
      .contentFrame()
      .locator('body')
      .evaluate((body) => {
        const texts = document.createTreeWalker(body.querySelector('#storybook-root'), 4);
        const range = document.createRange();
        const rects = [];
        while (texts.nextNode()) {
          range.selectNodeContents(texts.currentNode);
          for (const r of range.getClientRects()) rects.push({ x: r.x, y: r.y, width: r.width, height: r.height });
        }
        return { width: innerWidth, rects };
      });
    const scale = outer.width / width;
    let total = 0;
    let under = 0;
    for (const r of rects) {
      const drawn = {
        x: outer.x + r.x * scale,
        y: outer.y + r.y * scale,
        width: r.width * scale,
        height: r.height * scale,
      };
      total += drawn.width * drawn.height;
      under += overlap(at, drawn);
    }
    return { texts: rects.length, part: total ? under / total : 1 };
  };

  await f.locator('[data-colab-comments-toggle]').click();
  for (const id of ['wide', 'small', 'whole']) {
    await row(id).click();
    await waitForFramesReady(page);
    const at = await settled(id);
    const element = await box(f.locator(`[data-colab-pin-area="${id}"]`));
    const pin = await box(f.locator(`[data-colab-pin="${id}"]`));
    // The page is about as large as the canvas, so no side has room: the card covers little of its text instead.
    if (id === 'whole') await page.waitForTimeout(1500);
    const placed = id === 'whole' ? await settled(id) : at;
    if (id === 'whole') {
      const covered = await textUnder(placed);
      check('whole: the card covers little of the text', covered.part < 0.25, { placed, element, covered });
    } else check(`${id}: the card is clear of its element`, overlap(at, element) === 0, { at, element });
    check(`${id}: the card is clear of its pin`, overlap(placed, pin) === 0, { placed, pin });
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/discussion-${id}.png` });
  }

  await row('wide').click();
  const start = await settled('wide');
  const header = await box(card('wide').locator('[data-discussion-header]'));
  const from = { x: header.x + header.width / 2, y: header.y + header.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 60, from.y + 90, { steps: 6 });
  await page.mouse.move(from.x - 120, from.y + 180, { steps: 6 });
  await page.mouse.up();
  const moved = await settled('wide');
  check('dragging the header moves the card', near(moved, { x: start.x - 120, y: start.y + 180 }), { start, moved });
  check('the thread stays open', (await row('wide').getAttribute('aria-expanded')) === 'true');

  await page.mouse.move(500, 700);
  await page.mouse.wheel(150, 100);
  check('it stays put while the canvas pans', near(await settled('wide'), moved));
  await f.locator('[data-colab-thread-sidebar-collapse]').click();
  check('it stays put when the sidebar closes', near(await settled('wide'), moved));

  const grip = card('wide').getByRole('button', { name: 'Move this discussion' });
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  check('the arrow keys move it', near(await settled('wide'), { x: moved.x + 16, y: moved.y - 16 }));
  for (let i = 0; i < 30; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  const edge = await settled('wide');
  const frame = await box(page.locator('#storybook-preview-iframe'));
  check('it stays in the window', edge.x >= frame.x, { edge, frame });
  await page.keyboard.press('Enter');
  const back = await settled('wide');
  const element = await box(f.locator('[data-colab-pin-area="wide"]'));
  check('Enter puts it back beside its element', !near(back, edge) && overlap(back, element) === 0, { back, element });

  await page.keyboard.press('ArrowDown');
  await card('wide').getByRole('button', { name: 'Close thread' }).click();
  await card('wide').waitFor({ state: 'detached' });
  await f.locator('[data-colab-pin="wide"]').click();
  const again = await settled('wide');
  const area = await box(f.locator('[data-colab-pin-area="wide"]'));
  check('opened again, it is beside its element', overlap(again, area) === 0, { again, area });
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
done();
