// Paused stories on the canvas (src/collection-page/frame/paused-frame.ts):
// - element pickers see into a paused story: the browser's hit test (what devtools' inspector and
//   tools that pick an element to comment on, such as the ChatGPT app's, use) finds the story's
//   button, as in a live story, not the frame around it;
// - the story stays paused: presses, hover and pointer moves never reach its own handlers, nothing
//   in it takes focus, and its cursor is the arrow; listeners on its window still see the pointer;
// - the wheel over a paused story pans the canvas, and Ctrl+wheel zooms it, as before;
// - a story dragged from the sidebar and dropped on a paused story is added to the collection;
// - CoLab's own comment mode still starts a thread on the element under the pointer.
// Run with `pnpm check:browser collection-paused`.
import {
  savedPaused,
  check,
  done,
  launch,
  mouseDrag,
  readCollection,
  sidebarGrab,
  waitForCollection,
  COLLECTION_URL,
  COLLECTION_ID,
} from './collection-lib.mjs';
import { startThread, storyElement, writeCommentCollection } from './comments-lib.mjs';

await writeCommentCollection({
  view: 'canvas',
  items: [
    { id: 'a', storyId: 'example-button--primary', position: { x: 40, y: 40 } },
    { id: 'b', storyId: 'example-header--logged-in', position: { x: 40, y: 260 } },
  ],
});

const { browser, context, page: first, errors } = await launch({ dpr: 1, width: 1400, height: 900 });
const previewDoc = `document.querySelector('#storybook-preview-iframe').contentDocument`;
const storyIframe = (itemId) =>
  `${previewDoc}.querySelector('[data-colab-item="${itemId}"] iframe[data-story-frame-iframe]')`;

/** Opens the collection in `tab` (a new tab: pan and zoom are kept per tab) once both stories are paused and open. */
async function open(tab, count = 2) {
  await savedPaused(tab);
  await tab.goto(COLLECTION_URL);
  await waitForCollection(tab, count);
  for (const id of ['a', 'b'])
    await tab.waitForFunction(`!!${storyIframe(id)}?.hasAttribute('data-story-frame-open')`, null, { timeout: 30000 });
  await tab.waitForTimeout(300);
  return tab;
}
let page = await open(first);

const button = await storyElement(page, 'a', { selector: '#storybook-root button' });
check('the paused story shows its button', !!button?.element, button);
const at = { x: Math.round(button.element.x), y: Math.round(button.element.y) };

// The browser's own hit test, as devtools' inspector and element pickers do it.
const cdp = await page.context().newCDPSession(page);
await cdp.send('DOM.enable');
await cdp.send('DOM.getDocument', { depth: 0 });
const hit = await cdp.send('DOM.getNodeForLocation', { x: at.x, y: at.y, includeUserAgentShadowDOM: false });
const { node } = await cdp.send('DOM.describeNode', { backendNodeId: hit.backendNodeId });
check("a hit test over a paused story finds the story's button", node.nodeName === 'BUTTON', node.nodeName);

// Paused: watch what reaches the story's own handlers (on its root) and its window (where tools listen).
await page.evaluate(`(() => {
  const frame = ${storyIframe('a')};
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  const seen = (win.__seen = { root: [], window: [] });
  const root = doc.getElementById('storybook-root');
  for (const name of ['click', 'pointerdown', 'mouseover', 'pointermove', 'mousemove', 'focusin']) {
    root.addEventListener(name, () => seen.root.push(name));
    win.addEventListener(name, () => seen.window.push(name), true);
  }
})()`);
await page.mouse.move(at.x - 30, at.y - 30);
await page.mouse.move(at.x, at.y, { steps: 5 });
await page.mouse.click(at.x, at.y);
await page.waitForTimeout(200);
const paused = await page.evaluate(`(() => {
  const frame = ${storyIframe('a')};
  const doc = frame.contentDocument;
  return {
    seen: frame.contentWindow.__seen,
    focused: doc.activeElement?.tagName,
    cursor: getComputedStyle(doc.querySelector('#storybook-root button')).cursor,
    inert: doc.body.inert,
  };
})()`);
check('… its body is not inert', paused.inert === false, paused);
check("presses, hover and moves never reach the paused story's handlers", paused.seen.root.length === 0, paused.seen);
check(
  '… while listeners on its window still see the pointer (element pickers listen there)',
  paused.seen.window.includes('pointermove') && paused.seen.window.includes('click'),
  paused.seen,
);
check('… nothing in it takes focus', paused.focused === 'BODY', paused.focused);
check('… and its cursor is the arrow', paused.cursor === 'default', paused.cursor);

// The wheel over the paused story pans the canvas; Ctrl+wheel zooms it.
const canvasView = () =>
  page.evaluate(`(() => {
    const doc = ${previewDoc};
    const r = doc.querySelector('[data-colab-item="a"]').getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      width: r.width,
      zoom: Number(doc.querySelector('[data-colab-zoom-level]')?.getAttribute('data-colab-zoom-level')),
    };
  })()`);
const beforeWheel = await canvasView();
await page.mouse.move(at.x, at.y);
await page.mouse.wheel(0, -60);
await page.waitForTimeout(300);
const afterWheel = await canvasView();
check(
  'the wheel over a paused story pans the canvas',
  Math.abs(afterWheel.top - (beforeWheel.top + 60)) <= 2 && afterWheel.left === beforeWheel.left,
  { beforeWheel, afterWheel },
);
const over = await storyElement(page, 'a', { selector: '#storybook-root button' });
await page.mouse.move(Math.round(over.element.x), Math.round(over.element.y));
await page.keyboard.down('Control');
await page.mouse.wheel(0, -200);
await page.keyboard.up('Control');
await page.waitForTimeout(300);
const afterZoom = await canvasView();
check('… and Ctrl+wheel over it zooms the canvas', afterZoom.width > afterWheel.width * 1.05, {
  afterWheel,
  afterZoom,
});

// A native picker adds the child rect to the iframe origin. Check that point
// with Chrome's own hit test, including after a pan, against the real frame clip.
const reduced = await context.newPage();
await reduced.addInitScript((id) => {
  sessionStorage.setItem(`addon-colab/canvas-viewport/${id}`, JSON.stringify({ x: 120, y: 120, zoom: 0.15 }));
}, COLLECTION_ID);
page = await open(reduced);
const picker = await context.newCDPSession(page);
await picker.send('DOM.enable');
await picker.send('DOM.getDocument', { depth: 0 });
const reducedView = await canvasView();
const scaled = page.frameLocator('#storybook-preview-iframe').locator('iframe[data-story-frame-scaled]');
check('both visible stories are ready before the first pointer event', (await scaled.count()) === 2);
for (const pan of [0, 60]) {
  if (pan) {
    const { body } = await storyElement(page, 'b');
    await page.mouse.move(body.right + 30, body.top);
    await page.mouse.wheel(0, -pan);
    await page.waitForTimeout(300);
  }
  const view = await canvasView();
  check(
    'the paused canvas stays at 15% and pans by the wheel delta',
    view.zoom === 0.15 && Math.abs(view.top - reducedView.top - pan) < 1,
    view,
  );
  for (const [id, selector] of [
    ['b', 'h1'],
    ['a', 'button'],
  ]) {
    const { frame, body, element } = await storyElement(page, id, { selector: `#storybook-root ${selector}` });
    const point = { x: Math.round(element.x), y: Math.round(element.y) };
    check(
      'the iframe origin stays at the clip and its client pixels match the page',
      Math.abs(frame.left - body.left) < 1 && Math.abs(frame.top - body.top) < 1 && Math.abs(frame.scale - 1) < 0.001,
      { frame, body },
    );
    const { backendNodeId } = await picker.send('DOM.getNodeForLocation', point);
    const { node } = await picker.send('DOM.describeNode', { backendNodeId });
    check(`a picker hits the ${selector} at 15% after a ${pan}px pan`, node.localName === selector, node.nodeName);
  }
}

await page.keyboard.down('Control');
await page.mouse.wheel(0, -100);
await page.keyboard.up('Control');
await page.waitForTimeout(300);
const zoomed = await storyElement(page, 'b', { selector: '#storybook-root header' });
check(
  'the adjacent header matches its frame after zoom settles without hovering it',
  (await canvasView()).zoom > reducedView.zoom &&
    Math.abs(zoomed.frame.scale - 1) < 0.002 &&
    Math.abs(zoomed.element.width - (zoomed.body.right - zoomed.body.left)) < 1,
  zoomed,
);

// The native picker uses the same iframe-relative coordinates through playback changes.
for (const zoom of [0.15, 0.75, 1, 1.204, 1.5]) {
  const tab = await context.newPage();
  await tab.addInitScript(
    ({ id, zoom }) => {
      sessionStorage.setItem(`addon-colab/canvas-viewport/${id}`, JSON.stringify({ x: 50, y: 18, zoom }));
    },
    { id: COLLECTION_ID, zoom },
  );
  page = await open(tab);
  const preview = page.frameLocator('#storybook-preview-iframe');
  const item = preview.locator('[data-colab-item="b"]');
  const before = await canvasView();
  for (const live of [true, false]) {
    await item.locator('[data-story-frame-live-toggle]').evaluate((button) => button.click());
    const state = live ? '[data-story-frame-live]' : ':not([data-story-frame-live])';
    const frame = item.locator(`[data-story-frame-status="ready"]${state} iframe[data-story-frame-iframe]`);
    await frame.waitFor({ timeout: 15000 });
    const bounds = await frame.evaluate((iframe) => {
      const header = iframe.contentDocument.querySelector('header');
      const rect = header.getBoundingClientRect();
      const stage = iframe.parentElement.getBoundingClientRect();
      return { width: rect.width, height: rect.height, layoutHeight: header.offsetHeight, stageWidth: stage.width };
    });
    check(
      `header matches the painted bounds at ${zoom} (live=${live})`,
      Math.abs(bounds.width - bounds.stageWidth) < 1 && Math.abs(bounds.height - bounds.layoutHeight * zoom) < 1,
      bounds,
    );
    const { frame: origin, element } = await storyElement(page, 'b', { selector: 'header button' });
    check('the picker can use child coordinates directly', Math.abs(origin.scale - 1) < 0.001, origin);
    await frame.evaluate((iframe) => {
      const button = iframe.contentDocument.querySelector('header button');
      button.addEventListener('click', () => (button.dataset.clicked = 'yes'));
    });
    await page.mouse.click(element.x, element.y);
    const clicked = await frame.evaluate(
      (iframe) => iframe.contentDocument.querySelector('header button').dataset.clicked,
    );
    check('only Live delivers the click to the button', (clicked === 'yes') === live, { live, clicked });
    await page.mouse.move(10, 10);
    check('playback keeps the camera', JSON.stringify(before) === JSON.stringify(await canvasView()));
  }
  await tab.close();
}

page = await open(await context.newPage());

// A story from the sidebar dropped on a paused story is added.
const grab = await sidebarGrab(page, 'example-button', 'example-button--large');
const target = await storyElement(page, 'b', {});
const dropAt = {
  x: Math.round(target.body.left + (target.body.right - target.body.left) / 2),
  y: Math.round(target.body.top + 30),
};
await mouseDrag(page, grab, dropAt);
await page.waitForTimeout(800);
const file = readCollection();
check(
  'a sidebar story dropped on a paused story is added',
  file.items.length === 3 && file.items.at(-1).storyId === 'example-button--large',
  file.items.map((item) => item.storyId),
);

// CoLab's comment mode still picks the element under the pointer.
page = await open(await context.newPage(), 3);
await page.frameLocator('#storybook-preview-iframe').locator('[data-colab-comments-toggle]').press('c');
await page.waitForTimeout(200);
const forComment = await storyElement(page, 'a', { selector: '#storybook-root button' });
const { thread } = await startThread(page, { x: forComment.element.x, y: forComment.element.y }, 'On the button');
check(
  "comment mode starts a thread on the paused story's button",
  thread?.anchor?.type === 'element' && thread.anchor.itemId === 'a' && /^button/.test(thread.anchor.target?.selector),
  thread,
);

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
