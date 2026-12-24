// Run with pnpm check:browser viewport-isolation.
import { writeFileSync, unlinkSync } from 'node:fs';
import { COLLECTION_FILE, COLLECTION_URL, SB, launch, writeCollection } from './collection-lib.mjs';

const empty = new URL('empty.json', COLLECTION_FILE);
const collection = await writeCollection({
  storyIds: ['checks-viewports--own-mobile', 'checks-viewports--media-query', 'example-button--primary'],
});
collection.viewport = { name: 'mobile2' };
collection.items[2].viewport = { width: 375 };
writeFileSync(COLLECTION_FILE, JSON.stringify(collection));
writeFileSync(empty, JSON.stringify({ ...collection, id: 'empty', name: 'Empty', items: [] }));

const { page, browser } = await launch({ width: 1440, height: 950, dpr: 1 });
const row = (id) => page.locator(`[role="row"][data-item-id="${id}"]`);
const preview = page.frameLocator('#storybook-preview-iframe');

async function expectPreviewSize(width, height) {
  await page.waitForFunction(
    ([w, h]) => {
      const frame = document.querySelector('#storybook-preview-iframe');
      return frame?.offsetWidth === w && (!h || frame.offsetHeight === h);
    },
    [width, height],
  );
}

// The default 300px sidebar leaves 1140px for the collection.
async function expectCollection() {
  await preview.locator('[data-colab-collection-toolbar]').waitFor();
  await expectPreviewSize(1140, 950);
  // Story preset, collection default and item override respectively, independent of canvas zoom.
  for (const [index, width] of [320, 414, 375].entries()) {
    await page.waitForFunction(
      ([i, w]) => {
        const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
        const frame = doc.querySelector(`[data-colab-item="item-${i}"] iframe`);
        return (
          frame?.contentWindow.innerWidth === w &&
          frame.contentDocument.querySelector('[data-demo-theme="dark"]') !== null
        );
      },
      [index, width],
    );
  }
}

try {
  await page.goto(`${SB}/?path=/story/example-button--primary&globals=theme:dark;viewport.value:640-100pct`);
  await preview.locator('[data-demo-theme="dark"]').waitFor();
  await expectPreviewSize(640);
  if ((await row('collections').getAttribute('aria-expanded')) === 'false') await row('collections').click();
  await row('colab-collection-collection--collection').click();
  await expectCollection();
  await row('example-button--secondary').click();
  await preview.locator('[data-demo-theme="dark"]').waitFor();
  await expectPreviewSize(640);
  await row('colab-collection-empty--collection').click();
  await preview.locator('[data-colab-collection-toolbar]').waitFor();
  await expectPreviewSize(1140, 950);

  // A direct link overrides the user viewport, but the collection must still fill the preview.
  await page.goto(`${COLLECTION_URL}&globals=theme:dark;viewport.value:390-844;viewport.isRotated:!true`);
  await expectCollection();
  if ((await row('example-button').getAttribute('aria-expanded')) === 'false') await row('example-button').click();
  await row('example-button--primary').click();
  await preview.locator('[data-demo-theme="dark"]').waitFor();
  await expectPreviewSize(844, 390);
} finally {
  await browser.close();
  unlinkSync(empty);
}
