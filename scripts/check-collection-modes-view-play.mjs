// "View modes" (src/modes-view.ts) never runs a story's play function on the modes page:
// - a fresh link with the view on (`globals=colabModes:<id>`) shows the modes page, and the story's
//   play function runs on the story under it: the Interactions panel says PASS, not FAIL;
// - the same after a reload, and for a second story with a play function;
// - Storybook's "Reload story" (remount) with the view on runs the play function on the story again;
// - the toolbar's Modes switch closes the page and the story is there, its play passed;
// - nothing is written to the collection folder.
// Run with `pnpm check:browser collection-modes-view-play`.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { SB, check, done, launch } from './collection-lib.mjs';

const POPULATED = 'addon-thread-sidebar--populated';
const LONG_THREAD = 'addon-thread-sidebar--long-thread';
const modesLink = (id) => `${SB}/?path=/story/${id}&globals=colabModes:${id}`;

/** The collection files in the check's folder, with when each was last written. */
const collectionFiles = () =>
  readdirSync(process.env.COLLECTION_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${name} ${statSync(join(process.env.COLLECTION_DIR, name)).mtimeMs}`)
    .sort();
const filesBefore = collectionFiles();

const { browser, page, errors } = await launch({ dpr: 1, width: 1400, height: 900 });

/** The preview's state: the modes page, its mode frames, and what the story's root holds. */
const previewState = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
    const root = doc?.querySelector('#storybook-root');
    const layer = doc?.querySelector('[data-colab-modes-view-layer]');
    return {
      layer: layer?.getAttribute('data-colab-modes-view-layer') ?? null,
      modeFrames: [...(layer?.querySelectorAll('[data-colab-mode]') ?? [])].map((frame) =>
        frame.getAttribute('data-colab-mode'),
      ),
      storyHasSidebar: Boolean(root?.querySelector('aside')),
      storyHasModesPage: Boolean(root?.querySelector('[data-colab-modes-view]')),
      layerInStoryRoot: Boolean(layer && root?.contains(layer)),
    };
  });

/** Waits for the Interactions panel to settle on PASS or FAIL, and returns which (or the panel's text). */
async function interactionsResult() {
  await page.getByRole('tab', { name: /Interactions/ }).click();
  const handle = await page
    .waitForFunction(
      () => {
        const text = document.querySelector('#storybook-panel-root')?.innerText ?? '';
        if (/\bPASS\b/.test(text)) return 'PASS';
        return /\bFAIL\b/.test(text)
          ? `FAIL ${text.slice(text.indexOf('Caught exception'), text.indexOf('Caught exception') + 300)}`
          : false;
      },
      undefined,
      { timeout: 30000 },
    )
    .catch(() => null);
  if (handle) return handle.jsonValue();
  return page.evaluate(() => document.querySelector('#storybook-panel-root')?.innerText.slice(0, 300));
}

async function waitForModesPage(id) {
  await page
    .waitForFunction(
      (id) =>
        document
          .querySelector('#storybook-preview-iframe')
          ?.contentDocument?.querySelector(`[data-colab-modes-view-layer="${id}"] [data-colab-mode]`),
      id,
      { timeout: 30000 },
    )
    .catch(() => {});
}

async function expectModesWithPassingPlay(label, id) {
  await waitForModesPage(id);
  const state = await previewState();
  check(
    `${label}: the modes page is shown, with light and dark`,
    state.layer === id && state.modeFrames.length === 2,
    state,
  );
  check(
    `${label}: the modes page is outside the story's root`,
    !state.layerInStoryRoot && !state.storyHasModesPage,
    state,
  );
  check(`${label}: the story renders under it`, state.storyHasSidebar, state);
  const result = await interactionsResult();
  check(`${label}: Interactions says PASS`, result === 'PASS', result);
}

await page.goto(modesLink(POPULATED));
await expectModesWithPassingPlay('fresh link', POPULATED);

await page.reload();
await expectModesWithPassingPlay('after a reload', POPULATED);

await page.goto(modesLink(LONG_THREAD));
await expectModesWithPassingPlay('fresh link to Long Thread', LONG_THREAD);

await page.goto(modesLink(POPULATED));
await waitForModesPage(POPULATED);
await interactionsResult();
await page.getByRole('button', { name: 'Reload story' }).first().click();
await page.waitForTimeout(500);
await expectModesWithPassingPlay('after Reload story', POPULATED);

const toggle = page.locator('[data-colab-view-modes]');
check('the toolbar Modes switch is on', (await toggle.getAttribute('aria-checked')) === 'true');
await toggle.click();
await page
  .waitForFunction(
    () =>
      !document
        .querySelector('#storybook-preview-iframe')
        ?.contentDocument?.querySelector('[data-colab-modes-view-layer]'),
    undefined,
    { timeout: 10000 },
  )
  .catch(() => {});
const closed = await previewState();
check(
  'switching Modes off removes the page and leaves the story',
  closed.layer === null && closed.storyHasSidebar,
  closed,
);
check('the URL no longer turns the view on', !page.url().includes(`colabModes:${POPULATED}`), page.url());
check('Interactions still says PASS', (await interactionsResult()) === 'PASS');

const filesAfter = collectionFiles();
check('nothing is written to the collection folder', filesAfter.join() === filesBefore.join(), {
  filesBefore,
  filesAfter,
});
check('no page errors', errors.length === 0, errors);

await browser.close();
done();
