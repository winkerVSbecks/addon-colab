// The manager layout on collection pages (src/manager/layout.ts):
// - a collection page has no Storybook toolbar and no addon panel; both are back on a story, and the
//   toolbar is back on a docs page;
// - a zoom set on a story is back at 100% when a collection page opens (no toolbar there to undo it),
//   and stays at 100% back on the story, also when the collection opens before the preview has started.
// Run with `pnpm check:browser collection-layout`.
import { SB, check, COLLECTION_ID, done, launch, waitForCollection, writeCollection } from './collection-lib.mjs';

const STORY_ID = 'example-button--primary';
const DOCS_ID = 'example-button--docs';
const COLLECTION_STORY_ID = `colab-collection-${COLLECTION_ID}--collection`;

await writeCollection();
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });

const chrome = () =>
  page.evaluate(() => {
    const outer = document.querySelector('#storybook-preview-iframe');
    return {
      toolbar: !!document.querySelector('[data-testid="sb-preview-toolbar"]'),
      panel: !!document.querySelector('#storybook-panel-heading'),
      zoom: outer ? Math.round((outer.getBoundingClientRect().width / outer.offsetWidth) * 100) / 100 : null,
    };
  });
/** Opens an entry through the manager's router, so the manager (and its zoom) is not reloaded. */
const open = async (id) => {
  await page.evaluate((target) => {
    const mode = target.endsWith('--docs') ? 'docs' : 'story';
    history.pushState({}, '', `?path=/${mode}/${target}`);
    dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }, id);
  await page.waitForFunction((target) => new URL(location.href).searchParams.get('path')?.endsWith(target), id);
  await page.waitForTimeout(800);
};

try {
  await page.goto(`${SB}/?path=/story/${STORY_ID}`);
  await page.locator('button[aria-label="Change zoom level"]').waitFor({ timeout: 30000 });
  let c = await chrome();
  check('a story shows the Storybook toolbar and the addon panel', c.toolbar && c.panel, c);

  await page.click('button[aria-label="Change zoom level"]');
  await page.click('[role="dialog"] button[aria-label="Zoom to 200%"]');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  check('the story is zoomed to 200%', (await chrome()).zoom === 2, await chrome());

  await open(COLLECTION_STORY_ID);
  await waitForCollection(page, 4);
  c = await chrome();
  check('a collection page has no Storybook toolbar', !c.toolbar, c);
  check('a collection page has no addon panel', !c.panel, c);
  check("Storybook's zoom is back at 100% on the collection page", c.zoom === 1, c);
  await page.screenshot({ path: `${process.env.OUT ?? '.'}/collection-layout.png` });

  await open(STORY_ID);
  c = await chrome();
  check('back on the story, the toolbar and the panel are back', c.toolbar && c.panel, c);
  check('… and the zoom stays at 100%', c.zoom === 1, c);

  await open(DOCS_ID);
  c = await chrome();
  check('a docs page shows the Storybook toolbar', c.toolbar, c);

  await page.goto(`${SB}/?path=/story/${COLLECTION_STORY_ID}`);
  await waitForCollection(page, 4);
  c = await chrome();
  check(
    'opened directly, a collection page has no toolbar or panel, at 100%',
    !c.toolbar && !c.panel && c.zoom === 1,
    c,
  );

  // Hold back the preview's story index, so that the preview starts with the collection already open.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let asked;
  const starting = new Promise((resolve) => (asked = resolve));
  await page.route('**/index.json*', async (route) => {
    if (route.request().frame() !== page.mainFrame()) {
      asked();
      await held;
    }
    await route.continue();
  });
  await page.goto(`${SB}/?path=/story/${STORY_ID}`);
  await starting;
  await page.click('button[aria-label="Change zoom level"]');
  await page.click('[role="dialog"] button[aria-label="Zoom to 200%"]');
  await page.keyboard.press('Escape');
  await open(COLLECTION_STORY_ID);
  check('the story is zoomed before the preview has started', (await chrome()).zoom === 2, await chrome());
  release();
  await waitForCollection(page, 4);
  c = await chrome();
  check('opened before the preview has started, a collection page is at 100%', c.zoom === 1, c);

  check('no page errors', errors.length === 0, errors.list?.() ?? errors);
} finally {
  await browser.close();
}
done();
