import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { positionSchema } from '../collection-file';
import { MIN_ZOOM, MAX_ZOOM } from '../collection-page/canvas/canvas-geometry';

// Keep the complete reply (command, selection and proposed positions) inside the 2 KiB manager limit.
const id = z
  .string()
  .max(100)
  .regex(/^[\w-]+$/);
const ids = z
  .array(id)
  .max(8)
  .refine((list) => new Set(list).size === list.length && list.join(',').length <= 200);
const itemIds = z
  .string()
  .max(200)
  .refine((s) => ids.safeParse(s.split(',')).success);
const scale = z.number().min(MIN_ZOOM).max(MAX_ZOOM);
const revision = z.string().regex(/^[0-9a-f]{32}$/);
const open = z.enum(['open', 'close']);

// The CLI renders a flat list of flags. Validate combinations again on the private socket.
export const canvasCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('state') }),
  z
    .strictObject({
      action: z.literal('fit'),
      itemId: id.optional(),
      sectionId: id.optional(),
      selection: z.literal(true).optional(),
      zoomOut: z.boolean().optional(),
    })
    .refine((c) => [c.itemId, c.sectionId, c.selection].filter(Boolean).length <= 1),
  z.strictObject({
    action: z.literal('pan'),
    direction: z.enum(['left', 'right', 'up', 'down']),
    large: z.boolean().optional(),
  }),
  z
    .strictObject({ action: z.literal('zoom'), step: z.enum(['in', 'out']).optional(), scale: scale.optional() })
    .refine((c) => !!c.step !== !!c.scale),
  z.strictObject({ action: z.literal('select'), itemIds }),
  z.strictObject({ action: z.literal('sidebar'), mode: open }),
  z.strictObject({ action: z.literal('pins'), mode: z.enum(['show', 'hide']) }),
  z.strictObject({ action: z.literal('discussion'), mode: open, threadId: id }),
  z.strictObject({
    action: z.literal('plan-layout'),
    itemIds,
    view: z.enum(['rows', 'columns', 'grid']),
    placement: z.enum(['here', 'below', 'right']),
    revision,
  }),
]);
export type CanvasCommand = z.infer<typeof canvasCommand>;
export type CanvasRequest = { command: CanvasCommand; revision: string };

const state = z.strictObject({
  revision,
  zoom: scale,
  center: z.strictObject({ x: z.number(), y: z.number() }),
  selection: ids,
  selectionCount: z.number().int().nonnegative(),
  primary: id.nullable(),
  /** The thread list setting: the sidebar shows with comments. A thread without a pin shows it either way. */
  sidebar: z.boolean(),
  sidebarVisible: z.boolean(),
  pinsVisible: z.boolean(),
  threadId: id.nullable(),
  discussion: z.enum(['pin', 'sidebar']).nullable(),
  clipped: z.boolean().optional(),
  affectedNeighbors: ids.optional(),
  positions: z
    .array(z.strictObject({ itemId: id, position: positionSchema }))
    .max(8)
    .optional(),
});
export type CanvasState = z.infer<typeof state>;

export function readCanvasAck(reply: unknown, command: CanvasCommand, expectedRevision?: string) {
  const parsed = z.strictObject({ command: canvasCommand, state }).safeParse(reply);
  if (!parsed.success || !isDeepStrictEqual(parsed.data.command, command)) return;
  const s = parsed.data.state;
  if (
    (expectedRevision && expectedRevision !== s.revision) ||
    (s.selectionCount ? !s.primary : s.primary !== null) ||
    (s.selection.length && (s.selectionCount !== s.selection.length || s.primary !== s.selection.at(-1))) ||
    (s.discussion && !s.threadId) ||
    (s.discussion === 'pin' && !s.pinsVisible) ||
    (s.discussion === 'sidebar' && !s.sidebarVisible) ||
    (command.action === 'fit') !== (s.clipped !== undefined) ||
    (command.action === 'plan-layout') !== !!s.affectedNeighbors ||
    (command.action === 'plan-layout' && !s.affectedNeighbors?.length) !== !!s.positions
  )
    return;
  if (
    command.action === 'plan-layout' &&
    (s.revision !== command.revision ||
      (s.positions && s.positions.map((p) => p.itemId).join(',') !== command.itemIds) ||
      s.affectedNeighbors?.some((id) => command.itemIds.split(',').includes(id)))
  )
    return;
  if (command.action === 'select' && s.selection.join(',') !== command.itemIds) return;
  if (command.action === 'pins' && s.pinsVisible !== (command.mode === 'show')) return;
  if (command.action === 'sidebar' && (command.mode === 'open' ? !s.sidebarVisible : s.sidebar || s.sidebarVisible))
    return;
  if (
    command.action === 'discussion' &&
    (command.mode === 'open' ? s.threadId !== command.threadId || !s.discussion : !!s.threadId)
  )
    return;
  if (command.action === 'zoom' && command.scale && s.zoom !== command.scale) return;
  return parsed.data;
}
