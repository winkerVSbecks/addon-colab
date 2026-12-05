// Follow-ups from the V2-3b and V2-6 verification:
// - a story's viewport menu is one tab stop: it opens with focus on the checked option, arrow keys and
//   Home/End move between options without choosing, Enter chooses; the custom width shows its own
//   message ("Enter a whole number from 40 to 4000.") for an empty, too small, too large or decimal
//   width, never the browser's;
// - a story whose own viewport is rotated says "Small mobile (rotated)" in its header and renders at
//   568 wide;
// - a pin that the frame's top edge would push onto its element (a full-width link at the top) sits
//   below the element instead;
// - the comment-mode highlight of an element that a box inside the story clips stops at that box;
// - hover labels keep a space between separate boxes: link “Plans Pricing”, not “PlansPricing”.
// Run with `pnpm check:browser collection-polish`.
import { COLLECTION_URL, check, done, launch, readCollection, waitForCollection } from './collection-lib.mjs';
import {
  PIN,
  hoverBox,
  pins,
  showItem,
  storyElement,
  waitForFramesReady,
  waitForPinState,
  writeCommentCollection,
} from './comments-lib.mjs';

const LABELS = 'checks-comment-targets--labels';
const ROTATED = 'checks-viewports--own-mobile-rotated';

await writeCommentCollection({
  view: 'rows',
  items: [
    { id: 'labels', storyId: LABELS },
    { id: 'rotated', storyId: ROTATED },
  ],
  threads: [
    {
      id: 'thread-top',
      author: 'agent',
      body: 'The link at the top',
      status: 'open',
      anchor: {
        type: 'element',
        itemId: 'labels',
        target: {
          storyId: LABELS,
          title: 'Checks/Comment targets',
          importPath: './scripts/fixtures/CommentTargets.stories.tsx',
          selector: '[data-testid="plans"]',
          html: '',
          text: '',
        },
      },
      createdAt: '2026-12-01T10:00:00.000Z',
      replies: [],
    },
  ],
});

const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const focused = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const option = doc.activeElement?.closest('[data-colab-viewport-option]');
    return option?.getAttribute('data-colab-viewport-option') ?? null;
  });
const tabStops = () =>
  page.evaluate(() =>
    [
      ...document
        .querySelector('#storybook-preview-iframe')
        .contentDocument.querySelectorAll('[data-colab-viewport-panel] [role="menuitemradio"]'),
    ]
      .filter((option) => option.tabIndex === 0)
      .map((option) => option.getAttribute('data-colab-viewport-option')),
  );
const overlap = (a, b) =>
  a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

try {
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 2);
  await waitForFramesReady(page);

  // ---- Viewport menu keyboard ------------------------------------------------------------------
  const trigger = preview.locator('[data-colab-item="labels"] [data-colab-viewport-menu="item"]');
  const itemViewport = () => readCollection().items.find((item) => item.id === 'labels').viewport ?? null;
  await trigger.click();
  await preview.locator('[data-colab-viewport-panel]').waitFor();
  await page.waitForTimeout(150);
  check(
    'the viewport menu opens with focus on the checked option (Use collection viewport)',
    (await focused()) === 'default',
    await focused(),
  );
  check('it has one tab stop', JSON.stringify(await tabStops()) === '["default"]', await tabStops());
  await page.keyboard.press('ArrowDown');
  const afterDown = { focused: await focused(), stops: await tabStops(), viewport: itemViewport() };
  check(
    'ArrowDown moves focus and the tab stop to the next option without choosing it',
    afterDown.focused === 'mobile1' && JSON.stringify(afterDown.stops) === '["mobile1"]' && afterDown.viewport === null,
    afterDown,
  );
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  check('ArrowUp wraps to the last option', (await focused()) === 'desktop', await focused());
  await page.keyboard.press('Home');
  check('Home goes to the first option', (await focused()) === 'default', await focused());
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  check('End and ArrowLeft move too', (await focused()) === 'tablet', await focused());
  await page.keyboard.press('Enter');
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  check('Enter chooses the focused option', itemViewport()?.name === 'tablet', itemViewport());
  await trigger.click();
  await preview.locator('[data-colab-viewport-panel]').waitFor();
  await page.waitForTimeout(150);
  check('reopened, focus is on the chosen option', (await focused()) === 'tablet', await focused());
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  check('Home, Enter goes back to the collection viewport', itemViewport() === null, itemViewport());
  await waitForFramesReady(page);

  // ---- Custom width message --------------------------------------------------------------------
  await trigger.click();
  await preview.locator('[data-colab-viewport-panel]').waitFor();
  const messages = {};
  for (const width of ['', '12', '5000', '390.5']) {
    await preview.locator('[data-colab-viewport-width]').fill(width);
    await preview.locator('[data-colab-viewport-width]').press('Enter');
    await page.waitForTimeout(100);
    messages[width || 'empty'] = await preview
      .locator('[data-colab-viewport-panel] [role="alert"]')
      .textContent({ timeout: 1000 })
      .catch(() => null);
  }
  check(
    'every invalid custom width shows "Enter a whole number from 40 to 4000."',
    Object.values(messages).every((message) => message === 'Enter a whole number from 40 to 4000.'),
    messages,
  );
  check('nothing invalid was saved', itemViewport() === null, itemViewport());
  await page.keyboard.press('Escape');
  await preview.locator('[data-colab-viewport-panel]').waitFor({ state: 'detached' });

  // ---- Rotated own viewport ------------------------------------------------------------------------
  await showItem(page, 'rotated');
  const rotated = await page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const item = doc.querySelector('[data-colab-item="rotated"]');
    const iframe = item.querySelector('iframe[data-story-frame-iframe]');
    return {
      label: item.querySelector('[data-colab-viewport-menu="item"]')?.getAttribute('data-colab-viewport-label'),
      innerWidth: iframe?.contentWindow.innerWidth,
    };
  });
  check(
    'a rotated own viewport reads "Small mobile (rotated)" and renders 568 wide',
    rotated.label === 'Small mobile (rotated)' && rotated.innerWidth === 568,
    rotated,
  );

  // ---- A pin at the top edge keeps clear of its element ---------------------------------------
  await showItem(page, 'labels');
  await waitForPinState(page, 'thread-top', 'attached').catch(() => undefined);
  const [pin] = await pins(page, 'thread-top');
  const link = (await storyElement(page, 'labels', { selector: '[data-testid="plans"]' }))?.element;
  check(
    'a pin with no room above or to the right of its element sits below it, not over it',
    !!pin &&
      !!link &&
      pin.state === 'attached' &&
      !overlap(pin, link) &&
      Math.abs(pin.top - link.bottom) <= 1.5 &&
      Math.abs(pin.right - link.right) <= 1.5,
    { pin, link, PIN },
  );

  // ---- Highlight clipped by a box inside the story, and its label ---------------------------
  await preview.locator('[data-colab-comments-toggle]').click();
  const geo = await storyElement(page, 'labels', { selector: '[data-testid="clip"]' });
  const clip = geo.element;
  await page.keyboard.down('Alt');
  await page.mouse.move(clip.x, clip.top + 15);
  await page.waitForTimeout(250);
  const clipped = await hoverBox(page);
  await page.keyboard.up('Alt');
  const inner = (await storyElement(page, 'labels', { selector: '[data-testid="clipped"]' })).element;
  check(
    'the highlight of an element its box clips stops at that box',
    !!clipped &&
      clipped.kind === 'element' &&
      inner.height > clip.height + 40 &&
      clipped.top >= clip.top - 1.5 &&
      clipped.top + clipped.height <= clip.bottom + 1.5,
    { clipped, clip, inner },
  );

  await page.mouse.move(link.left + 20, link.y);
  await page.waitForTimeout(250);
  const linkHover = await hoverBox(page);
  check(
    'a hover label keeps a space between separate boxes (link “Plans Pricing”)',
    !!linkHover && linkHover.label.includes('Plans Pricing'),
    linkHover?.label,
  );

  check('no page errors', errors.length === 0, errors);
} catch (error) {
  check('the check ran to the end', false, error.message);
} finally {
  await browser.close();
}
done();
