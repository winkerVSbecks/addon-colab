// Links to comments, frames, sections and stories: copied from where they are, opened from a comment without
// loading Storybook again, and from the address bar.
// Run pnpm check:browser collection-links
import { COLLECTION_URL, check, done, launch, waitForCollection } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const base = new URL(COLLECTION_URL);
const link = (query) => `${COLLECTION_URL}${query}`;
const createdAt = '2026-12-01T10:00:00.000Z';
const items = [
  { id: 'header', storyId: 'example-header--logged-in', position: { x: 0, y: 0 } },
  { id: 'far', storyId: 'example-button--primary', position: { x: 4000, y: 2000 }, sectionId: 'group' },
  { id: 'farther', storyId: 'example-button--secondary', position: { x: 4600, y: 2000 }, sectionId: 'group' },
];
const thread = (id, itemId, body) => ({
  id,
  status: 'open',
  author: 'user',
  createdAt,
  body,
  replies: [],
  anchor: { type: 'story', itemId, storyId: items.find((item) => item.id === itemId).storyId },
});
const threads = [
  thread(
    'from',
    'header',
    [
      `Comment ${link('&thread=to')}`,
      `frame ${link('&frame=farther')}`,
      `section ${link('&section=group')}`,
      `story ${new URL('?path=/story/example-page--logged-out', base).href}`,
      `gone ${link('&thread=nope')}`,
    ].join(', '),
  ),
  thread('to', 'far', 'The label should not wrap.'),
];
await writeCommentCollection({
  view: 'canvas',
  items,
  sections: [{ id: 'group', name: 'Buttons' }],
  threads,
});
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
try {
  page.setDefaultTimeout(8000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, items.length);
  await page.evaluate(() => (window.sameLoad = true));
  const f = page.frameLocator('#storybook-preview-iframe');
  const card = (id) => f.locator(`[data-colab-discussion="${id}"]`);
  const frame = (id) => f.locator(`[data-colab-item="${id}"]`);
  const inView = async (locator) => {
    let last;
    for (let i = 0; i < 30; i += 1) {
      const now = JSON.stringify(await locator.boundingBox());
      if (now === last) break;
      last = now;
      await page.waitForTimeout(150);
    }
    const { x, y, width, height } = JSON.parse(last);
    return x + width > 300 && x < 1440 && y + height > 40 && y < 900;
  };
  const openFrom = async () => {
    const row = f.locator('[data-colab-thread-row="from"]');
    // Following a link to a frame or a section leaves the thread open, away from where the canvas went.
    const name = { position: { x: 50, y: 16 } };
    if ((await row.getAttribute('aria-expanded')) === 'true') await row.click(name);
    await row.click(name);
    await card('from').waitFor();
  };
  const follow = (kind, nth = 0) => card('from').locator(`[data-colab-link="${kind}"]`).nth(nth).click();

  await f.locator('[data-colab-comments-toggle]').click();
  await openFrom();
  const text = await card('from').locator('p').textContent();
  check(
    'links read as what they open',
    text ===
      'Comment “The label should not wrap.”, frame Button / Secondary, section Buttons, story Page / Logged Out, gone Deleted comment',
    text,
  );
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/links.png` });

  await follow('comment');
  await card('to').waitFor();
  check('a link to a comment opens it at its pin', await inView(frame('far')));

  await card('to').locator('[data-colab-copy-link]').click();
  await card('to').locator('[data-colab-copy-link="copied"]').waitFor();
  check('Copy link copies the comment’s link', (await clipboard()) === link('&thread=to'), await clipboard());

  await openFrom();
  await follow('frame');
  await page.waitForURL(/frame=farther/);
  check('a link to a frame selects it and brings it into view', await inView(frame('farther')));

  await openFrom();
  await follow('section');
  await f.locator('[data-colab-section="group"][data-selected]').waitFor();
  check('a link to a section selects its stories and brings it into view', await inView(frame('far')));

  await f.locator('[data-colab-section-bar="group"]').hover();
  await f.locator('[data-colab-section-bar="group"] [data-colab-copy-link]').click();
  await f.locator('[data-colab-section-bar="group"] [data-colab-copy-link="copied"]').waitFor();
  check('a section has its link', (await clipboard()) === link('&section=group'), await clipboard());
  await frame('far').hover();
  await frame('far').locator('[data-colab-copy-link]').click();
  await frame('far').locator('[data-colab-copy-link="copied"]').waitFor();
  check('a frame has its link', (await clipboard()) === link('&frame=far'), await clipboard());

  await openFrom();
  await follow('comment', 1);
  await f.getByText('That comment is no longer in this collection.').waitFor();
  check('a link to a deleted comment says so', true);

  await openFrom();
  await follow('story');
  await page.waitForURL(/path=\/story\/example-page--logged-out/);
  await page.getByRole('button', { name: /Back to/ }).waitFor();
  check('a link to a story opens it, with a way back', true);
  check('Storybook was not loaded again', await page.evaluate(() => window.sameLoad === true));

  await page.goto('about:blank');
  await page.goto(link('&thread=to'));
  await card('to').waitFor();
  check('opened from the address bar, a comment’s link opens it', await inView(frame('far')));
  check('and leaves the URL', !page.url().includes('thread='), page.url());

  await page.goto('about:blank');
  await page.goto(link('&section=group'));
  await f.locator('[data-colab-section="group"][data-selected]').waitFor();
  check('a section’s link opens it too', await inView(frame('far')));
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
}
done();
