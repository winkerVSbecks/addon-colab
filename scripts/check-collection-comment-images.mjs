// Images in comments (src/comment-images.ts):
// - a new comment takes one from the file picker, a reply takes them pasted and dropped; each can be taken off;
// - a message can be an image alone; a file that is no image is refused, with the reason;
// - a 4000 px image and four large ones at once are scaled down and get through Storybook's channel;
// - they show in the sidebar and in the card at the pin, load, and are files beside the collection;
// - an agent gets the pictures over MCP, and replies with its own;
// - the same on a story's own page.
// Writes screenshots to $OUT. Run with `pnpm check:browser comment-images`.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { check, COLLECTION_FILE, COLLECTION_URL, done, launch, readCollection, SB } from './collection-lib.mjs';
import { waitForThreads, writeCommentCollection } from './comments-lib.mjs';

const OUT = process.env.OUT ?? '.';
const BUTTON = 'example-button--primary';
await writeCommentCollection({ items: [{ id: 'item-a', storyId: BUTTON, position: { x: 0, y: 0 } }], threads: [] });

const { browser, page, errors } = await launch({ width: 1500, height: 950 });
const preview = page.frameLocator('#storybook-preview-iframe');
const imageFile = (image, id = 'collection') => new URL(`images/${id}/${image.file}`, COLLECTION_FILE);
const until = async (read, timeout = 40_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) {
    const value = await read();
    if (value) return value;
  }
  return undefined;
};

/** A drawn PNG; `noise` makes it as large as a photo. */
const draw = async (width, height, colour, noise = false) =>
  Buffer.from(
    await page.evaluate(
      async ([width, height, colour, noise]) => {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        context.fillStyle = colour;
        context.fillRect(0, 0, width, height);
        context.fillStyle = '#fff';
        context.font = `${height / 5}px sans-serif`;
        context.fillText('Mockup', width / 10, height / 2);
        if (noise) {
          const pixels = context.getImageData(0, 0, width, height);
          for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i] = Math.random() * 255;
          context.putImageData(pixels, 0, 0);
        }
        const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(text);
      },
      [width, height, colour, noise],
    ),
    'base64',
  );
/** Pastes or drops files on an element, as the browser would. */
const give = (target, kind, files) =>
  target.evaluate(
    (element, [kind, files]) => {
      const data = new DataTransfer();
      for (const { name, type, base64 } of files)
        data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
      element.dispatchEvent(
        kind === 'paste'
          ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    },
    [kind, files.map(({ name, type = 'image/png', buffer }) => ({ name, type, base64: buffer.toString('base64') }))],
  );
const loaded = (images) =>
  until(() => images.evaluateAll((all) => all.length > 0 && all.every((img) => img.complete && img.naturalWidth > 0)));

await page.goto(COLLECTION_URL);
await preview.locator('[data-status="ready"] iframe[data-story-frame-iframe]').first().waitFor();
const small = await draw(640, 400, '#0a7');

// A new comment, from the file picker.
await preview.locator('[data-colab-comments-toggle]').click();
await page.waitForTimeout(500);
const frameBox = await preview.locator('[data-colab-item="item-a"] iframe[data-story-frame-iframe]').boundingBox();
await page.mouse.move(frameBox.x + 50, frameBox.y + 35);
await page.waitForTimeout(200);
await page.mouse.click(frameBox.x + 50, frameBox.y + 35);
const box = preview.locator('[data-colab-draft]');
await box.waitFor();
const chooserOpens = page.waitForEvent('filechooser');
await box.locator('[data-colab-add-image]').click();
const chooser = await chooserOpens;
await chooser.setFiles([
  { name: 'mockup.png', mimeType: 'image/png', buffer: small },
  { name: 'extra.png', mimeType: 'image/png', buffer: await draw(50, 50, '#c00') },
]);
await box.locator('[data-colab-draft-images] li').nth(1).waitFor();
check('the box stays open with the picked images', (await box.locator('[data-colab-draft-images] li').count()) === 2);
await box.getByRole('button', { name: 'Remove extra.png' }).click();
check('one can be taken off', (await box.locator('[data-colab-draft-images] li').count()) === 1);
await page.screenshot({ path: `${OUT}/comment-images-composer.png` });
await box.locator('textarea').fill('Make it look like this');
await box.locator('[data-colab-submit="thread"]').click();
const [thread] = await waitForThreads(1);
await box.waitFor({ state: 'detached' });
check('the comment is saved with it', thread.images?.length === 1 && thread.images[0].name === 'mockup.png', thread);
check('as the file that was picked', readFileSync(imageFile(thread.images[0])).equals(small));
check('and none for the one taken off', !JSON.stringify(readCollection()).includes('extra.png'));

// Reading it, in the sidebar and in the card at the pin.
const row = preview.locator(`[data-colab-thread-row="${thread.id}"]`);
if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
const sidebar = preview.locator(`[data-colab-thread="${thread.id}"]`);
const card = preview.locator(`[data-colab-discussion="${thread.id}"]`);
await card.waitFor();
check('it shows in the sidebar', await loaded(sidebar.locator('[data-colab-message-images] img')));
check('and in the card at the pin', await loaded(card.locator('[data-colab-message-images] img')));

// A reply: refused, pasted and dropped.
const reply = card.locator('[data-colab-composer="pin-reply"]');
await give(reply, 'drop', [{ name: 'notes.pdf', type: 'application/pdf', buffer: Buffer.from('%PDF') }]);
await card.getByText('notes.pdf is not a PNG, JPEG, GIF or WebP image').waitFor();
check('a file that is no image is refused, with the reason', true);
await give(reply, 'paste', [{ name: 'image.png', buffer: small }]);
await card.locator('[data-colab-draft-images] li').waitFor();
await give(reply, 'drop', [{ name: 'huge.png', buffer: await draw(4000, 2400, '#06c', true) }]);
await card.locator('[data-colab-draft-images] li').nth(1).waitFor({ timeout: 30_000 });
check('a reply takes images pasted and dropped, and no words', await card.locator('[data-colab-submit]').isEnabled());
await page.screenshot({ path: `${OUT}/comment-images-reply.png` });
await card.locator('[data-colab-submit]').click();
const first = await until(() => readCollection().threads[0].replies[0]);
check('it is saved, scaled down', first?.images?.length === 2 && first.images[1].width === 2000, first);
check('with its proportions', first.images[1].height === 1200, first.images[1]);
await card.locator('[data-colab-draft-images]').waitFor({ state: 'detached' });
check('and shown', await loaded(card.locator('[data-author="user"] [data-colab-message-images] img')));
const spill = await sidebar.evaluate((el) => {
  const end = el.getBoundingClientRect().bottom;
  return [...el.querySelectorAll('[data-colab-message-images] img')].filter(
    (img) => img.getBoundingClientRect().bottom > end,
  ).length;
});
check('inside the sidebar’s card', spill === 0, spill);
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/comment-images-thread.png` });

// Four of the largest at once.
const large = [];
for (const colour of ['#111', '#222', '#333', '#444'])
  large.push({ name: `${colour.slice(1)}.png`, buffer: await draw(1100, 1000, colour, true) });
await give(reply, 'drop', large);
await card.locator('[data-colab-draft-images] li').nth(3).waitFor({ timeout: 30_000 });
check('a message with four takes no more', await card.locator('[data-colab-add-image]').isDisabled());
await reply.fill('All of these');
await reply.press('Enter');
const second = await until(() => readCollection().threads[0].replies[1]);
check('four large images are saved at once', second?.images?.length === 4 && second.body === 'All of these', second);

// What an agent gets.
const tool = async (name, args) => {
  const response = await fetch(`${SB}/colab/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return (await response.json()).result.content;
};
const listed = await tool('list_threads', { collectionId: 'collection', waitingOn: 'agent' });
const picture = listed.find(({ type }) => type === 'image');
check('an agent reading the thread gets the picture', picture && Buffer.from(picture.data, 'base64').equals(small));
const path = JSON.parse(listed[0].text).threads[0].images[0].path;
check('and the path of its file', existsSync(path), path);
const viewed = await tool('view_thread_images', { collectionId: 'collection', threadId: thread.id });
check('and all seven on request', viewed.filter(({ type }) => type === 'image').length === 7);

const shot = join(mkdtempSync(join(tmpdir(), 'colab-shot-')), 'prod.png');
writeFileSync(shot, await draw(800, 300, '#639'));
await tool('reply_to_thread', {
  collectionId: 'collection',
  threadId: thread.id,
  body: 'In production it looks like this:',
  images: [{ path: shot, name: 'In production' }],
});
check('an agent’s own picture shows in its reply', await loaded(card.getByRole('img', { name: 'In production' })));
const answer = readCollection().threads[0].replies.at(-1);
check(
  'and is saved with it',
  answer.author === 'agent' && readFileSync(imageFile(answer.images[0])).equals(readFileSync(shot)),
);
await card.getByRole('img', { name: 'In production' }).scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/comment-images-agent.png` });

// On the story's own page.
await page.goto(`${SB}/?path=/story/${BUTTON}`);
await preview.locator('#storybook-root button').waitFor();
await page.locator('[data-colab-comment-tool]').click();
const surface = page.locator('[data-colab-story-commenting] [data-colab-comment-surface]');
await surface.waitFor();
const button = await preview.locator('#storybook-root button').boundingBox();
await page.mouse.move(button.x + 5, button.y + 5);
await page.waitForTimeout(200);
await page.mouse.click(button.x + 5, button.y + 5);
const storyBox = page.locator('[data-colab-draft]');
await storyBox.waitFor();
await give(storyBox.locator('textarea'), 'paste', [{ name: 'image.png', buffer: small }]);
await storyBox.locator('[data-colab-draft-images] li').waitFor();
await storyBox.locator('[data-colab-submit="thread"]').click();
const threads = await waitForThreads(2);
check('a story page takes an image alone', threads[1].images?.length === 1 && !!threads[1].body, threads[1]);
const panel = page.locator('[data-colab-comments-panel]');
check('and its panel shows it', await loaded(panel.locator('[data-colab-message-images] img')));
await page.screenshot({ path: `${OUT}/comment-images-story-page.png` });

// Editing changes the words only.
const edit = async (text) => {
  await panel.getByRole('button', { name: 'Edit comment' }).focus();
  await page.keyboard.press('Enter');
  const words = panel.locator('[data-colab-composer="edit"]');
  await words.waitFor();
  const before = await words.inputValue();
  await words.fill(text);
  await words.press('Enter');
  await words.waitFor({ state: 'detached' });
  return before;
};
const edited = async (body) => until(() => readCollection().threads[1].body === body);
check('an image alone is edited from an empty box', (await edit('Like this')) === '' && (await edited('Like this')));
check('and keeps its image', readCollection().threads[1].images?.length === 1);
check('its words can go again', (await edit('')) === 'Like this' && (await edited(threads[1].body)));
check('and the image still shows', await loaded(panel.locator('[data-colab-message-images] img')));
await page.screenshot({ path: `${OUT}/comment-images-edited.png` });

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
