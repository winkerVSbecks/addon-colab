// Run against the isolated Storybook from pnpm check:browser collection-commenting-ux.
import assert from 'node:assert/strict';

import { COLLECTION_URL, launch, readCollection, waitForCollection } from './collection-lib.mjs';
import { pins, waitForFramesReady, waitForThreads, writeCommentCollection } from './comments-lib.mjs';

const story = { id: 'review-header', storyId: 'example-header--logged-in' };
await writeCommentCollection({ items: [story] });

const { browser, page, errors } = await launch({ dpr: 1, width: 1400, height: 900 });
const preview = page.frameLocator('#storybook-preview-iframe');
const editor = (name) => preview.locator(`[data-colab-composer="${name}"]`);
const send = (name) => preview.locator(`[data-colab-submit="${name}"]`);
const pin = (id) => preview.locator(`[data-colab-pin="${id}"]`);
const row = (id) => preview.locator(`[data-colab-thread-row="${id}"]`);
const card = (id) => preview.locator(`[data-colab-discussion="${id}"]`);
const history = (id) => card(id).getByRole('region', { name: 'Messages' });
const focused = (locator) => locator.evaluate((el) => el.ownerDocument.activeElement === el);
const threads = () => readCollection().threads;
const surface = preview.locator('[data-colab-comment-surface]');
const noEditorFocus = async () => {
  assert.ok(await preview.locator('body').evaluate((body) => !body.ownerDocument.activeElement?.matches('textarea')));
};
async function multiline(field, first, last) {
  await field.fill(first);
  await field.press('Shift+Enter');
  await field.pressSequentially(last);
  assert.equal(await field.inputValue(), first + '\n' + last);
  return first + '\n' + last;
}

async function compositionEnter(field) {
  for (const event of [{ isComposing: true }, { keyCode: 229 }])
    await field.dispatchEvent('keydown', { key: 'Enter', ...event });
}

try {
  page.setDefaultTimeout(10000);
  await page.goto(COLLECTION_URL);
  await waitForCollection(page, 1);
  await waitForFramesReady(page);
  await preview.locator('[data-colab-comments-toggle]').press('c');
  await preview.locator('[data-colab-comments-toggle]').click();
  await preview.locator('body').evaluate((body) => {
    const win = body.ownerDocument.defaultView;
    const channel = win.__STORYBOOK_ADDONS_CHANNEL__;
    const emit = channel.emit.bind(channel);
    const failOnce = new Set(['addThread', 'addReply']);
    channel.emit = (event, ...args) => {
      if (event === 'addon-colab/collection-request' && failOnce.delete(JSON.parse(args[0].payload).op)) {
        emit('addon-colab/collection-response', {
          id: args[0].id,
          payload: JSON.stringify({ success: false, error: 'Isolated test failure', code: 'INTERNAL' }),
        });
        return;
      }
      return emit(event, ...args);
    };
  });

  await surface.press('Enter');
  const draft = editor('thread');
  const lead = Array.from(
    { length: 18 },
    (_, index) => `Review note ${index + 1}. The header still needs room for the navigation on smaller screens.`,
  ).join('\n\n');
  const body = await multiline(draft, lead, 'End of initial comment.');
  await compositionEnter(draft);
  await draft.press('Enter');
  await preview.getByText(/Couldn't save the comment/).waitFor();
  assert.equal(await draft.inputValue(), body);
  assert.equal(threads().length, 0);
  await send('thread').click();
  const [thread] = await waitForThreads(1);
  assert.equal(thread.body, body);
  await draft.waitFor({ state: 'detached' });
  await noEditorFocus();

  await surface.press('Enter');
  await draft.fill('Second thread for keyboard scope');
  await draft.press('Enter');
  const [, other] = await waitForThreads(2);
  await draft.waitFor({ state: 'detached' });
  await noEditorFocus();
  console.log('New comments: Shift+Enter, Enter, button, IME Enter, failed draft retained and no editor focus.');

  await pin(thread.id).click();
  await history(thread.id).waitFor();
  const replies = [];
  for (const [name, method] of [
    ['pin-reply', 'button'],
    ['pin-reply', 'Enter'],
    ['reply', 'button'],
    ['reply', 'Enter'],
    ['pin-reply', 'Enter'],
  ]) {
    const field = editor(name);
    const text = await multiline(field, 'Reply ' + (replies.length + 1), 'Complete second line.');
    await field.press('r');
    await field.press('Backspace');
    assert.equal(await field.inputValue(), text);
    await compositionEnter(field);
    if (!replies.length) {
      await field.press('Enter');
      await card(thread.id).getByText('Reply not confirmed. Try again.').waitFor();
      assert.equal(await editor('reply').inputValue(), text);
      assert.equal(await field.inputValue(), text);
      assert.equal(threads()[0].replies.length, 0);
      assert.equal(threads()[0].status, 'open');
    }
    if (method === 'Enter') await field.press('Enter');
    else await send(name).click();
    await history(thread.id).getByText(text, { exact: true }).waitFor({ state: 'attached' });
    await preview.locator(`[data-colab-composer="${name}"]:focus`).waitFor({ state: 'detached' });
    assert.equal(await field.inputValue(), '');
    assert.ok(threads().every((thread) => thread.status === 'open'));
    replies.push(text);
  }
  assert.deepEqual(
    threads()[0].replies.map((reply) => reply.body),
    replies,
  );
  console.log(
    'Pin and log replies: both send paths, Shift+Enter, IME Enter, typing isolation and failed draft retained.',
  );

  await card(thread.id).getByRole('button', { name: 'Close thread' }).click();
  await page.setViewportSize({ width: 920, height: 440 });
  const zoom = preview.locator('[data-colab-zoom="reset"]');
  const previousZoom = await zoom.getAttribute('data-colab-zoom-level');
  await preview.locator('[data-colab-zoom="out"]').click();
  assert.notEqual(await zoom.getAttribute('data-colab-zoom-level'), previousZoom);
  await pin(thread.id).press('Enter');
  const discussion = history(thread.id);
  await discussion.waitFor();
  assert.deepEqual(await discussion.locator('p').allTextContents(), [body, ...replies]);
  // Give the canvas reveal time to settle before comparing scroll and pin position.
  await page.waitForTimeout(350);
  await discussion.press('Home');
  const before = await pins(page, thread.id);
  await discussion.press('End');
  const end = await discussion.evaluate(async (el) => {
    const reached = () => el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
    for (let i = 0; i < 40 && !reached(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    return {
      scrolled: el.scrollTop > 0 && reached(),
      clipped: [...el.querySelectorAll('p')].some((p) => p.clientHeight !== p.scrollHeight),
    };
  });
  assert.deepEqual(end, { scrolled: true, clipped: false });
  assert.deepEqual(await pins(page, thread.id), before);
  assert.ok(await focused(discussion));
  assert.ok(await send('pin-reply').isVisible());
  if (process.env.COLAB_REVIEW_SCREENSHOT) await page.screenshot({ path: process.env.COLAB_REVIEW_SCREENSHOT });
  await preview.getByRole('button', { name: 'Show 2 earlier replies' }).scrollIntoViewIfNeeded();
  assert.ok(await preview.getByRole('button', { name: 'Show 2 earlier replies' }).isVisible());
  console.log('Short, zoomed canvas: original text and five replies, keyboard scroll, anchored pin and usable log.');

  const resolve = card(thread.id).getByRole('button', { name: 'Resolve' });
  assert.equal(await resolve.getAttribute('aria-keyshortcuts'), 'R');
  await preview.locator('[data-colab-zoom="reset"]').press('r');
  await discussion.press('Shift+r');
  await discussion.dispatchEvent('keydown', { key: 'r', repeat: true });
  assert.ok(threads().every((thread) => thread.status === 'open'));
  await discussion.press('r');
  await row(thread.id).waitFor({ state: 'detached' });
  assert.equal(threads().find((thread) => thread.id === other.id).status, 'open');
  assert.equal(threads().find((value) => value.id === thread.id).status, 'resolved');
  await pin(other.id).press('r');
  await row(other.id).waitFor({ state: 'detached' });
  assert.equal(threads().find((thread) => thread.id === other.id).status, 'resolved');
  await preview.locator('[data-colab-thread-filter="all"]').click();
  await row(other.id).locator('..').getByRole('button', { name: 'Reopen' }).press('Enter');
  await preview.locator(`[data-colab-thread-row="${other.id}"][data-status="open"]`).waitFor();
  await row(other.id).press('r');
  await preview.locator(`[data-colab-thread-row="${other.id}"][data-status="resolved"]`).waitFor();
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log('Resolve: scoped to focused discussion, pin or log row, with shortcut metadata and independent threads.');
} finally {
  await browser.close();
}
