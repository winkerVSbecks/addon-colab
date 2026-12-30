import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { CHROME } from './check-lib.mjs';
import { chromium } from 'playwright-core';

const port = Number(process.env.COLAB_PORT ?? 6430);
const dir = resolve('.sb-composition-' + port, 'Host/collections');
process.env.COLLECTION_DIR = dir;
const { mouseDrag, arrange } = await import('./collection-lib.mjs');
const file = dir + '/composition.json';
const read = () => JSON.parse(readFileSync(file, 'utf8'));
const write = (items) => writeFileSync(file, JSON.stringify({ ...read(), items }, null, 2));
assert.equal(read().items.length, 0, 'Use an empty composition demo');
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 820 } });
  page.setDefaultTimeout(12000);
  async function until(test, description) {
    const deadline = Date.now() + 12000;
    while (!(await test())) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for ' + description);
      await page.waitForTimeout(50);
    }
  }
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const url = 'http://127.0.0.1:' + port + '/?path=/story/colab-collection-composition--collection';
  // Hold the first Forest index until Storybook rechecks it. A stuck
  // discovery must recover without a reload, even on an empty collection.
  const forestIndex = 'http://127.0.0.1:' + (port + 2) + '/index.json';
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    forestIndex,
    async (route) => {
      await held;
      await route.continue();
    },
    { times: 1 },
  );
  // Hold Ocean's loader past iframe load. Forest renders the same story ID independently.
  await page.addInitScript(
    (oceanPort) => {
      if (
        location.port === oceanPort &&
        !sessionStorage.counterReleased &&
        new URLSearchParams(location.search).get('embed') === 'true'
      ) {
        window.__holdCounterRender = new Promise((resolve) => (window.__releaseCounter = resolve));
      }
    },
    String(port + 1),
  );
  await page.goto(url);
  const board = page.frameLocator('#storybook-preview-iframe');
  try {
    await page.locator('[data-ref-id="forest"][data-item-id="counter"]').waitFor();
  } finally {
    release();
  }
  console.log('Recovered Forest while the first index request was still pending');
  const area = await board.locator('[data-colab-canvas]').boundingBox();
  const refs = ['storybook_internal', 'ocean', 'forest'];
  const names = ['Host', 'Ocean', 'Forest'];
  for (const [i, ref] of refs.entries()) {
    const row = (id) => page.locator('[data-ref-id="' + ref + '"][data-item-id="' + id + '"]');
    if ((await row('counter').getAttribute('aria-expanded')) !== 'true') await row('counter').click();
    const target = row('counter--primary');
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const box = await target.boundingBox();
    assert.equal(await target.getAttribute('draggable'), 'true', ref);
    await mouseDrag(page, { x: box.x + 100, y: box.y + box.height / 2 }, { x: area.x + 65 + i * 520, y: area.y + 210 });
    assert.equal(page.url(), url);
    await until(() => read().items.length === i + 1, 'drop to persist');
    assert.equal(read().items[i].refId, i ? ref : undefined);
    assert.equal(read().items[i].storyId, 'counter--primary');
  }
  const item = (i) =>
    board.locator(i ? '[data-colab-item-ref="' + refs[i] + '"]' : '[data-colab-item]:not([data-colab-item-ref])');
  async function verify() {
    for (const [i, name] of names.entries()) {
      if (i)
        assert.equal(
          await item(i)
            .locator('iframe[data-story-frame-iframe]')
            .evaluate((frame) => frame.contentDocument === null),
          true,
        );
      const iframe = item(i).frameLocator('iframe[data-story-frame-iframe]');
      const button = iframe.getByRole('button');
      await iframe.getByText(name + ' · 0').waitFor();
      for (let n = 0; n <= i; n++) await button.click();
      assert.equal(await button.innerText(), name + ' · ' + (i + 1));
      console.log(name, await item(i).locator('iframe').first().getAttribute('src'));
    }
  }
  const oceanFrame = item(1).frameLocator('iframe[data-story-frame-iframe]');
  await oceanFrame.locator('body').evaluate(() => {
    if (document.readyState !== 'complete') return new Promise((resolve) => window.addEventListener('load', resolve));
  });
  await item(2).locator('[data-colab-paint="ready"]').waitFor();
  await item(2).frameLocator('iframe[data-story-frame-iframe]').getByText('Forest · 0').waitFor();
  assert.equal(await item(1).locator('[data-colab-paint]').getAttribute('data-colab-paint'), 'pending');
  const progress = board.locator('[data-colab-progress]');
  await until(
    async () => (await progress.getAttribute('aria-valuetext')) === '2 of 3 previews ready',
    'visible composed previews to count toward progress',
  );
  // A preview can report a missing story even when its index still lists it.
  await oceanFrame.locator('body').evaluate(() => {
    window.parent.postMessage(
      JSON.stringify({
        key: 'storybook-channel',
        refId: 'ocean',
        event: { type: 'storyMissing', args: ['counter--primary'] },
      }),
      new URL(document.referrer).origin,
    );
  });
  await item(1).locator('[data-story-frame-missing]').waitFor();
  await item(1).locator('[data-colab-in-view][data-colab-paint="error"]').waitFor();
  await progress.waitFor({ state: 'hidden' });
  await oceanFrame.locator('body').evaluate(() => {
    sessionStorage.counterReleased = 'yes';
    window.__releaseCounter();
  });
  await item(1).locator('[data-colab-paint="ready"]').waitFor();
  await progress.waitFor({ state: 'hidden' });
  const grip = item(1).getByRole('button', { name: /^Move / });
  const [x, y] = (await item(1).getAttribute('data-colab-position')).split(',').map(Number);
  await grip.press('ArrowRight');
  await until(
    () => read().items.find((entry) => entry.refId === 'ocean').position?.x === x + 10,
    'keyboard move to persist',
  );
  assert.equal(await item(1).getAttribute('data-colab-position'), [x + 10, y].join(','));
  console.log('Verified visible preview progress and keyboard movement');
  console.log('Waited for Ocean to render independently of iframe load and Forest');
  await verify();
  const frameHeight = (i) =>
    item(i)
      .locator('iframe[data-story-frame-iframe]')
      .evaluate((frame) => frame.offsetHeight);
  const ocean = item(1).frameLocator('iframe[data-story-frame-iframe]').getByRole('button');
  const expectHeight = (height) => until(async () => (await frameHeight(1)) === height, 'Ocean height ' + height);
  async function checkHeights() {
    await until(
      async () => (await frameHeight(2)) - (await frameHeight(1)) > 100 && (await frameHeight(1)) !== 160,
      'expanded Forest and collapsed Ocean',
    );
    const small = await frameHeight(1);
    const large = await frameHeight(2);
    console.log('Collapsed and expanded heights', small, large);
    assert.ok(large > small);
    await ocean.click();
    await expectHeight(large);
    assert.equal(await frameHeight(2), large);
    await ocean.click();
    await expectHeight(small);
    assert.equal(await frameHeight(2), large);
    assert.ok(read().items.every((item) => item.height === undefined));
    return { small, large };
  }
  await checkHeights();
  await arrange(board, 'columns');
  await until(() => read().view === 'columns', 'columns to persist');
  await page.reload();
  await verify();
  const { small, large } = await checkHeights();
  // Five clicks within the old feedback guard's 500ms window used to
  // leave the frame collapsed after the fifth click.
  for (let i = 0; i < 5; i++) {
    await ocean.click();
    await page.waitForTimeout(300);
  }
  await expectHeight(large);
  await ocean.click();
  await expectHeight(small);
  console.log('Followed five rapid changes and the final collapse');
  const handle = item(1).locator('[data-colab-height-handle]');
  await handle.press('Shift+ArrowDown');
  await until(() => read().items.find((item) => item.refId === 'ocean').height > small, 'fixed height to persist');
  const fixed = read().items.find((item) => item.refId === 'ocean').height;
  assert.ok(fixed > small && fixed < large);
  await ocean.click();
  await page.waitForTimeout(500);
  assert.equal(await frameHeight(1), fixed);
  await handle.press('Home');
  await expectHeight(large);
  await until(() => read().items.find((item) => item.refId === 'ocean').height === undefined, 'Fit to persist');
  console.log('Manual height held at', fixed, 'and Fit restored', large);
  const widthHandle = item(1).locator('[data-colab-width-handle]');
  await widthHandle.press('Shift+ArrowLeft');
  await until(async () => (await frameHeight(1)) > large, 'height to grow at narrower width');
  await widthHandle.press('Shift+ArrowRight');
  await expectHeight(large);
  console.log('Responsive height followed the frame width in both directions');
  await ocean.click();
  for (const ref of refs) {
    const row = page.locator('[data-ref-id="' + ref + '"][data-item-id="counter"]');
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  }
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  mkdirSync('output/playwright', { recursive: true });
  await page.screenshot({ path: 'output/playwright/composition.png' });
  const saved = read().items;
  try {
    write([...saved].reverse().concat({ id: 'missing', storyId: 'counter--primary', refId: 'absent' }));
    await page.reload();
    await board.locator('[data-colab-item-ref="absent"]').getByText('Composed story unavailable').waitFor();
    assert.equal(await board.locator('[data-colab-item-ref="absent"] iframe').count(), 0);
    await verify();
    await item(2)
      .locator('[data-story-frame-title]')
      .filter({ hasText: /Forest/ })
      .waitFor();
    await item(2).hover();
    const menuItem = (name) => page.frameLocator('#storybook-preview-iframe').getByRole('menuitem', { name });
    await item(2).locator('[data-story-frame-menu]').click();
    await menuItem('Rename').click();
    const nameInput = item(2).getByRole('textbox', { name: 'Story name on canvas' });
    await nameInput.fill('Green counter');
    await nameInput.press('Enter');
    await until(() => read().items.find((entry) => entry.refId === 'forest').name === 'Green counter', 'rename');
    await item(2).locator('[data-story-frame-title]').filter({ hasText: 'Green counter' }).waitFor();
    await item(2).locator('[data-story-frame-menu]').click();
    await menuItem('Open story').click();
    await page.waitForURL(/forest_counter--primary/);
    await page.getByRole('switch', { name: 'Add to collection' }).click();
    await page.getByRole('button', { name: /^Composition/ }).click();
    await until(() => read().items.length === saved.length + 2, 'toolbar add');
    const added = read().items.at(-1);
    assert.equal(added.refId, 'forest');
    assert.equal(added.storyId, 'counter--primary');
    write(saved);
    await page.route('http://127.0.0.1:' + (port + 2) + '/**', (route) => route.abort('connectionrefused'));
    await page.goto(url);
    await item(2).getByText('Composed story unavailable').waitFor();
    await ocean.click();
    await expectHeight(large);
    console.log('Verified toolbar add and configured ref outage.');
    console.log(
      'Verified three sidebar drops, arrangement, reload, reordered items, missing ref and Forest navigation.',
    );
    assert.deepEqual(errors, []);
  } finally {
    write(saved);
  }
} finally {
  await browser.close();
}
