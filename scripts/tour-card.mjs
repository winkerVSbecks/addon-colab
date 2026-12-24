// The tour card stays clear of what it points at, and follows the theme and canvas background (#71).
import assert from 'node:assert/strict';
import { COLLECTION_URL, waitForCollection } from './collection-lib.mjs';
import { writeCommentCollection } from './comments-lib.mjs';

const storyId = 'checks-comment-targets--tall-list';
/** Items near the top of the list, where the frame's header is in view with the target. */
const rows = [1, 2, 3];

export async function verifyCard({ page, preview, guide }) {
  await writeCommentCollection({
    view: 'canvas',
    items: [{ id: 'long', storyId, position: { x: 0, y: 0 } }],
    threads: rows.map((row) => ({
      id: 'pin-' + row,
      status: 'open',
      author: 'agent',
      createdAt: '2026-12-01T10:00:00.000Z',
      body: 'Long enough to wrap in the card. '.repeat(5),
      replies: [],
      anchor: {
        type: 'element',
        itemId: 'long',
        target: {
          storyId,
          title: 'Checks',
          importPath: './fixture',
          selector: `li:nth-child(${row}) button`,
          role: 'button',
          name: 'Open item ' + row,
          text: 'Open item ' + row,
          html: '<button>',
        },
      },
    })),
  });
  // A roomy canvas, then one so short that the centred target and the header are near its top edge.
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1000, height: 420 },
  ]) {
    // Beside the thread sidebar the short canvas is too small to clear everything: the
    // thread, the pin and the target stay clear, and the header and zoom panel may not.
    const mayCover = viewport.width < 1100 ? ['header', 'controls'] : [];
    const covered = async (id) => (await covers(preview, id)).filter((name) => !mayCover.includes(name));
    await page.setViewportSize(viewport);
    await page.goto(COLLECTION_URL);
    await waitForCollection(page, 1);
    for (const [i, row] of rows.entries()) {
      const ids = rows.map((r) => 'pin-' + r).join(',');
      const result = await guide('tour', 'collection', i ? 'next' : 'show', ids, i ? '' : 'pin-' + row);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(await covered('pin-' + row), [], `${viewport.width}x${viewport.height} stop ${row}`);
    }
    // Panning the target under the card moves the card, once the view settles.
    await preview.locator('[data-colab-canvas]').evaluate((canvas) => {
      const card = canvas.querySelector('[data-colab-tour]').getBoundingClientRect();
      const target = canvas.querySelector('[data-colab-tour-target]').getBoundingClientRect();
      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          deltaX: target.left - card.left,
          deltaY: target.top - card.top,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await page.waitForTimeout(500);
    assert.deepEqual(await covered('pin-' + rows.at(-1)), [], `${viewport.width}x${viewport.height} panned`);
  }
  const look = () =>
    preview.locator('[data-colab-tour]').evaluate((card) => {
      const style = getComputedStyle(card);
      const title = getComputedStyle(card.closest('[data-colab-canvas]').querySelector('[data-story-frame] > header'));
      return {
        background: style.backgroundColor,
        color: style.color,
        themeFont: style.fontFamily === title.fontFamily,
      };
    });
  const luminance = (color) =>
    color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .reduce((sum, value) => sum + Number(value), 0) / 3;
  const light = await look();
  assert.ok(luminance(light.background) > 200 && luminance(light.color) < 100, JSON.stringify(light));
  assert.equal(light.themeFont, true, JSON.stringify(light));
  // The canvas background setting applies while the card is showing.
  await preview.locator('[data-colab-canvas]').evaluate(() => {
    const key = 'addon-colab/canvas-background';
    localStorage.setItem(key, JSON.stringify({ dots: true, fill: 'black' }));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });
  await preview.locator('[data-colab-canvas][data-colab-canvas-fill="black"]').waitFor();
  const dark = await look();
  assert.ok(luminance(dark.background) < 100 && luminance(dark.color) > 150, JSON.stringify(dark));
}

/** What the card covers, of the things it must leave clear. */
function covers(preview, pinId) {
  return preview.locator('[data-colab-canvas]').evaluate((canvas, pinId) => {
    const card = canvas.querySelector(`[data-colab-tour="${pinId}"]`).getBoundingClientRect();
    const area = canvas.getBoundingClientRect();
    const target = canvas.querySelector(`[data-colab-tour-target="${pinId}"]`);
    const found = Object.entries({
      target,
      pin: canvas.querySelector(`[data-colab-pin="${pinId}"]`),
      thread: canvas.ownerDocument.querySelector(`[data-colab-discussion="${pinId}"]`),
      header: target.closest('[data-story-frame]').querySelector(':scope > header'),
      controls: canvas.querySelector('[data-colab-canvas-controls]'),
    })
      .filter(([, element]) => {
        const box = element.getBoundingClientRect();
        return card.left < box.right && box.left < card.right && card.top < box.bottom && box.top < card.bottom;
      })
      .map(([name]) => name);
    if (card.left < area.left || card.top < area.top || card.right > area.right || card.bottom > area.bottom)
      found.push('canvas edge');
    return found;
  }, pinId);
}
