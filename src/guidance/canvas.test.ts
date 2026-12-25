import { expect, it, vi } from 'vitest';
import { createCollectionFile } from '../collection-file';
import { canvasCommand, readCanvasAck } from './canvas-command';
import { cameraMove, fitDependencies, fitTarget, planLayout, canvasRevision } from './canvas-layout';
import { createGuideToolset } from './toolset';

const revision = 'a'.repeat(32);
const boxes = [
  { id: 'a', x: 0, y: 0, width: 160, height: 100, sectionId: 'flow' },
  { id: 'b', x: 210, y: 0, width: 90, height: 200, sectionId: 'flow' },
  { id: 'outside', x: 3000, y: 0, width: 500, height: 100 },
];
const file = {
  view: 'canvas' as const,
  items: boxes.map(({ id, x, y, sectionId }) => ({ id, sectionId, position: { x, y }, storyId: 'same--story' })),
};
const view = { x: 20, y: -80, zoom: 0.8 };
const area = { width: 1000, height: 600 };
it('fits only section members plus their border, capping once at the next level', () => {
  const cmd = { action: 'fit' as const, sectionId: 'flow', zoomOut: true };
  const target = fitTarget(cmd, boxes, []);
  expect(target.bounds).toEqual({ x: -24, y: -24, width: 348, height: 248 });
  expect(cameraMove(cmd, view, area, target).zoom).toBe(0.75);
  expect(cameraMove({ ...cmd, zoomOut: false }, view, area, target).zoom).toBe(1);
  expect(cameraMove(cmd, { ...view, zoom: 4 }, area, target).zoom).toBe(1);
  expect(() => fitTarget({ ...cmd, sectionId: 'gone' }, boxes, [])).toThrow('not found');
  expect(() => fitTarget({ action: 'fit', selection: true }, boxes, [])).toThrow('not found');
  expect(fitTarget({ action: 'fit', itemId: 'a' }, boxes, []).bounds.width).toBe(160);
});
it('pans in screen pixels and zooms around the current center', () => {
  expect(cameraMove({ action: 'pan', direction: 'left' }, view, area)).toEqual({ ...view, x: 70 });
  expect(cameraMove({ action: 'pan', direction: 'down', large: true }, view, area)).toEqual({ ...view, y: -280 });
  expect(cameraMove({ action: 'zoom', step: 'out' }, view, area)).toEqual({ x: 50, y: -56.25, zoom: 0.75 });
});
it('uses exact ordered dimensions and rejects collateral movement or crossing another section', () => {
  const cmd = {
    action: 'plan-layout' as const,
    revision,
    view: 'columns' as const,
    placement: 'here' as const,
    itemIds: 'b,a',
  };
  const before = structuredClone(boxes);
  expect(planLayout(cmd, file, boxes).positions).toEqual([
    { itemId: 'b', position: { x: 0, y: 0 } },
    { itemId: 'a', position: { x: 130, y: 0 } },
  ]);
  expect(planLayout({ ...cmd, view: 'rows' }, file, boxes).positions?.[1]?.position).toEqual({ x: 0, y: 240 });
  expect(planLayout({ ...cmd, view: 'grid', placement: 'right' }, file, boxes).positions?.[0]?.position.x).toBe(3580);
  const mixed = {
    ...file,
    items: file.items.map((item) => (item.id === 'outside' ? { ...item, position: undefined } : item)),
  };
  expect(planLayout(cmd, mixed, boxes)).toEqual({ affectedNeighbors: ['outside'] });
  expect(planLayout({ ...cmd, itemIds: 'b', placement: 'right' }, file, boxes)).toEqual({
    affectedNeighbors: ['outside'],
  });
  expect(() => planLayout({ ...cmd, itemIds: 'missing' }, file, boxes)).toThrow('not found');
  expect(boxes).toEqual(before);
});
it.each(['below', 'right'] as const)('withholds a move %s when a loose neighbor would shift', (placement) => {
  const collection = {
    view: 'canvas' as const,
    items: [
      { id: 'a', storyId: 'same--story', position: { x: 0, y: 0 } },
      { id: 'b', storyId: 'same--story' },
    ],
  };
  const boxes = collection.items.map(({ id }, i) => ({ id, x: 0, y: i * 180, width: 100, height: 100 }));
  expect(
    planLayout({ action: 'plan-layout', placement, revision, view: 'rows', itemIds: 'a' }, collection, boxes),
  ).toEqual({ affectedNeighbors: ['b'] });
});
it('checks earlier automatic geometry but ignores later virtualized rows', () => {
  const items = boxes.map(({ id, sectionId }) => ({ id, sectionId, storyId: 's' }));
  const order = new Map(items.map((i) => [i.id, {}]));
  expect(fitDependencies(items, order, boxes.slice(0, 2))).toEqual([]);
  expect(fitDependencies(items, order, boxes.slice(1, 2))).toEqual(['a']);
  expect(fitDependencies(items, order, boxes.slice(2))).toEqual(['a', 'b']);
  const mixed = [...items, { id: 'placed', sectionId: 'flow', position: { x: 12, y: 10 }, storyId: 's' }];
  expect(fitDependencies(mixed, order, boxes.slice(0, 1))).toEqual(['b', 'placed']);
});
it('checks content even if an external edit kept the old timestamp', async () => {
  const file = createCollectionFile({ id: 'demo', name: 'One' });
  expect(await canvasRevision({ ...file, name: 'Two' })).not.toBe(await canvasRevision(file));
});
it('rejects extra flags, duplicate targets and oversized commands', () => {
  for (const bad of [
    { action: 'pan', direction: 'right', x: 1 },
    { action: 'fit', itemId: 'a', sectionId: 'b' },
    { action: 'fit', selector: 'body' },
    { action: 'zoom', scale: 1, step: 'in' },
    { action: 'zoom', scale: 4.1 },
    { action: 'zoom' },
    { action: 'select', itemIds: 'a,a' },
    { action: 'select', itemIds: '1,2,3,4,5,6,7,8,9' },
    { action: 'discussion', mode: 'close' },
    { action: 'plan-layout', view: 'rows', itemIds: 'a' },
  ]) {
    expect(canvasCommand.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  }
});
it('keeps the largest layout reply below the broker limit and checks exact acknowledgements', () => {
  const id = 'a'.repeat(100);
  const selection = ['x'.repeat(87), '1', '2', '3', '4', '5', '6', id];
  const command = canvasCommand.parse({
    action: 'plan-layout',
    itemIds: selection.join(','),
    view: 'columns',
    placement: 'below',
    revision,
  });
  const state = {
    revision,
    selection,
    selectionCount: 8,
    primary: id,
    threadId: id,
    discussion: 'sidebar',
    sidebar: true,
    sidebarVisible: true,
    pinsVisible: true,
    center: { x: -1.7976931348623157e308, y: -1.7976931348623157e308 },
    zoom: 1 / 7,
    affectedNeighbors: [],
    positions: selection.map((itemId) => ({ itemId, position: { x: -1000000, y: -1000000 } })),
  };
  const canvas = { command, state };
  const ack = {
    id: 'a'.repeat(36),
    ok: true,
    visible: true,
    storyId: 'colab-collection-' + id + '--collection',
    collectionId: id,
    canvas,
  };
  expect(JSON.stringify(ack).length).toBeLessThan(2048);
  expect(readCanvasAck(canvas, command, revision)).toBeTruthy();
  expect(readCanvasAck(canvas, { action: 'state' })).toBeUndefined();
  expect(readCanvasAck(canvas, command, 'changed')).toBeUndefined();
  expect(readCanvasAck({ ...canvas, state: { ...state, primary: 'other' } }, command)).toBeUndefined();
  expect(readCanvasAck({ ...canvas, state: { ...state, positions: [] } }, command)).toBeUndefined();
});
it('distinguishes an open pin from the optional list and rejects hidden panel confirmations', () => {
  const command = { action: 'discussion' as const, threadId: 'pin', mode: 'open' as const };
  const state = {
    revision,
    selection: [],
    selectionCount: 0,
    primary: null,
    threadId: 'pin',
    discussion: 'pin',
    sidebar: false,
    sidebarVisible: false,
    pinsVisible: true,
    center: { x: 0, y: 0 },
    zoom: 1,
  };
  expect(readCanvasAck({ command, state }, command)).toBeTruthy();
  expect(readCanvasAck({ command, state: { ...state, pinsVisible: false } }, command)).toBeUndefined();
  for (const discussion of [null, 'sidebar'])
    expect(readCanvasAck({ command, state: { ...state, discussion } }, command)).toBeUndefined();
  const close = { action: 'sidebar' as const, mode: 'close' as const };
  expect(readCanvasAck({ command: close, state }, close)).toBeTruthy();
  expect(readCanvasAck({ command: close, state: { ...state, sidebarVisible: true } }, close)).toBeUndefined();
});
it('accepts a thread without a pin in a sidebar that is otherwise closed', () => {
  const command = { action: 'discussion' as const, threadId: 'general', mode: 'open' as const };
  const state = {
    revision,
    selection: [],
    selectionCount: 0,
    primary: null,
    threadId: 'general',
    discussion: 'sidebar',
    sidebar: false,
    sidebarVisible: true,
    pinsVisible: true,
    center: { x: 0, y: 0 },
    zoom: 1,
  };
  expect(readCanvasAck({ command, state }, command)).toBeTruthy();
  expect(readCanvasAck({ command, state: { ...state, sidebarVisible: false } }, command)).toBeUndefined();
});

it('withholds positions and rejects mismatched layout replies on the public toolset', async () => {
  const send = vi.fn();
  const { canvas } = createGuideToolset(send).methods;
  const ctx = {
    transport: 'cli' as const,
    origin: 'http://127.0.0.1:7372',
    getService: () => {
      throw Error();
    },
  };
  const command = {
    action: 'plan-layout' as const,
    revision,
    itemIds: 'a,b',
    placement: 'below' as const,
    view: 'columns' as const,
  };
  const input = { collectionId: 'demo', ...command };
  const reply = {
    ok: true,
    visible: true,
    collectionId: 'demo',
    storyId: 'colab-collection-demo--collection',
    canvas: {
      command,
      state: {
        revision,
        selection: [],
        selectionCount: 0,
        primary: null,
        threadId: null,
        discussion: null,
        sidebar: false,
        sidebarVisible: false,
        pinsVisible: false,
        center: { x: 0, y: 0 },
        zoom: 1,
        affectedNeighbors: ['outside'],
      },
    },
  };
  try {
    vi.stubEnv('COLAB_GUIDANCE', '1');
    send.mockResolvedValue(JSON.stringify(reply));
    const result = await canvas.handler(input, ctx);
    expect(result).toMatchObject({
      ok: false,
      data: { confirmed: false, reason: 'layout conflict', state: { affectedNeighbors: ['outside'] } },
    });
    expect(result).not.toHaveProperty('data.state.positions');
    for (const mismatch of [{ collectionId: 'other' }, { storyId: 'other' }]) {
      send.mockResolvedValue(JSON.stringify({ ...reply, ...mismatch }));
      expect(await canvas.handler(input, ctx)).toMatchObject({ ok: false, data: { reason: 'not confirmed' } });
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps canvas on the opted-in attached CLI only', async () => {
  const send = vi.fn();
  const { canvas } = createGuideToolset(send).methods;
  const ctx = {
    origin: 'http://127.0.0.1:7372',
    getService: () => {
      throw Error();
    },
  };
  const args = { collectionId: 'demo', action: 'state' as const };
  try {
    vi.stubEnv('COLAB_GUIDANCE', '1');
    for (const transport of ['sdk', 'mcp'] as const)
      expect(await canvas.handler(args, { ...ctx, transport })).toMatchObject({ ok: false });
    vi.stubEnv('COLAB_GUIDANCE', '');
    expect(await canvas.handler(args, { ...ctx, transport: 'cli' })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
