import { defineToolset, registerToolset, type ToolsetCtx } from 'storybook/open-service';
import * as v from 'valibot';
import { z } from 'zod';

import { collectionStoryId } from '../collection-entry';
import { COLLECTION_ID_PATTERN, MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH } from '../collection-file';
import { canvasCommand, readCanvasAck } from './canvas-command';
import { requestGuide } from './client';

const key = z
  .string()
  .max(250)
  .regex(/^[\w-]+$/);
const width = z.number().int().min(MIN_VIEWPORT_WIDTH).max(MAX_VIEWPORT_WIDTH);
const heading = z
  .string()
  .max(160)
  .refine((s) => !!s.trim() && !/\p{Cc}/u.test(s));
const elementId = z
  .string()
  .max(100)
  .regex(/^[A-Za-z][\w-]*$/);
const anchor = z.union([z.tuple([z.literal('heading'), heading]), z.tuple([z.literal('id'), elementId])]);

/*
 * What the CLI takes and returns, in valibot: Storybook renders a toolset's arguments in
 * `storybook tools <toolset> --help` only from valibot schemas (Storybook 11.0), so with zod every
 * command showed "this schema could not be rendered". The broker's replies are still read with zod.
 */
const noControl = (s: string) => !/\p{Cc}/u.test(s);
const keyArg = (description: string, max = 250) =>
  v.pipe(v.string(), v.maxLength(max), v.regex(/^[\w-]+$/), v.description(description));
const collectionIdArg = v.pipe(
  v.string(),
  v.maxLength(100),
  v.regex(COLLECTION_ID_PATTERN),
  v.description('The exact collection ID, e.g. "design-review".'),
);
const widthArg = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(MIN_VIEWPORT_WIDTH),
  v.maxValue(MAX_VIEWPORT_WIDTH),
  v.description('The exact rendered frame width in CSS pixels.'),
);
const anchorKindArg = v.pipe(
  v.picklist(['heading', 'id']),
  v.description('"heading" (anchor is an exact heading) or "id" (anchor is a stable HTML ID), not a selector.'),
);
const anchorOptions = {
  anchorKind: v.optional(anchorKindArg),
  anchor: v.optional(v.pipe(v.string(), v.maxLength(160), v.description('The exact heading text or HTML ID.'))),
};
const outputKey = v.optional(v.pipe(v.string(), v.maxLength(250), v.regex(/^[\w-]+$/)));
const output = v.strictObject({
  confirmed: v.boolean(),
  pinId: outputKey,
  staged: v.optional(v.boolean()),
  storyId: outputKey,
  collectionId: outputKey,
  itemId: outputKey,
  viewport: v.optional(v.pipe(v.number(), v.integer(), v.minValue(MIN_VIEWPORT_WIDTH), v.maxValue(MAX_VIEWPORT_WIDTH))),
  reason: v.optional(v.string()),
});
const ack = z.object({
  ok: z.literal(true),
  staged: z.literal(true).optional(),
  stop: z.strictObject({ pinId: key, itemId: key }).optional(),
  visible: z.literal(true),
  storyId: key,
  collectionId: key.optional(),
  frame: z.object({ itemId: key, width }).optional(),
  anchor: anchor.optional(),
});
const reasons = new Set([
  'unsupported manager',
  'pins hidden',
  'unsafe view',
  'layout changed',
  'layout conflict',
  'interrupted',
  'unmeasured',
  'no visible tab',
  'ambiguous tabs',
  'invalid target',
  'wrong viewport',
  'not found',
  'ambiguous',
  'busy',
  'tabs changed',
  'timeout',
  'expired',
  'frame unavailable',
  'stale tab',
  'navigation changed',
  'not visible',
  'not confirmed',
]);

function readAnchor(data: { anchorKind?: 'heading' | 'id'; anchor?: string }) {
  if (data.anchorKind === undefined && data.anchor === undefined) return undefined;
  return anchor.parse([data.anchorKind, data.anchor]);
}

function loopbackPort(ctx: Pick<ToolsetCtx, 'transport' | 'origin'>) {
  if (process.env.COLAB_GUIDANCE !== '1' || ctx.transport !== 'cli' || !ctx.origin) return undefined;
  // The exact origin comes from the attached Storybook instance, never from command arguments.
  // Disallow credentials, subpaths, alternate loopback aliases, and Storybooks bound remotely.
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(ctx.origin)?.[1];
  return port && Number(port) <= 65535 ? port : undefined;
}

function failure(reason: string) {
  return {
    ok: false as const,
    data: { confirmed: false, reason },
    markdown: `Local Storybook guidance did not complete: ${reason}.`,
  };
}

type Expected = {
  storyId: string;
  collectionId?: string;
  itemId?: string;
  viewport?: number;
  anchor?: z.infer<typeof anchor>;
  pins?: string[];
  exact?: string;
  staged?: boolean;
};

export function createGuideToolset(send: typeof requestGuide = requestGuide) {
  async function invoke(ctx: ToolsetCtx, args: string[], expected: Expected) {
    const port = loopbackPort(ctx);
    if (!port) return failure('requires an opted-in attached loopback CLI');
    let reply: unknown;
    try {
      reply = JSON.parse(await send(port, args));
    } catch {
      return failure('broker unavailable');
    }
    const parsed = ack.safeParse(reply);
    if (!parsed.success) {
      const parsedError = z.object({ ok: z.literal(false), error: z.string() }).safeParse(reply);
      return failure(
        parsedError.success && reasons.has(parsedError.data.error) ? parsedError.data.error : 'not confirmed',
      );
    }
    const data = parsed.data;
    if (
      data.storyId !== expected.storyId ||
      data.staged !== expected.staged ||
      (expected.pins
        ? !data.stop ||
          !expected.pins.includes(data.stop.pinId) ||
          (expected.exact && expected.exact !== data.stop.pinId)
        : !!data.stop) ||
      data.collectionId !== expected.collectionId ||
      data.frame?.itemId !== expected.itemId ||
      data.frame?.width !== expected.viewport ||
      data.anchor?.[0] !== expected.anchor?.[0] ||
      data.anchor?.[1] !== expected.anchor?.[1]
    )
      return failure('not confirmed');

    const { storyId, collectionId, itemId, viewport } = expected;
    if (data.stop)
      return {
        ok: true as const,
        data: { confirmed: true, storyId, collectionId, ...data.stop },
        markdown: 'Confirmed the visible pin, with its thread open.',
      };
    if (data.staged)
      return {
        ok: true as const,
        data: { confirmed: true, storyId, collectionId, itemId, viewport, staged: true },
        markdown: 'Draft ready for review. Nothing posted.',
      };
    return {
      ok: true as const,
      data: { confirmed: true, storyId, collectionId, itemId, viewport },
      markdown: 'Confirmed in the visible Storybook manager.',
    };
  }

  return defineToolset({
    id: 'colab-guide',
    description: 'Guide one visible local Storybook manager without stealing input focus.',
    methods: {
      canvas: {
        title: 'Control the visible collection canvas',
        description:
          'Read state, fit a section, item, selection or collection, pan, zoom, select items, show or hide pins, open or close the sidebar or a discussion, or plan a measured layout without saving it.',
        requiresDevServer: true,
        input: v.strictObject({
          collectionId: collectionIdArg,
          action: v.pipe(
            v.picklist(['state', 'fit', 'pan', 'zoom', 'select', 'sidebar', 'pins', 'discussion', 'plan-layout']),
            v.description(
              'One action on the active collection. Zoom needs either step or scale. Plan-layout needs itemIds, view, placement and revision.',
            ),
          ),
          itemId: v.optional(keyArg('Fit this frame.', 100)),
          sectionId: v.optional(keyArg('Fit this section.', 100)),
          selection: v.optional(v.pipe(v.boolean(), v.description('Fit the current selection.'))),
          zoomOut: v.optional(
            v.pipe(v.boolean(), v.description('Cap fit at the lower of 100% and the next zoom level down.')),
          ),
          direction: v.optional(
            v.pipe(v.picklist(['left', 'right', 'up', 'down']), v.description('Pan in this direction.')),
          ),
          large: v.optional(v.pipe(v.boolean(), v.description('Pan 200 instead of 50 screen pixels.'))),
          scale: v.optional(
            v.pipe(v.number(), v.minValue(0.1), v.maxValue(4), v.description('Absolute zoom from 0.1 to 4.')),
          ),
          step: v.optional(v.pipe(v.picklist(['in', 'out']), v.description('Move one zoom level.'))),
          itemIds: v.optional(
            v.pipe(v.string(), v.maxLength(200), v.description('Up to 8 exact item IDs in order, comma-separated.')),
          ),
          threadId: v.optional(keyArg('Exact discussion ID.', 100)),
          mode: v.optional(
            v.pipe(
              v.picklist(['open', 'close', 'show', 'hide']),
              v.description('Open or close the list or discussion, show or hide pins.'),
            ),
          ),
          view: v.optional(
            v.pipe(v.picklist(['grid', 'rows', 'columns']), v.description('Plan a scoped arrangement.')),
          ),
          placement: v.optional(
            v.pipe(
              v.picklist(['here', 'below', 'right']),
              v.description('Start at the group origin, below or right of the collection.'),
            ),
          ),
          revision: v.optional(
            v.pipe(v.string(), v.description('Revision from canvas state, required for plan-layout.')),
          ),
        }),
        output: v.strictObject({
          confirmed: v.boolean(),
          reason: v.optional(v.string()),
          collectionId: outputKey,
          state: v.optional(
            v.strictObject({
              revision: v.string(),
              zoom: v.number(),
              center: v.strictObject({ x: v.number(), y: v.number() }),
              selection: v.pipe(
                v.array(v.string()),
                v.description(
                  'Use only if its length equals selectionCount. Omitted IDs beyond eight items or 200 characters yield an empty list.',
                ),
              ),
              selectionCount: v.number(),
              primary: v.nullable(v.string()),
              sidebar: v.pipe(
                v.boolean(),
                v.description('Whether the list is open, including while Storybook chrome is hidden.'),
              ),
              sidebarVisible: v.boolean(),
              pinsVisible: v.pipe(
                v.boolean(),
                v.description(
                  'Global canvas markers. A guide can highlight one tour stop while global markers are off.',
                ),
              ),
              threadId: v.pipe(
                v.nullable(v.string()),
                v.description('The open thread, even when its popup is offscreen.'),
              ),
              discussion: v.pipe(
                v.nullable(v.picklist(['sidebar', 'pin'])),
                v.description('Visible presentation of the open thread, or null when hidden or closed.'),
              ),
              clipped: v.optional(v.boolean()),
              affectedNeighbors: v.optional(v.array(v.string())),
              positions: v.optional(
                v.array(
                  v.strictObject({ itemId: v.string(), position: v.strictObject({ x: v.number(), y: v.number() }) }),
                ),
              ),
            }),
          ),
        }),
        async handler({ collectionId, ...args }, ctx) {
          const port = loopbackPort(ctx);
          if (!port) return failure('requires an opted-in attached loopback CLI');
          const cmd = canvasCommand.safeParse(args);
          if (!cmd.success) return failure('invalid target');
          try {
            const reply = JSON.parse(await send(port, ['canvas', collectionId, JSON.stringify(cmd.data)]));
            if (reply?.ok === false && reasons.has(reply.error)) return failure(reply.error);
            const result = readCanvasAck(reply?.canvas, cmd.data);
            if (
              !result ||
              reply.ok !== true ||
              reply.visible !== true ||
              reply.collectionId !== collectionId ||
              reply.storyId !== collectionStoryId(collectionId)
            )
              return failure('not confirmed');
            if (result.state.affectedNeighbors?.length) {
              const reason = 'layout conflict';
              return {
                ok: false as const,
                data: { confirmed: false, collectionId, reason, state: result.state },
                markdown: 'Would affect other frames: ' + result.state.affectedNeighbors.join(', '),
              };
            }
            return {
              ok: true as const,
              data: { confirmed: true, collectionId, state: result.state },
              markdown: JSON.stringify(result.state),
            };
          } catch {
            return failure('broker unavailable');
          }
        },
      },
      tour: {
        title: 'Show a pinned comment and open its thread',
        description:
          'Move the canvas to a comment pin and open its thread there, for the person to read. Use an ordered comma-separated list of element pin IDs. Relative moves skip resolved pins. Show a specific pin to start, then move next or previous in that same order.',
        requiresDevServer: true,
        input: v.strictObject({
          collectionId: collectionIdArg,
          pinIds: v.pipe(
            v.string(),
            v.minLength(1),
            v.maxLength(650),
            v.description('The tour: up to 20 element pin IDs, comma-separated, in order.'),
          ),
          action: v.pipe(
            v.picklist(['show', 'next', 'previous']),
            v.description('"show" one pin (give pinId), or move to the "next" or "previous" open pin.'),
          ),
          openDiscussion: v.optional(
            v.pipe(
              v.boolean(),
              v.description('Show and next already open the full discussion. Accepts true for compatibility.'),
            ),
          ),
          pinId: v.optional(keyArg('With action "show": the pin to show, one of pinIds.', 100)),
        }),
        output,
        handler({ collectionId, pinIds, action, pinId, openDiscussion }, ctx) {
          const pins: string[] = pinIds.split(',');
          if (
            (openDiscussion && action === 'previous') ||
            pins.length > 20 ||
            pins.some((id) => !key.max(100).safeParse(id).success) ||
            new Set(pins).size !== pins.length ||
            (action === 'show' ? !pinId || !pins.includes(pinId) : pinId !== undefined)
          )
            return failure('invalid target');
          return invoke(ctx, ['tour', collectionId, openDiscussion ? action + '-open' : action, pinIds, pinId ?? ''], {
            storyId: collectionStoryId(collectionId),
            collectionId,
            pins,
            exact: pinId,
          });
        },
      },
      draftPin: {
        title: 'Prepare an agent pin for review',
        description: 'Stage one short, unsent note on a specific heading or HTML ID. Only a person can submit it.',
        requiresDevServer: true,
        input: v.strictObject({
          collectionId: collectionIdArg,
          itemId: keyArg('The exact frame item ID.'),
          viewport: widthArg,
          anchorKind: anchorKindArg,
          anchor: v.pipe(
            v.string(),
            v.maxLength(160),
            v.check((s) => !!s.trim() && noControl(s)),
            v.description('The exact heading text or HTML ID.'),
          ),
          caption: v.pipe(
            v.string(),
            v.trim(),
            v.minLength(1),
            v.maxLength(180),
            v.check(noControl),
            v.description('The note, at most 180 characters. It is staged, not posted.'),
          ),
        }),
        output,
        handler({ collectionId, itemId, viewport, anchorKind, anchor, caption }, ctx) {
          const a = readAnchor({ anchorKind, anchor })!;
          return invoke(ctx, ['draft', collectionId, itemId, String(viewport), ...a, caption], {
            collectionId,
            storyId: collectionStoryId(collectionId),
            itemId,
            viewport,
            anchor: a,
            staged: true,
          });
        },
      },
      showStory: {
        title: 'Show an indexed story',
        description: 'Open an exact story ID; optionally scroll to and briefly outline an exact heading or HTML ID.',
        requiresDevServer: true,
        input: v.strictObject({
          storyId: keyArg('The exact story ID, e.g. "example-button--primary".'),
          ...anchorOptions,
        }),
        output,
        handler(data, ctx) {
          const a = readAnchor(data);
          return invoke(ctx, ['story', data.storyId, ...(a ?? [])], { storyId: data.storyId, anchor: a });
        },
      },
      showCollection: {
        title: 'Show an indexed CoLab collection',
        description:
          'Open an exact collection ID; optionally scroll to and briefly outline an anchor in its exact frame.',
        requiresDevServer: true,
        input: v.strictObject({
          collectionId: collectionIdArg,
          itemId: v.optional(keyArg('The exact frame item ID.')),
          viewport: v.optional(widthArg),
          ...anchorOptions,
        }),
        output,
        handler(data, ctx) {
          const { collectionId, itemId, viewport } = data;
          const a = readAnchor(data);
          if ([itemId, viewport, a].some((x) => x !== undefined) && (!itemId || viewport === undefined || !a)) {
            return failure('a frame target requires itemId, viewport, anchorKind and anchor');
          }
          const target = a && itemId ? [itemId, String(viewport), ...a] : [];
          return invoke(ctx, ['collection', collectionId, ...target], {
            storyId: collectionStoryId(collectionId),
            collectionId,
            itemId,
            viewport,
            anchor: a,
          });
        },
      },
    },
  });
}

export function registerGuideToolset() {
  registerToolset(createGuideToolset());
}
