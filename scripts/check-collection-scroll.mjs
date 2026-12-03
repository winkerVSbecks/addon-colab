// A long collection page: 30 stories.
// - Rows: only frames near the viewport have a story iframe; scrolling to the end loads the last
//   ones and unloads the first (far frames unload), and coming back loads them again;
// - scrolling with the mouse wheel stays smooth (frame times measured in the page while scrolling),
//   in rows and in grid.
// Run with `pnpm check:browser collection-scroll`.
import {
  check,
  chooseView,
  COLLECTION_URL,
  done,
  launch,
  STORIES,
  waitForCollection,
  writeCollection,
} from './collection-lib.mjs';

const COUNT = 30;
await writeCollection({ view: 'rows', storyIds: Array.from({ length: COUNT }, (_, i) => STORIES[i % STORIES.length]) });
const { browser, page, errors } = await launch({ dpr: 1, width: 1440, height: 900 });
await page.goto(COLLECTION_URL);
await waitForCollection(page, COUNT);
await page.waitForTimeout(2500);

const frames = () =>
  page.evaluate(() => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const scroller = doc.querySelector('[data-colab-collection-scroller]');
    const view = scroller.getBoundingClientRect();
    return {
      viewport: { top: view.top, bottom: view.bottom, height: view.height },
      frames: [...doc.querySelectorAll('[data-colab-item]')]
        .sort((a, b) => Number(a.style.order) - Number(b.style.order))
        .map((item) => {
          const frame = item.querySelector('[data-story-frame]');
          const r = frame.getBoundingClientRect();
          return {
            id: item.getAttribute('data-colab-item'),
            iframe: !!frame.querySelector('iframe'),
            status: frame.getAttribute('data-story-frame-status'),
            top: r.top,
            bottom: r.bottom,
          };
        }),
    };
  });

/** Whether a frame is within `margin` viewport heights of the scroller's viewport. */
const within = ({ viewport }, frame, margin) =>
  frame.bottom >= viewport.top - margin * viewport.height && frame.top <= viewport.bottom + margin * viewport.height;

let state = await frames();
let loaded = state.frames.filter((f) => f.iframe);
check(`${COUNT} stories on the page`, state.frames.length === COUNT, state.frames.length);
check('only some frames have an iframe at the top', loaded.length > 0 && loaded.length < COUNT / 2, loaded.length);
// Frames load within 50% of the viewport while still placeholder-sized; once measured, taller stories
// push later frames down, and those stay loaded until they pass the unload margin (150%).
check(
  '… all of them near the viewport (within the 150% unload margin)',
  loaded.every((f) => within(state, f, 1.5)),
  loaded.map((f) => [f.id, Math.round(f.top)]),
);
check(
  'far frames are placeholders with a height',
  state.frames.slice(-5).every((f) => !f.iframe && f.status === 'idle' && f.bottom - f.top > 40),
  state.frames.slice(-5),
);

/** Scrolls the page with the mouse wheel and returns frame-time stats measured inside the preview. */
async function wheelThrough(deltaY, steps) {
  const iframe = await (await page.$('#storybook-preview-iframe')).boundingBox();
  await page.mouse.move(iframe.x + iframe.width / 2, iframe.y + iframe.height / 2);
  await page.evaluate(() => {
    const win = document.querySelector('#storybook-preview-iframe').contentWindow;
    win.__frameTimes = [];
    let last = win.performance.now();
    const tick = (now) => {
      win.__frameTimes.push(now - last);
      last = now;
      if (win.__measuring) win.requestAnimationFrame(tick);
    };
    win.__measuring = true;
    win.requestAnimationFrame(tick);
  });
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(300);
  const times = await page.evaluate(() => {
    const win = document.querySelector('#storybook-preview-iframe').contentWindow;
    win.__measuring = false;
    return win.__frameTimes.slice(1);
  });
  const sorted = [...times].sort((a, b) => a - b);
  const pick = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0);
  return { frames: times.length, median: pick(0.5), p95: pick(0.95), max: Math.round(sorted.at(-1) ?? 0) };
}

// Wheel to the end.
const down = await wheelThrough(240, 120);
await page.evaluate(() => {
  const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
  const scroller = doc.querySelector('[data-colab-collection-scroller]');
  scroller.scrollTop = scroller.scrollHeight;
});
await page.waitForFunction(
  () => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    const items = [...doc.querySelectorAll('[data-colab-item]')].sort(
      (a, b) => Number(a.style.order) - Number(b.style.order),
    );
    return items.at(-1)?.querySelector('[data-story-frame]')?.getAttribute('data-story-frame-status') === 'ready';
  },
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(800);
state = await frames();
loaded = state.frames.filter((f) => f.iframe);
check('at the end the last frame is loaded', state.frames.at(-1).iframe, state.frames.at(-1));
check(
  '… the first frames are unloaded (far frames unload)',
  state.frames.slice(0, 3).every((f) => !f.iframe && f.status === 'idle'),
  state.frames.slice(0, 3),
);
check(
  '… and every loaded frame is within the unload margin (150%)',
  loaded.every((f) => within(state, f, 1.5)) && loaded.length < COUNT / 2,
  loaded.map((f) => [f.id, Math.round(f.top)]),
);

// Back to the top: the first frame loads again.
await page.evaluate(() => {
  const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
  doc.querySelector('[data-colab-collection-scroller]').scrollTop = 0;
});
await page.waitForFunction(
  () => {
    const doc = document.querySelector('#storybook-preview-iframe').contentDocument;
    return (
      doc.querySelector('[data-colab-item="item-0"] [data-story-frame]')?.getAttribute('data-story-frame-status') ===
      'ready'
    );
  },
  null,
  { timeout: 20000 },
);
check('scrolling back to the top loads the first frame again', true);

// Grid: wheel through 30 cards.
await chooseView(page.frameLocator('#storybook-preview-iframe'), 'grid');
await page.waitForTimeout(2500);
const grid = await wheelThrough(200, 60);

console.log(`       rows wheel: ${JSON.stringify(down)}`);
console.log(`       grid wheel: ${JSON.stringify(grid)}`);
// Smooth: most frames on time while stories load and unload around the viewport. Frames booting a
// story share the main thread with the page (same origin), so a few slower frames are expected.
for (const [name, stats] of [
  ['rows', down],
  ['grid', grid],
]) {
  check(`${name}: scrolling keeps a median frame time under 20ms`, stats.median <= 20, stats);
  check(`${name}: … and 95% of frames under 50ms`, stats.p95 <= 50, stats);
}

check('no page errors', errors.length === 0, errors);
await browser.close();
done();
