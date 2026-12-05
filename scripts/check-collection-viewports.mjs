// Viewports and widths on the collection page (src/viewports.ts, src/collection-page/collection):
// - a story with its own viewport (Checks/Viewports › Own Mobile sets "Small mobile", 320 × 568)
//   renders at that width on the canvas, in every arrangement, with no URL global (its preview applies it);
// - the collection bar has no viewport menu; "Apply to all stories" in a story's menu sets the
//   collection-wide viewport, the render width of every story without a viewport in its story file
//   (it also clears per-story choices, checked in collection-viewport-menu); frames whose viewport
//   does not change are not reloaded; "Apply Auto to all stories" goes back to 480;
// - a per-story viewport from the frame header wins over the story's own and the collection's, and
//   "Use story's viewport" / "Use collection viewport" resets it; a custom width works;
// - the frame's URL carries Storybook's viewport global, and the story sees the same value;
// - a media query in the story responds to the width;
// - a story's header viewport menu shows only its icon when the story is narrower than 400px, else
//   the viewport's name;
// - both settings are saved in the file and survive a reload;
// - light and dark screenshots with the menu open.
// Sizes are read from layout boxes (offsetWidth), so they do not depend on the canvas zoom.
// Run with `pnpm check:browser collection-viewports`.
import { join } from 'node:path';

import {
  arrange,
  check,
  COLLECTION_URL,
  done,
  launch,
  readCollection,
  waitForCollection,
  writeCollection,
} from './collection-lib.mjs';

const OUT = process.env.OUT ?? '.';
const OWN = 'checks-viewports--own-mobile';
const MQ = 'checks-viewports--media-query';
const BUTTON = 'example-button--primary';
/** A frame body has a 1px border on each side. */

await writeCollection({ storyIds: [OWN, MQ, BUTTON], view: 'columns' });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, 3);
const preview = page.frameLocator('#storybook-preview-iframe');

/** Runs `fn(doc, arg)` in the collection page's document. */
const inPage = (fn, arg) =>
  page.evaluate(
    ([source, value]) => {
      const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
      return new Function('doc', 'arg', `return (${source})(doc, arg)`)(doc, value);
    },
    [fn.toString(), arg],
  );

/** Every item: frame and body boxes, the iframe's URL globals, and what the story inside reports. */
const state = () =>
  inPage((doc) => {
    return Object.fromEntries(
      [...doc.querySelectorAll('[data-colab-item]')].map((item) => {
        const frame = item.querySelector('[data-story-frame]');
        const body = frame.querySelector('[data-status]');
        const iframe = frame.querySelector('iframe');
        const win = iframe?.contentWindow;
        const story = iframe?.contentDocument;
        const mq = story?.querySelector('[data-mq]');
        return [
          item.getAttribute('data-colab-item-story'),
          {
            itemId: item.getAttribute('data-colab-item'),
            status: frame.getAttribute('data-story-frame-status'),
            bodyWidth: body.offsetWidth,
            bodyHeight: body.offsetHeight,
            stageWidth: parseFloat(body.firstElementChild.style.width),
            stageHeight: parseFloat(body.firstElementChild.style.height),
            globals: iframe ? new URL(iframe.src).searchParams.get('globals') : undefined,
            innerWidth: win?.innerWidth,
            innerHeight: win?.innerHeight,
            mq: mq ? win.getComputedStyle(mq, '::after').content.replaceAll('"', '') : undefined,
            sees: story?.querySelector('[data-viewport-global]')?.textContent,
            label: item.querySelector('[data-colab-viewport-menu="item"]')?.getAttribute('data-colab-viewport-label'),
            menu: (() => {
              // The header's viewport menu: is its name shown, or only its icon? And does the title
              // bar fit in the frame, the title cut with an ellipsis when it has to be?
              const trigger = item.querySelector('[data-colab-viewport-menu="item"]');
              const name = trigger?.querySelector(':scope > span');
              const header = frame.querySelector(':scope > header');
              const title = header.querySelector('[data-story-frame-title]');
              const style = title.ownerDocument.defaultView.getComputedStyle(title);
              return {
                nameShown: !!name && name.offsetWidth > 0,
                frameWidth: frame.offsetWidth,
                headerFits: header.scrollWidth <= header.clientWidth + 1,
                titleEllipsis: style.textOverflow === 'ellipsis' && style.overflow === 'hidden',
                titleCut: title.scrollWidth > title.clientWidth,
              };
            })(),
            mark: win?.__colabMark,
          },
        ];
      }),
    );
  });

/** Waits until every story frame has rendered (and the probes have their width). */
const settle = async () => {
  await page.waitForFunction(
    () => {
      const doc = document.querySelector('#storybook-preview-iframe')?.contentDocument;
      const frames = [...(doc?.querySelectorAll('[data-colab-item] [data-story-frame]') ?? [])];
      return frames.length > 0 && frames.every((f) => f.getAttribute('data-story-frame-status') === 'ready');
    },
    null,
    { timeout: 30000 },
  );
  await page.waitForTimeout(400);
};

/** Marks each story's window; a reloaded frame loses its mark. */
const mark = () =>
  inPage((doc) => {
    for (const iframe of doc.querySelectorAll('[data-colab-item] iframe')) iframe.contentWindow.__colabMark = true;
  });

const arrangeAs = async (arrangement) => {
  await arrange(preview, arrangement);
  await page.waitForFunction(
    (v) =>
      document
        .querySelector('#storybook-preview-iframe')
        ?.contentDocument?.querySelector(`[data-colab-collection-arrangement="${v}"]`),
    arrangement,
  );
  await settle();
};

const openMenu = async (scope, storyId) => {
  // From the keyboard: at 834 the stories overlap, and one frame can cover another's menu button.
  await preview.locator(`[data-colab-item-story="${storyId}"] [data-colab-viewport-menu="item"]`).focus();
  await page.keyboard.press('Enter');
  await preview.locator('[data-colab-viewport-panel]').waitFor();
};
/** "Apply to all stories" (or, with `auto`, "Apply Auto to all stories") in a story's menu. */
const applyToAll = async (storyId, auto = false) => {
  await openMenu('item', storyId);
  await preview.locator(`[data-colab-viewport-panel] [data-colab-viewport-apply-${auto ? 'auto' : 'all'}]`).click();
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });
};
const choose = async (scope, option, storyId) => {
  await openMenu(scope, storyId);
  await preview.locator(`[data-colab-viewport-panel] [data-colab-viewport-option="${option}"]`).click();
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });
};
const customWidth = async (scope, width, storyId) => {
  await openMenu(scope, storyId);
  await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-width]').fill(String(width));
  await preview.locator('[data-colab-viewport-panel] [data-colab-viewport-apply]').click();
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });
};
const waitForFile = (test, what) =>
  (async () => {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (test(readCollection())) return true;
      await page.waitForTimeout(50);
    }
    console.log(`  (file never matched: ${what})`, JSON.stringify(readCollection().viewport), readCollection().items);
    return false;
  })();

// --- The story's own viewport ------------------------------------------------
await settle();
let s = await state();
check(
  'own-viewport story renders at its viewport width (320)',
  s[OWN].innerWidth === 320 && s[OWN].bodyWidth === 322,
  s[OWN],
);
check(
  'it needs no URL global; the story sees its own value',
  s[OWN].globals === null && s[OWN].sees === 'mobile1',
  s[OWN],
);
check('its header names the viewport', s[OWN].label === 'Small mobile', s[OWN].label);
check('other stories are 480 wide by default', s[MQ].innerWidth === 480 && s[MQ].label === null, s[MQ]);
check('media query responds (480 → narrow)', s[MQ].mq === 'narrow', s[MQ].mq);
check('no URL global on default frames', s[MQ].globals === null && s[MQ].sees === 'none', s[MQ]);

for (const arrangement of ['rows', 'grid']) {
  await arrangeAs(arrangement);
  s = await state();
  check(
    `${arrangement}: the stories keep their widths (320 and 480)`,
    s[OWN].innerWidth === 320 && s[MQ].innerWidth === 480,
    [s[OWN].innerWidth, s[MQ].innerWidth],
  );
}
check(
  'the story at its own 320 viewport shows only the icon on its viewport menu',
  s[OWN].label === 'Small mobile' && !s[OWN].menu.nameShown && s[OWN].menu.headerFits,
  s[OWN],
);

// --- Collection-wide viewport ---------------------------------------------------------------------------
check(
  'the collection bar has no viewport menu',
  (await preview.locator('[data-colab-collection-toolbar] [data-colab-viewport-menu]').count()) === 0,
);
await mark();
await choose('item', 'tablet', BUTTON);
await applyToAll(BUTTON);
check('collection viewport saved in the file', await waitForFile((c) => c.viewport?.name === 'tablet', 'tablet'));
await settle();
s = await state();
check('collection viewport sets the width (834)', s[MQ].innerWidth === 834 && s[MQ].bodyWidth === 836, s[MQ]);
check(
  'frame URL and story agree on the viewport',
  s[MQ].globals === 'viewport.value:tablet' && s[MQ].sees === 'tablet',
  s[MQ],
);
check(
  'own viewport beats the collection one, and that frame did not reload',
  s[OWN].innerWidth === 320 && s[OWN].mark === true,
  s[OWN],
);
check(
  'the story it was applied from has no viewport of its own left',
  !readCollection().items.find((item) => item.storyId === BUTTON).viewport,
  readCollection().items,
);
check('header names the collection viewport', s[MQ].label === 'Tablet', s[MQ].label);
check('a Tablet story shows its viewport name', s[MQ].menu.nameShown && s[MQ].menu.headerFits, s[MQ].menu);
check(
  '… and so does a story at the collection viewport without a story-file viewport',
  s[BUTTON].label === 'Tablet' && s[BUTTON].menu.nameShown && s[BUTTON].menu.headerFits,
  s[BUTTON].menu,
);

check(
  'the 320 story shows only the icon; its title bar fits, the title cut cleanly',
  s[OWN].menu.frameWidth === 322 && !s[OWN].menu.nameShown && s[OWN].menu.headerFits && s[OWN].menu.titleEllipsis,
  s[OWN].menu,
);
check('media query responds (834 → wide)', s[MQ].mq === 'wide', s[MQ].mq);

// --- Per-story override ---------------------------------------------------------------------------
await mark();
await customWidth('item', 390, MQ);
check(
  'custom width saved on the item',
  await waitForFile((c) => c.items.find((i) => i.storyId === MQ)?.viewport?.width === 390, '390'),
);
await settle();
s = await state();
check(
  'custom width: 390 wide, narrow, header says 390px',
  s[MQ].innerWidth === 390 && s[MQ].mq === 'narrow' && s[MQ].label === '390px',
  s[MQ],
);
check(
  'custom width: the story sees it as its viewport',
  s[MQ].globals === 'viewport.value:390-100pct' && s[MQ].sees === '390-100pct',
  s[MQ],
);
check('frames whose viewport did not change were not reloaded', s[OWN].mark === true && s[BUTTON].mark === true, [
  s[OWN].mark,
  s[BUTTON].mark,
]);

await choose('item', 'desktop', OWN);
check(
  'override on the own-viewport story saved',
  await waitForFile((c) => c.items.find((i) => i.storyId === OWN)?.viewport?.name === 'desktop', 'desktop'),
);
await settle();
s = await state();
check(
  'per-story override wins over the story’s own viewport (1280)',
  s[OWN].innerWidth === 1280 && s[OWN].label === 'Desktop',
  s[OWN],
);
await choose('item', 'default', OWN);
check(
  'reset removes the override from the file',
  await waitForFile((c) => !c.items.find((i) => i.storyId === OWN)?.viewport, 'reset'),
);
await settle();
s = await state();
check(
  'reset goes back to the story’s own viewport (320)',
  s[OWN].innerWidth === 320 && s[OWN].label === 'Small mobile',
  s[OWN],
);

// --- Persistence ------------------------------------------------------------------------------------
await page.reload();
await waitForCollection(page, 3);
await settle();
s = await state();
check(
  'after a reload: collection viewport and per-story width still apply',
  s[BUTTON].innerWidth === 834 && s[MQ].innerWidth === 390 && s[OWN].innerWidth === 320,
  [s[BUTTON].innerWidth, s[MQ].innerWidth, s[OWN].innerWidth],
);

// --- Screenshots: light, then dark, with the header menu open --------------------------------------
await openMenu('item', MQ);
await page.screenshot({ path: join(OUT, 'viewports-light.png') });
await page.keyboard.press('Escape');

// --- Auto -------------------------------------------------------------------------------------------
await applyToAll(BUTTON, true);
check('Auto removes the collection viewport from the file', await waitForFile((c) => !('viewport' in c), 'auto'));
await settle();
s = await state();
check(
  'Auto: every story back to the column width; applying to all also clears the per-story width',
  s[BUTTON].innerWidth === 480 && s[MQ].innerWidth === 480 && s[OWN].innerWidth === 320,
  [s[BUTTON].innerWidth, s[MQ].innerWidth, s[OWN].innerWidth],
);
check(
  'Auto: no per-story viewport left in the file',
  readCollection().items.every((item) => !item.viewport),
  readCollection().items,
);
check("Auto: a story's header shows only its icon", s[BUTTON].label == null, s[BUTTON].label);

check('no page errors', errors.length === 0, errors.list?.() ?? errors);
await browser.close();

const dark = await launch({ dpr: 2, width: 1440, height: 900, colorScheme: 'dark' });
await dark.page.goto(COLLECTION_URL);
await waitForCollection(dark.page, 3);
const darkPreview = dark.page.frameLocator('#storybook-preview-iframe');
await darkPreview.locator(`[data-colab-item-story="${MQ}"] [data-colab-viewport-menu="item"]`).click();
await darkPreview.locator('[data-colab-viewport-panel]').waitFor();
await dark.page.waitForTimeout(800);
await dark.page.screenshot({ path: join(OUT, 'viewports-dark.png') });
check('no page errors (dark)', dark.errors.length === 0, dark.errors);
await dark.browser.close();

done();
