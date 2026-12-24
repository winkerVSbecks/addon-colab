import { MAX_POSITION, type CollectionFile } from '../collection-file';
import {
  KEY_PAN,
  KEY_PAN_LARGE,
  SECTION_GAP,
  arrangePositions,
  arrangementOf,
  autoPositions,
  boundsOf,
  fitViewport,
  focusViewport,
  intersects,
  panBy,
  sectionBoxes,
  stepZoom,
  zoomAt,
  type Rect,
  type Size,
  type Viewport,
} from '../collection-page/canvas/canvas-geometry';
import type { CanvasCommand } from './canvas-command';

// An external edit need not change updatedAt. Both ends digest the parsed collection.
export async function canvasRevision(collection: CollectionFile) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(collection)));
  return Array.from(new Uint8Array(hash, 0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export type CanvasBox = Rect & { id: string; sectionId?: string };
type Fit = Extract<CanvasCommand, { action: 'fit' }>;
type Layout = Extract<CanvasCommand, { action: 'plan-layout' }>;

export function fitTarget(cmd: Fit, boxes: CanvasBox[], selection: string[]) {
  const whole = !cmd.itemId && !cmd.sectionId && !cmd.selection;
  const members = boxes.filter(
    (b) =>
      whole ||
      b.id === cmd.itemId ||
      (cmd.sectionId && b.sectionId === cmd.sectionId) ||
      (cmd.selection && selection.includes(b.id)),
  );
  if (!members.length || (cmd.selection && members.length !== selection.length)) throw Error('not found');
  const sections = whole || cmd.sectionId ? sectionBoxes(members) : new Map<string, Rect>();
  const bounds = boundsOf([...members, ...sections.values()])!;
  return { members, sections, bounds, whole };
}

// autoPositions inserts mixed sections first, then whole sections, then loose rows.
// Only a mixed section uses the size of its entire block to find a free place.
export function fitDependencies(
  items: CollectionFile['items'],
  automatic: ReadonlyMap<string, unknown>,
  targets: CanvasBox[],
) {
  const wanted = new Set(targets.map((t) => t.id));
  const order = [...automatic.keys()];
  const last = order.findLastIndex((id) => wanted.has(id));
  if (last < 0 || wanted.size === items.length) return [];
  const required = new Set(order.slice(0, last + 1));
  const placedSections = new Set(items.filter((i) => i.position).map((i) => i.sectionId));
  const sectionId = items.find((i) => i.id === order[last])?.sectionId;
  return items
    .filter(
      (i) =>
        !wanted.has(i.id) &&
        (i.position ||
          required.has(i.id) ||
          (!!sectionId && placedSections.has(sectionId) && i.sectionId === sectionId)),
    )
    .map((i) => i.id);
}

export function cameraMove(
  cmd: Extract<CanvasCommand, { action: 'pan' | 'zoom' | 'fit' }>,
  view: Viewport,
  area: Size,
  target?: ReturnType<typeof fitTarget>,
) {
  if (cmd.action === 'zoom')
    return zoomAt(
      view,
      { x: area.width / 2, y: area.height / 2 },
      cmd.scale ?? stepZoom(view.zoom, cmd.step === 'in' ? 1 : -1),
    );
  if (cmd.action === 'pan') {
    const d = cmd.large ? KEY_PAN_LARGE : KEY_PAN;
    const [x, y] = { left: [d, 0], right: [-d, 0], up: [0, d], down: [0, -d] }[cmd.direction];
    return panBy(view, x!, y!);
  }
  const maxZoom = cmd.zoomOut ? Math.min(1, stepZoom(view.zoom, -1)) : 1;
  return (target!.whole ? fitViewport : focusViewport)(target!.bounds, area, { maxZoom });
}

// Simulate exactly the automatic placement that will follow set_story_positions.
// Never freeze an unrelated frame at a made-up position to hide a layout shift.
export function planLayout(cmd: Layout, collection: Pick<CollectionFile, 'items' | 'view'>, boxes: CanvasBox[]) {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const selected = cmd.itemIds.split(',').map((id) => {
    const size = byId.get(id);
    if (!size) throw Error('not found');
    return { id, size };
  });
  const here = boundsOf(selected.map((s) => s.size))!;
  const all = boundsOf([...boxes, ...sectionBoxes(boxes).values()])!;
  const origin = {
    x: cmd.placement === 'right' ? all.x + all.width + SECTION_GAP : here.x,
    y: cmd.placement === 'below' ? all.y + all.height + SECTION_GAP : here.y,
  };
  const positions = arrangePositions(selected, cmd.view, { origin });
  const automatic = autoPositions(
    collection.items.map(({ id, position, sectionId }) => {
      // autoPositions spreads size after position. Old box coordinates would mask the proposed move.
      const { width, height } = byId.get(id)!;
      return { id, size: { width, height }, sectionId, position: positions.get(id) ?? position };
    }),
    arrangementOf(collection.view),
  );
  const affected = new Set<string>();
  const next = boxes.map((b) => {
    const inferred = automatic.get(b.id);
    if (inferred && (inferred.x !== b.x || inferred.y !== b.y)) affected.add(b.id);
    return { ...b, ...positions.get(b.id) };
  });
  const sections = sectionBoxes(next);
  const movedSections = new Set(selected.map((s) => s.size.sectionId));
  const conflict = (id: string) => {
    if (!positions.has(id)) affected.add(id);
  };
  const conflictSection = (id: string) => {
    for (const b of next) if (b.sectionId === id) conflict(b.id);
  };
  for (const b of next) {
    if (positions.has(b.id)) {
      if (Math.max(Math.abs(b.x), Math.abs(b.y)) > MAX_POSITION) throw Error('layout conflict');
      for (const other of next) if (other !== b && intersects(b, other)) conflict(other.id);
    }
    for (const [id, rect] of sections) {
      if (id !== b.sectionId && (positions.has(b.id) || movedSections.has(id)) && intersects(rect, b)) {
        conflict(b.id);
        if (!movedSections.has(id)) conflictSection(id);
        if (positions.has(b.id) && movedSections.has(id)) throw Error('layout conflict');
      }
    }
  }
  for (const [id, rect] of sections) {
    if (!movedSections.has(id)) continue;
    for (const [other, box] of sections)
      if (other !== id && intersects(rect, box)) {
        if (movedSections.has(other)) throw Error('layout conflict');
        conflictSection(other);
      }
  }
  const affectedNeighbors = [...affected];
  if (affected.size > 8 || affectedNeighbors.join(',').length > 200) throw Error('layout conflict');
  if (affected.size) return { affectedNeighbors };
  return { affectedNeighbors, positions: [...positions].map(([itemId, position]) => ({ itemId, position })) };
}
