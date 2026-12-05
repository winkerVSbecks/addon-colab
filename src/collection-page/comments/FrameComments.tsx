/**
 * Comments on one story frame, drawn over its body (`StoryFrame`'s `overlay`):
 * - in comment mode, a surface over the whole body that takes the pointer whether the story is
 *   frozen (its iframe takes no pointer events) or live (it does): moving highlights the story
 *   element under the pointer, hit tested inside the iframe's own document (see `story-dom.ts`);
 *   pressing starts a thread on that element, or on the story as a whole where there is none
 *   (Alt: the exact element, not the button or link it is in). The wheel scrolls the nearest box
 *   under the pointer that can scroll that way (an inner list), else the story, else the page;
 * - one pin per open thread on this frame, at its element's top-right corner (or where the story
 *   was pressed), kept up to date as the story renders, scrolls, resizes, reloads or hot-reloads,
 *   and as the frame is scaled, resized or switched to another view. A pin whose element is gone is
 *   shown dashed in the corner (detached); one whose element is scrolled out of the frame, or out
 *   of a scrolling box inside the story, sits at the nearest edge of what hides it, dimmed. On a
 *   live story outside comment mode, pins let presses through to the story under them;
 * - the composer for a new thread, in a non-modal popover next to its pin (`NonModalPopover`), so the
 *   sidebar and the rest of the page stay usable while it is open. Pressing a thread's pin opens
 *   the thread in the sidebar (`ThreadSidebar`); the open thread's pin is marked. When the sidebar
 *   or J/K asks for it (`reveal`; the page fits the story in view) the frame scrolls its element into
 *   view inside the story, and the pin is focused (`data-colab-pin-focused`) and flashes. A thread on
 *   the story as a whole is not marked: the story itself is what is shown.
 * Pins appear once the story has rendered; an unloaded frame shows its count in its header
 * (`ThreadCount`).
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';

import { CommentIcon, UserIcon } from '@storybook/icons';
import { keyframes, styled } from 'storybook/theming/emotion';

import { describeTarget, stackIndexes } from './comment-pins';
import { describeElement, identityFacts, labelFacts, resolveTarget, targetMatch } from './element-target';
import { type Thread, type ThreadMatch, isBareTarget } from '../../collection-file';
import type { FrameStatus } from '../frame/frame-status';
import {
  PIN_SIZE,
  type Point,
  type Rect,
  STACK_STEP,
  clipPinPoint,
  elementPinPoint,
  pageToStory,
  pinBox,
  scrollIntoScroller,
  storyOffset,
  storyPinPoint,
  storyRectToLayer,
} from './frame-geometry';
import {
  type FrameMeasure,
  elementAtStoryPoint,
  elementLayerRect,
  hitStory,
  loadStoryFacts,
  measureFrame,
  scrollAncestors,
  storyClipRect,
  storyDocument,
  storyFacts,
  storyRendered,
  storyRoot,
  visibleLayerRect,
  wheelScroller,
} from './story-dom';
import { type CloseReason, NonModalPopover } from './NonModalPopover';
import { AuthorIcon, Composer, ComposerCard, Muted, authorLabel } from './thread-ui';
import { type Draft, type ThreadState, isTyping } from './use-threads';

/** What frames call back with; one stable object (a ref), so frames only re-render for their own threads. */
export type FrameCommentActions = Pick<
  ThreadState,
  | 'startDraft'
  | 'nudgeDraft'
  | 'setDraftText'
  | 'updateDraftAnchor'
  | 'cancelDraft'
  | 'submitDraft'
  | 'setMode'
  | 'revealed'
  | 'fillTarget'
  | 'reportMatch'
> & {
  /** A pin was pressed: open its thread (in the sidebar). */
  openThread: (threadId: string) => void;
};

export interface FrameCommentsProps {
  itemId: string;
  storyId: string;
  /**
   * The mode this frame shows the story in (its name), when the story is shown in its modes. Threads
   * started here are made on it (`anchor.mode`); `threads` are the ones drawn on this frame.
   */
  frameMode?: string;
  /** The story's short name, for labels: "Button › Primary". */
  storyName: string;
  iframe: HTMLIFrameElement | null;
  status: FrameStatus;
  /**
   * Whether the story is live (takes the pointer). Outside comment mode its thread pins then let
   * presses through to the story under them; they stay focusable, and open from the sidebar.
   */
  live?: boolean;
  /** This frame's threads (open and resolved). */
  threads: readonly Thread[] | undefined;
  mode: boolean;
  /** The draft, when it is on this frame. */
  draft: Draft | null;
  /** The open thread, when it is on this frame. */
  openId: string | null;
  /** A request to bring the open thread's pin into view (its number), when it is on this frame. */
  reveal?: number | null;
  actions: { readonly current: FrameCommentActions | null };
}

type PinState = 'attached' | 'detached' | 'hidden';

interface ShownPin {
  id: string;
  left: number;
  top: number;
  state: PinState;
  /** A detached selector-only pin whose selector matches this many elements (so it is on none). */
  matches?: number;
}

interface HoverBox extends Rect {
  label: string;
  kind: 'element' | 'story';
}

const pulse = keyframes({
  '0%': { boxShadow: '0 0 0 0 rgba(2, 156, 253, 0.7)' },
  '100%': { boxShadow: '0 0 0 14px rgba(2, 156, 253, 0)' },
});

const Layer = styled.div({
  position: 'absolute',
  inset: 0,
  zIndex: 1,
  pointerEvents: 'none',
  '&[data-mode]': { pointerEvents: 'auto', cursor: 'crosshair' },
  '&[data-pass-through] [data-colab-pin]': { pointerEvents: 'none' },
});

/**
 * In comment mode, the frame body as a button: a tab stop ("Comment on Button › Primary") where
 * Enter or Space starts a thread on the story as a whole. The pointer reaches it too (it fills the
 * body under the pins), and a press there goes on to the layer's own hit testing.
 */
const CommentSurface = styled.button(({ theme }) => ({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  margin: 0,
  padding: 0,
  border: 0,
  background: 'transparent',
  appearance: 'none',
  cursor: 'inherit',
  '&:focus': { outline: 'none' },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

const Highlight = styled.div(({ theme }) => ({
  position: 'absolute',
  boxSizing: 'border-box',
  pointerEvents: 'none',
  // As Storybook's highlight feature draws it (`code/core/src/highlight/utils.ts`).
  outline: `2px solid ${theme.color.secondary}`,
  outlineOffset: -1,
  background: `${theme.color.secondary}14`,
  borderRadius: 2,
  '&[data-kind="story"]': { outlineStyle: 'dashed', outlineOffset: -2, background: 'transparent' },
}));

const HighlightLabel = styled.span(({ theme }) => ({
  position: 'absolute',
  left: -1,
  bottom: '100%',
  marginBottom: 3,
  padding: '1px 6px',
  borderRadius: 3,
  whiteSpace: 'nowrap',
  maxWidth: 280,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  color: theme.color.lightest,
  background: theme.color.secondary,
  '[data-label-inside] > &': { bottom: 'auto', top: 0, marginBottom: 0, borderRadius: '0 0 3px 0' },
}));

const PinButton = styled.button(({ theme }) => ({
  position: 'absolute',
  boxSizing: 'border-box',
  width: PIN_SIZE,
  height: PIN_SIZE,
  padding: 0,
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  // A speech bubble whose bottom-left corner is the anchored point.
  borderRadius: '50% 50% 50% 2px',
  border: `2px solid ${theme.background.content}`,
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.25)',
  cursor: 'pointer',
  pointerEvents: 'auto',
  color: theme.color.lightest,
  background: theme.color.secondary,
  fontFamily: theme.typography.fonts.base,
  '&[data-author="agent"]': { background: theme.color.purple },
  '&[data-state="detached"]': { borderStyle: 'dashed', borderColor: theme.color.warning },
  '&[data-state="hidden"]': { opacity: 0.55 },
  '&[data-open]': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: 2, zIndex: 1 },
  '&[data-colab-pin-focused]': { boxShadow: `0 0 0 6px ${theme.color.secondary}40, 0 1px 4px rgba(0, 0, 0, 0.25)` },
  '&[data-flash]': { animation: `${pulse} 0.6s ease-out 2` },
  '@media (prefers-reduced-motion: reduce)': { '&[data-flash]': { animation: 'none' } },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: 2 },
  '& svg': { width: 14, height: 14, display: 'block' },
}));

const ReplyCount = styled.span(({ theme }) => ({
  position: 'absolute',
  top: -6,
  right: -6,
  minWidth: 16,
  height: 16,
  padding: '0 4px',
  boxSizing: 'border-box',
  borderRadius: 8,
  fontSize: 10,
  lineHeight: '16px',
  fontWeight: 700,
  textAlign: 'center',
  color: theme.color.defaultText,
  background: theme.background.content,
  boxShadow: `0 0 0 1px ${theme.appBorderColor}`,
}));

const CountBadge = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 3,
  padding: '0 4px',
  fontSize: theme.typography.size.s1,
  lineHeight: '20px',
  color: theme.textMutedColor,
  fontVariantNumeric: 'tabular-nums',
  '& svg': { width: 12, height: 12 },
}));

/** "1 open thread", "3 open threads". */
function threadCountLabel(count: number): string {
  return count === 1 ? '1 open thread' : `${count} open threads`;
}

/** A frame header's count of open threads on its story; shown whether the story is loaded or not. */
export function ThreadCount({ count }: { count: number }) {
  if (count === 0) return null;
  const label = threadCountLabel(count);
  return (
    <CountBadge role="img" aria-label={label} title={label} data-colab-thread-count={count}>
      <CommentIcon aria-hidden />
      {count}
    </CountBadge>
  );
}

function aboutText(thread: Pick<Thread, 'anchor'>, storyName: string): string {
  const { anchor } = thread;
  if (anchor.type === 'element') return `${describeTarget(anchor.target)} in ${storyName}`;
  return storyName;
}

/** Why a detached pin is shown on its story: several elements match its selector, or none is there. */
function detachedReason(matches: number | undefined): string {
  return matches ? `its selector matches ${matches} elements` : 'its element is gone';
}

function pinLabel(thread: Thread, storyName: string, state: PinState, matches?: number): string {
  const where = state === 'detached' ? ` (${detachedReason(matches)})` : '';
  const replies = thread.replies.length
    ? `, ${thread.replies.length} repl${thread.replies.length === 1 ? 'y' : 'ies'}`
    : '';
  return `Thread by ${authorLabel(thread.author).toLowerCase()} on ${aboutText(thread, storyName)}${where}${replies}`;
}

/** Calls `bump` at most once per animation frame. */
function useFrameThrottle(bump: () => void) {
  const pending = useRef(0);
  useEffect(() => () => cancelAnimationFrame(pending.current), []);
  return useCallback(() => {
    if (pending.current) return;
    pending.current = requestAnimationFrame(() => {
      pending.current = 0;
      bump();
    });
  }, [bump]);
}

/**
 * Re-renders (through `onChange`) whenever what the pins depend on may have moved: the story's DOM
 * (render, state change, hot reload), its scroll position (the document or any scroller in it), its
 * size, a reload of the iframe, and the size of the frame body.
 */
function useStoryChanges(iframe: HTMLIFrameElement | null, layer: HTMLElement | null, onChange: () => void) {
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    if (!iframe) return;
    const onLoad = () => setLoads((n) => n + 1);
    iframe.addEventListener('load', onLoad);
    return () => iframe.removeEventListener('load', onLoad);
  }, [iframe]);

  useEffect(() => {
    const doc = storyDocument(iframe);
    const win = doc?.defaultView;
    if (!doc || !win) return;
    const mutations = new MutationObserver((records) => {
      // Lifting `inert` to hit test (story-dom.ts) is not a change.
      if (records.every((record) => record.attributeName === 'inert')) return;
      onChange();
    });
    mutations.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const sizes = new ResizeObserver(onChange);
    sizes.observe(doc.documentElement);
    const root = storyRoot(doc);
    if (root) sizes.observe(root);
    win.addEventListener('scroll', onChange, { capture: true, passive: true });
    win.addEventListener('resize', onChange);
    onChange();
    return () => {
      mutations.disconnect();
      sizes.disconnect();
      win.removeEventListener('scroll', onChange, { capture: true });
      win.removeEventListener('resize', onChange);
    };
  }, [iframe, loads, onChange]);

  useEffect(() => {
    if (!layer) return;
    const sizes = new ResizeObserver(onChange);
    sizes.observe(layer);
    return () => sizes.disconnect();
  }, [layer, onChange]);
}

/**
 * `C` and Escape in a story that has focus (a live one; a frozen story is inert and never has it) do
 * what they do on the page: toggle and leave comment mode.
 */
function useStoryKeys(iframe: HTMLIFrameElement | null, actions: FrameCommentsProps['actions']) {
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    if (!iframe) return;
    const onLoad = () => setLoads((n) => n + 1);
    iframe.addEventListener('load', onLoad);
    return () => iframe.removeEventListener('load', onLoad);
  }, [iframe]);
  useEffect(() => {
    const doc = storyDocument(iframe);
    if (!doc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event)) return;
      if ((event.key === 'c' || event.key === 'C') && !event.shiftKey) {
        event.preventDefault();
        actions.current?.setMode((on) => !on);
      } else if (event.key === 'Escape') {
        actions.current?.setMode(false);
      }
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [iframe, loads, actions]);
}

interface Placement {
  point: Point;
  /** `hidden`: the element is scrolled out of a box inside the story; the point is on that box's edge. */
  state: PinState;
  /** The element an element anchor resolved to. */
  element?: Element;
  /** That element's rect on the layer, which its pin keeps clear of when it can. */
  rect?: Rect;
  /** For an element anchor: what its target matched, as the agent tools report it. */
  match?: ThreadMatch;
}

/** Where an anchor's pin point is on the layer, or null while the story has not rendered. */
function placeAnchor(anchor: Draft['anchor'], iframe: HTMLIFrameElement | null, layer: HTMLElement): Placement | null {
  const doc = storyDocument(iframe);
  if (!iframe || !doc || !storyRendered(doc)) return null;
  const measure: FrameMeasure = measureFrame(iframe, layer);
  if (anchor.type === 'story') {
    return {
      point: storyPinPoint(
        anchor,
        measure.scroll,
        measure.iframeRect,
        measure.layerRect,
        measure.scale,
        measure.layerScale,
      ),
      state: 'attached',
    };
  }
  const resolved = resolveTarget(storyRoot(doc)!, anchor.target);
  const match = targetMatch(resolved);
  if (resolved.kind === 'detached') return { point: { x: 0, y: PIN_SIZE }, state: 'detached', match };
  const rect = elementLayerRect(resolved.element, measure);
  // An element that takes no space (display: none) has nowhere to be: its thread is detached.
  if (rect.width === 0 && rect.height === 0) return { point: { x: 0, y: PIN_SIZE }, state: 'detached', match };
  const storyClip = storyClipRect(resolved.element);
  const clip =
    storyClip && storyRectToLayer(storyClip, measure.iframeRect, measure.layerRect, measure.scale, measure.layerScale);
  const { point, hidden } = clipPinPoint(elementPinPoint(rect), clip);
  return { point, state: hidden ? 'hidden' : 'attached', element: resolved.element, rect, match };
}

function samePins(a: readonly ShownPin[], b: readonly ShownPin[]): boolean {
  return (
    a.length === b.length &&
    a.every((pin, i) => {
      const other = b[i]!;
      return (
        pin.id === other.id &&
        pin.state === other.state &&
        pin.matches === other.matches &&
        Math.abs(pin.left - other.left) < 0.5 &&
        Math.abs(pin.top - other.top) < 0.5
      );
    })
  );
}

/** The key of the draft's pin among the frame's pins. */
const DRAFT_PIN = '\u0000draft';

export const FrameComments = memo(function FrameComments({
  itemId,
  storyId,
  frameMode,
  storyName: storyOnly,
  iframe,
  status,
  live = false,
  threads,
  mode,
  draft,
  openId,
  reveal = null,
  actions,
}: FrameCommentsProps) {
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const changed = useFrameThrottle(bump);
  const [pins, setPins] = useState<readonly ShownPin[]>([]);
  const [hover, setHover] = useState<HoverBox | null>(null);
  const [composerOpen, setComposerOpen] = useState(true);
  const ready = status.kind === 'ready' && !!iframe;
  // Labels name the mode too: "Button › Themed · dark desktop".
  const storyName = frameMode === undefined ? storyOnly : `${storyOnly} · ${frameMode}`;

  const shown = (threads ?? []).filter(
    (thread) => thread.anchor.type !== 'collection' && (thread.status === 'open' || thread.id === openId),
  );
  // Only frames with pins follow their story's changes (an animated live story changes every frame).
  useStoryChanges(shown.length > 0 || draft ? iframe : null, layer, changed);
  useStoryKeys(iframe, actions);

  // Every pin, measured after each render (the story or the frame may have moved).
  useLayoutEffect(() => {
    if (!layer) return;
    const size = { width: layer.clientWidth, height: layer.clientHeight };
    const placed: { id: string; placement: Placement }[] = [];
    if (ready) {
      for (const thread of shown) {
        if (thread.anchor.type === 'collection') continue;
        const placement = placeAnchor(thread.anchor, iframe, layer);
        if (!placement) continue;
        placed.push({ id: thread.id, placement });
        if (placement.match) actions.current?.reportMatch(thread.id, placement.match);
        // A selector-only target (an agent's) found its element: store what it is, so from now on
        // it is matched as strictly as a pin made here.
        if (placement.element && thread.anchor.type === 'element' && isBareTarget(thread.anchor.target)) {
          const doc = storyDocument(iframe);
          const root = doc && storyRoot(doc);
          if (root) actions.current?.fillTarget(thread.id, identityFacts(placement.element, root));
        }
      }
      if (draft) {
        const placement = placeAnchor(draft.anchor, iframe, layer);
        if (placement) placed.push({ id: DRAFT_PIN, placement });
      }
    }
    const stacks = stackIndexes(placed.map(({ id, placement }) => ({ id, point: placement.point })));
    const next = placed.map(({ id, placement }) => {
      const box = pinBox(placement.point, size, PIN_SIZE, placement.rect);
      const shift = (stacks.get(id) ?? 0) * STACK_STEP;
      return {
        id,
        left: Math.min(box.left + shift, Math.max(0, size.width - PIN_SIZE)),
        top: box.top,
        state:
          placement.state === 'detached'
            ? 'detached'
            : placement.state === 'hidden' || box.hidden
              ? 'hidden'
              : 'attached',
        ...(placement.state === 'detached' && placement.match?.state === 'ambiguous'
          ? { matches: placement.match.matches }
          : {}),
      } satisfies ShownPin;
    });
    setPins((current) => (samePins(current, next) ? current : next));
  });
  void tick;

  // A new draft opens its composer.
  const draftAnchor = draft?.anchor;
  useEffect(() => {
    if (draftAnchor) setComposerOpen(true);
  }, [draftAnchor]);

  // The composer is not modal: a press outside it reaches its target. On a story in comment mode,
  // that layer handles it (a new draft, or a nudge when this one has text: see `startDraft`).
  // Anywhere else (the sidebar, the toolbar), an empty draft is dropped and one with text is kept,
  // with its pin, and its composer closes (press the pin to reopen it). Escape does the same.
  const [draftPin, setDraftPin] = useState<HTMLButtonElement | null>(null);
  const draftText = draft?.text ?? '';
  const closeComposer = useCallback(
    (reason: CloseReason, target?: Element) => {
      if (reason === 'outside' && target?.closest('[data-colab-comment-layer][data-mode]')) return;
      if (draftText.trim()) setComposerOpen(false);
      else actions.current?.cancelDraft();
    },
    [draftText, actions],
  );

  // A press elsewhere while the draft has text (see `startDraft`): its composer comes back with the
  // cursor at the end of the text, and its pin comes into view and flashes.
  const nudges = draft?.nudges ?? 0;
  const [draftFlash, setDraftFlash] = useState(0);
  useEffect(() => {
    if (!nudges || !layer) return;
    setDraftFlash(nudges);
    let frame = 0;
    // After the press is done, so the press doesn't take the focus back.
    const reopen = setTimeout(() => {
      setComposerOpen(true);
      frame = requestAnimationFrame(() => {
        const pin = layer.querySelector('[data-colab-draft-pin]');
        const scroller = layer.closest('[data-colab-collection-scroller]');
        if (pin && scroller) scrollIntoScroller(scroller, pin.getBoundingClientRect(), 24);
        // The popover follows its pin on the next frame (and is hidden while the pin was out of
        // view); a hidden text box can't take the focus, so focus it once it has caught up.
        frame = requestAnimationFrame(() => {
          const box = layer.ownerDocument.querySelector<HTMLTextAreaElement>('[data-colab-composer="thread"]');
          if (box) {
            box.focus();
            box.setSelectionRange(box.value.length, box.value.length);
          }
        });
      });
    }, 50);
    const timer = setTimeout(() => setDraftFlash(0), 1300);
    return () => {
      clearTimeout(reopen);
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [nudges, layer]);

  // Leaving comment mode, or the frame going away, drops the highlight.
  useEffect(() => {
    if (!mode || !ready) setHover(null);
  }, [mode, ready]);

  const describeHit = useCallback(
    (page: Point, exact: boolean) => {
      if (!layer) return null;
      const hit = hitStory(iframe, layer, page, { exact });
      if (!hit) return null;
      const box: HoverBox = hit.element
        ? {
            ...visibleLayerRect(hit.element, hit.measure, layer),
            kind: 'element',
            label: describeTarget({ html: `<${hit.element.tagName.toLowerCase()}>`, ...labelFacts(hit.element) }),
          }
        : { left: 0, top: 0, width: layer.clientWidth, height: layer.clientHeight, kind: 'story', label: storyName };
      return { hit, box };
    },
    [iframe, layer, storyName],
  );

  const hoverFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(hoverFrame.current), []);
  /** Whether an event is on the comment surface itself (not a pin, nor a popover portalled from it). */
  const onSurface = (event: React.SyntheticEvent) => {
    const target = event.target as Element | null;
    return !!layer && !!target && layer.contains(target) && !target.closest('[data-colab-pin], [data-colab-draft-pin]');
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!mode || !ready) return;
    if (!onSurface(event)) {
      cancelAnimationFrame(hoverFrame.current);
      setHover(null);
      return;
    }
    const page = { x: event.clientX, y: event.clientY };
    const exact = event.altKey;
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => setHover(describeHit(page, exact)?.box ?? null));
  };

  // What new threads here are on: this frame's story, in this frame's mode.
  const onFrame = frameMode === undefined ? { itemId } : { itemId, mode: frameMode };

  /** Starts a thread on the story as a whole, from the keyboard. */
  const startStoryThread = () => {
    if (!mode || !ready) return;
    actions.current?.startDraft({ type: 'story', ...onFrame, storyId }, storyName);
  };

  const onClick = (event: React.MouseEvent) => {
    // A click from the keyboard (Enter/Space on the surface, detail 0) is handled on key down.
    if (!mode || !ready || event.button !== 0 || event.detail === 0 || !onSurface(event)) return;
    event.preventDefault();
    const found = describeHit({ x: event.clientX, y: event.clientY }, event.altKey);
    if (!found) return;
    const { hit } = found;
    const act = actions.current;
    if (!act) return;
    if (!hit.element) {
      const offset = hit.storyPoint ? storyOffset(hit.storyPoint, hit.measure.scroll) : undefined;
      act.startDraft({ type: 'story', ...onFrame, storyId, ...offset }, storyName);
      return;
    }
    // Describe the element now: the story may change while anything else loads.
    const facts = storyFacts(storyId);
    const target = describeElement(hit.element, hit.root, facts ?? { storyId, title: storyId, importPath: 'unknown' });
    const anchor = { type: 'element' as const, ...onFrame, target };
    act.startDraft(anchor, `${describeTarget({ html: target.html, ...labelFacts(hit.element) })} in ${storyName}`);
    if (!facts) {
      void loadStoryFacts(storyId).then((loaded) => {
        if (loaded) actions.current?.updateDraftAnchor(anchor, { ...anchor, target: { ...target, ...loaded } });
      });
    }
  };

  // The wheel over the comment surface scrolls what is under the pointer in the story: the nearest
  // box that can scroll that way (an inner list), else the story itself, else (not handled) the page.
  useEffect(() => {
    if (!layer || !mode) return;
    const onWheel = (event: WheelEvent) => {
      const doc = storyDocument(iframe);
      if (!iframe || !doc || event.ctrlKey) return;
      const measure = measureFrame(iframe, layer);
      const scale = measure.scale || 1;
      const point = pageToStory({ x: event.clientX, y: event.clientY }, measure.iframeRect, scale);
      const hit = elementAtStoryPoint(doc, point);
      const scroller = wheelScroller(doc, hit, event.deltaX, event.deltaY);
      if (!scroller) return;
      event.preventDefault();
      scroller.scrollBy({ left: event.deltaX / scale, top: event.deltaY / scale });
    };
    layer.addEventListener('wheel', onWheel, { passive: false });
    return () => layer.removeEventListener('wheel', onWheel);
  }, [layer, mode, iframe]);

  // Bringing the open thread into view, once its pin is placed (the page has fitted its story): the
  // element inside the story (when the story has scrolled it away), then the pin is focused and
  // flashes. The page fits the story again when told (`revealed`), in case it grew as it loaded.
  const [flash, setFlash] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  useEffect(() => {
    if (focused && focused !== openId) setFocused(null);
  }, [focused, openId]);
  useEffect(() => {
    if (reveal === null || !openId || !layer || !ready) return;
    const pin = pins.find((entry) => entry.id === openId);
    if (!pin) return;
    const thread = shown.find((entry) => entry.id === openId);
    const doc = storyDocument(iframe);
    if (pin.state === 'hidden' && thread?.anchor.type === 'element' && doc?.scrollingElement) {
      const resolved = resolveTarget(storyRoot(doc)!, thread.anchor.target);
      if (resolved.kind !== 'detached') {
        // The boxes inside the story first (nearest out), then the story itself.
        for (const box of [...scrollAncestors(resolved.element), doc.scrollingElement]) {
          scrollIntoScroller(box, resolved.element.getBoundingClientRect(), 16);
        }
      }
    }
    const onStory = thread?.anchor.type === 'story';
    setFlash(onStory ? null : openId);
    setFocused(onStory ? null : openId);
    actions.current?.revealed(reveal);
  }, [reveal, openId, layer, ready, pins, shown, iframe, actions]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1300);
    return () => clearTimeout(timer);
  }, [flash]);

  const threadById = new Map(shown.map((thread) => [thread.id, thread]));
  const highlightLabelInside = hover ? hover.top < 20 : false;

  return (
    <Layer
      ref={setLayer}
      data-colab-comment-layer={itemId}
      data-mode={mode && ready ? '' : undefined}
      data-pass-through={live && !mode ? '' : undefined}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        cancelAnimationFrame(hoverFrame.current);
        setHover(null);
      }}
      onClick={onClick}
    >
      {mode && ready && (
        <CommentSurface
          type="button"
          aria-label={`Comment on ${storyName}`}
          data-colab-comment-surface={itemId}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            startStoryThread();
          }}
          onFocus={(event) => {
            if (!layer || !event.currentTarget.matches(':focus-visible')) return;
            setHover({
              left: 0,
              top: 0,
              width: layer.clientWidth,
              height: layer.clientHeight,
              kind: 'story',
              label: storyName,
            });
          }}
          onBlur={() => setHover(null)}
        />
      )}
      {hover && !draft && (
        <Highlight
          data-colab-hover={hover.kind}
          data-kind={hover.kind}
          data-label-inside={highlightLabelInside ? '' : undefined}
          style={{ left: hover.left, top: hover.top, width: hover.width, height: hover.height }}
        >
          <HighlightLabel>{hover.label}</HighlightLabel>
        </Highlight>
      )}
      {pins.map((pin) => {
        const style = { left: pin.left, top: pin.top };
        if (pin.id === DRAFT_PIN) {
          if (!draft) return null;
          return (
            <React.Fragment key={pin.id}>
              <PinButton
                ref={setDraftPin}
                type="button"
                aria-label={`New thread on ${draft.label}`}
                aria-haspopup="dialog"
                aria-expanded={composerOpen}
                data-colab-draft-pin=""
                data-flash={draftFlash ? '' : undefined}
                data-author="user"
                data-state={pin.state}
                style={style}
                onClick={(event) => {
                  event.stopPropagation();
                  setComposerOpen((open) => !open);
                }}
              >
                <UserIcon aria-hidden />
              </PinButton>
              {composerOpen && draftPin && (
                <NonModalPopover
                  anchor={draftPin}
                  ariaLabel="New thread"
                  clip={layer?.closest('[data-colab-collection-scroller]')}
                  onClose={closeComposer}
                >
                  <ComposerCard data-colab-draft="">
                    <Muted title={draft.label}>{draft.label}</Muted>
                    <Composer
                      name="thread"
                      placeholder="Add a comment…"
                      submitLabel="Comment"
                      initial={draft.text}
                      autoFocus
                      onTextChange={(text) => actions.current?.setDraftText(text)}
                      onSubmit={(body) => actions.current?.submitDraft(body) ?? Promise.resolve(false)}
                      onCancel={() => actions.current?.cancelDraft()}
                    />
                  </ComposerCard>
                </NonModalPopover>
              )}
            </React.Fragment>
          );
        }
        const thread = threadById.get(pin.id);
        if (!thread) return null;
        const isOpen = openId === thread.id;
        return (
          <PinButton
            key={pin.id}
            type="button"
            aria-label={pinLabel(thread, storyName, pin.state, pin.matches)}
            aria-pressed={isOpen}
            title={
              pin.state === 'detached'
                ? pin.matches
                  ? `Its selector matches ${pin.matches} elements: shown on its story`
                  : 'Its element is gone: shown on its story'
                : pin.state === 'hidden'
                  ? 'Its element is scrolled out of view'
                  : undefined
            }
            data-colab-pin={thread.id}
            data-author={thread.author}
            data-state={pin.state}
            data-matches={pin.matches}
            data-open={isOpen ? '' : undefined}
            data-colab-pin-focused={isOpen && focused === thread.id ? '' : undefined}
            data-flash={flash === thread.id ? '' : undefined}
            style={style}
            onClick={(event) => {
              event.stopPropagation();
              actions.current?.openThread(thread.id);
            }}
          >
            <AuthorIcon author={thread.author} />
            {thread.replies.length > 0 && <ReplyCount aria-hidden>{thread.replies.length}</ReplyCount>}
          </PinButton>
        );
      })}
    </Layer>
  );
});
