/**
 * Commenting on a story page, on the manager's state: the toolbar's Comment tool and the layer over the story.
 *
 * The layer is the canvas's own (`FrameComments`), so a comment made here has the same target and point as one
 * made there. It lives in the manager, over the preview's iframe, and not in the story's document: the story's
 * layout, styles, events and DOM observers never meet it, its box can be larger than the story, and the layer
 * already measures an iframe at any scale (Storybook's zoom) and size (a toolbar viewport). It is only there
 * while picking or while a draft has a pin on the story.
 */
import React, { useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react';

import { ToggleButton } from 'storybook/internal/components';
import { CommentAddIcon } from '@storybook/icons';
import { useStorybookApi, useStorybookState } from 'storybook/manager-api';
import { styled } from 'storybook/theming/emotion';

import type { AgentInbox } from '../agent-inbox';
import { AgentInboxContext } from '../collection-page/comments/AgentBar';
import { ADDON_ID } from '../constants';
import { FrameComments } from '../collection-page/comments/FrameComments';
import { storyDocument, storyRoot } from '../collection-page/comments/story-dom';
import { measureStoryHeight } from '../collection-page/frame/frame-url';
import { isTyping } from '../collection-page/comments/use-threads';
import { claimAddonShortcut } from './addon-shortcut';
import { CommentDestination } from './CommentDestination';
import type { RenderedStory } from './rendered-story';
import { type StoryCommenting, UNPLACED_ITEM, commentingOf } from './story-commenting';
import { type StoryThreads, viewedStory } from './story-threads';

const SHORTCUT = ['C'];
const SHORTCUT_ACTION = 'comment';

/** The state for the story selected in the manager, which the store hears of a moment later. */
function useCommenting(commenting: StoryCommenting) {
  const { storyId, viewMode, refId } = useStorybookState();
  const state = useSyncExternalStore(commenting.subscribe, commenting.getState);
  return commentingOf(state, viewedStory({ storyId, viewMode, refId }));
}

export function CommentTool({ commenting }: { commenting: StoryCommenting }) {
  const { storyId, picking } = useCommenting(commenting);
  const { shortcuts } = useStorybookState();
  if (!storyId) return null;
  return (
    <ToggleButton
      padding="small"
      variant="ghost"
      ariaLabel="Comment"
      tooltip={picking ? 'Stop commenting' : 'Comment on this story'}
      shortcut={
        (shortcuts as unknown as Record<string, string[] | undefined>)[`${ADDON_ID}-${SHORTCUT_ACTION}`] ?? SHORTCUT
      }
      pressed={picking}
      data-colab-comment-tool=""
      onClick={commenting.toggle}
    >
      <CommentAddIcon />
    </ToggleButton>
  );
}

// Takes no space in the preview's grid, and scrolls with a viewport larger than the preview.
const Cover = styled.div({
  position: 'absolute',
  inset: 0,
  zIndex: 2,
  pointerEvents: 'none',
  '& > div': { position: 'absolute' },
});

/**
 * Under the layer while picking, over the story: the layer's surface comes once the story has rendered (and the
 * iframe is measured), and a press before that would reach the story and take the focus into it. Until the iframe
 * is measured it covers the whole preview.
 */
const KeepOut = styled.div({ pointerEvents: 'auto' });

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the iframe is drawn, from the top left of `cover`. */
function useIframeBox(iframe: HTMLIFrameElement | null, cover: HTMLElement | null): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    if (!iframe || !cover) return;
    const measure = () => {
      const a = iframe.getBoundingClientRect();
      const b = cover.getBoundingClientRect();
      const next = { left: a.left - b.left, top: a.top - b.top, width: a.width, height: a.height };
      setBox((now) =>
        now && now.left === next.left && now.top === next.top && now.width === next.width && now.height === next.height
          ? now
          : next,
      );
    };
    measure();
    // Zoom and viewport both give the iframe another layout size; what is around it moves it.
    const sizes = new ResizeObserver(measure);
    for (let element: Element | null = iframe; element; element = element.parentElement) {
      sizes.observe(element);
      if (element === cover.offsetParent) break;
    }
    return () => sizes.disconnect();
  }, [iframe, cover]);
  return box;
}

interface HostProps {
  commenting: StoryCommenting;
  inbox: AgentInbox;
  threads: Pick<StoryThreads, 'reload'>;
  rendered: RenderedStory;
  getIframe: () => HTMLIFrameElement | null;
}

/** Always mounted, so the shortcut is there with the toolbar hidden. */
export function StoryCommentingHost(props: HostProps) {
  const { commenting } = props;
  const api = useStorybookApi();
  const { storyId, picking, draft } = useCommenting(commenting);

  // Storybook's own shortcuts: they work with the focus in the manager and in the story, never while typing,
  // and can be changed or turned off in its settings. Only while a story is viewed: Storybook takes every key
  // that matches a shortcut, so on a collection page this one would keep C from the canvas's comment mode.
  const commentable = Boolean(storyId);
  useEffect(() => {
    if (!commentable) return;
    return claimAddonShortcut(api, ADDON_ID, {
      label: 'Comment on the story',
      defaultShortcut: SHORTCUT,
      actionName: SHORTCUT_ACTION,
      showInMenu: false,
      action: commenting.toggle,
    });
  }, [api, commenting, commentable]);

  // Escape with the focus in the manager. In the story, the layer listens.
  useEffect(() => {
    if (!picking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || isTyping(event)) return;
      event.preventDefault();
      commenting.setPicking(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [picking, commenting]);

  useStoryKeptOut(picking, commenting, props.getIframe);

  if (!storyId || (!picking && !draft)) return null;
  return (
    <AgentInboxContext.Provider value={props.inbox}>
      <StoryLayer key={storyId} storyId={storyId} {...props} />
    </AgentInboxContext.Provider>
  );
}

/**
 * Whether a point of the story's document (a story anchor's x and y) is within the story's rendered content: above
 * the height a canvas frame gives the story (`measureStoryHeight`) and left of the content's right edge, body
 * padding included. True when that cannot be measured.
 */
export function inStoryContent(doc: Document | null, { x, y }: { x: number; y: number }): boolean {
  const view = doc?.defaultView;
  const root = doc && storyRoot(doc);
  const height = doc && measureStoryHeight(doc);
  if (!doc || !view || !root || !height) return true;
  let right = root.getBoundingClientRect().right;
  for (const child of Array.from(root.children)) right = Math.max(right, child.getBoundingClientRect().right);
  right += view.scrollX + (parseFloat(view.getComputedStyle(doc.body).paddingRight) || 0);
  return x <= right && y <= height;
}

const SURFACE = '[data-colab-story-commenting] [data-colab-comment-surface]';
/** What turns picking on: the toolbar's tool and the panel's New comment. */
const STARTERS = ['[data-colab-comment-tool]', '[data-colab-comments-panel] [data-colab-new-comment]'];
const PANEL_LIST = '[data-colab-comments-panel] [data-colab-thread-list]';

/**
 * While picking, the story gets no keys, as on the canvas, where it is inert. The focus leaves the story for the
 * layer's "Comment on …" button, a tab stop already, so Tab, Enter and the rest act on the layer and Escape and `C`
 * still end picking; Tab and Shift+Tab go round the story. Keys sent to the story before the focus is out (or after
 * a script puts it back) are stopped in the story's window. When picking ends without a comment, the focus goes back
 * to where it was.
 *
 * Moving the focus, not only stopping keys: a story's own listeners can come before ours in its window.
 */
function useStoryKeptOut(picking: boolean, commenting: StoryCommenting, getIframe: HostProps['getIframe']) {
  useEffect(() => {
    const iframe = picking ? getIframe() : null;
    if (!iframe) return;
    const before = document.activeElement;
    const storyBefore = before === iframe ? (storyDocument(iframe)?.activeElement ?? null) : null;

    // Skips the story's content in the tab order (checked in Chrome).
    const tabIndex = iframe.getAttribute('tabindex');
    iframe.setAttribute('tabindex', '-1');

    let frame = 0;
    let tries = 0;
    const leaveStory = () => {
      cancelAnimationFrame(frame);
      if (document.activeElement !== iframe) return;
      const surface = document.querySelector<HTMLElement>(SURFACE);
      if (surface) surface.focus({ preventScroll: true });
      // The layer comes once the story has rendered; until then the keys are stopped below.
      else if (tries++ < 120) frame = requestAnimationFrame(leaveStory);
    };
    const onKey = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      if (event.type === 'keydown' && !event.repeat && !event.isComposing) {
        const plainC = (event.key === 'c' || event.key === 'C') && !event.shiftKey && !event.altKey;
        if (event.key === 'Escape' || (plainC && !event.metaKey && !event.ctrlKey)) commenting.setPicking(false);
      }
      leaveStory();
    };
    let win: Window | null = null;
    const listen = (on: boolean) => {
      const method = on ? 'addEventListener' : 'removeEventListener';
      for (const type of ['keydown', 'keypress', 'keyup'] as const) win?.[method](type, onKey as EventListener, true);
      win?.[method]('focusin', leaveStory, true);
    };
    const attach = () => {
      listen(false);
      win = iframe.contentWindow;
      listen(true);
      leaveStory();
    };
    attach();
    iframe.addEventListener('load', attach);

    // A comment cancelled while picking goes on (Cancel, or Escape in its empty box): its box took the focus with
    // it. Back to the control that started picking, else to the panel's list.
    // By which control, not the element: a toolbar or panel can draw it again.
    const starter = STARTERS.find((selector) => before instanceof HTMLElement && before.closest(selector));
    let draft = commenting.getState().draft;
    let refocus = 0;
    const unsubscribe = commenting.subscribe(() => {
      const { draft: next, picking: still, saved } = commenting.getState();
      const cancelled = draft && !next && still && !saved;
      draft = next;
      if (!cancelled) return;
      cancelAnimationFrame(refocus);
      refocus = requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now && now !== document.body && !now.closest('[data-colab-story-commenting]')) return;
        const target =
          (starter ? document.querySelector<HTMLElement>(starter) : null) ??
          document.querySelector<HTMLElement>(PANEL_LIST);
        target?.focus({ preventScroll: true });
      });
    });

    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(refocus);
      unsubscribe();
      iframe.removeEventListener('load', attach);
      listen(false);
      if (tabIndex === null) iframe.removeAttribute('tabindex');
      else iframe.setAttribute('tabindex', tabIndex);

      // A saved comment puts the focus on its row; a press elsewhere keeps it where it went.
      if (commenting.getState().saved) return;
      const now = document.activeElement;
      if (now && now !== document.body && !now.closest('[data-colab-story-commenting]')) return;
      if (storyBefore?.isConnected && iframe.isConnected) {
        iframe.contentWindow?.focus();
        (storyBefore as HTMLElement).focus?.({ preventScroll: true });
      } else if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [picking, commenting, getIframe]);
}

function StoryLayer({ storyId, commenting, threads, rendered, getIframe }: HostProps & { storyId: string }) {
  const api = useStorybookApi();
  const { picking, draft, destination, saving, error } = useCommenting(commenting);
  const [cover, setCover] = useState<HTMLElement | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => rendered.subscribe(refresh), [rendered]);
  const iframe = getIframe();
  const box = useIframeBox(iframe, cover);
  const actions = useMemo(
    () => commenting.actionsFor(storyId, (point) => inStoryContent(storyDocument(getIframe()), point)),
    [commenting, storyId, getIframe],
  );

  const data = api.getData(storyId);
  const [title, name, importPath] =
    data?.type === 'story' ? [data.title, data.name, data.importPath as string] : [storyId, '', ''];
  const facts = useMemo(() => (importPath ? { storyId, title, importPath } : undefined), [storyId, title, importPath]);

  // A press in the story (while not picking) is a press outside the draft's box, which cannot hear it.
  const doc = draft && !picking ? storyDocument(iframe) : null;
  useEffect(() => {
    if (!doc || !iframe) return;
    const onPress = () => iframe.dispatchEvent(new Event('colab-frame-press', { bubbles: true }));
    doc.addEventListener('pointerdown', onPress, true);
    return () => doc.removeEventListener('pointerdown', onPress, true);
  }, [doc, iframe]);

  return (
    <Cover ref={setCover} data-colab-story-commenting={picking ? 'picking' : 'draft'}>
      {picking && (
        <KeepOut
          data-colab-story-keep-out=""
          style={box ?? { inset: 0 }}
          // The focus stays where it is, as with a press on the layer.
          onMouseDown={(event) => event.preventDefault()}
        />
      )}
      {box && (
        <div style={box}>
          <FrameComments
            itemId={UNPLACED_ITEM}
            storyId={storyId}
            storyName={name ? `${title.split('/').at(-1)} › ${name}` : title}
            iframe={iframe}
            status={rendered.shows(storyId) ? { kind: 'ready' } : { kind: 'loading' }}
            live
            threads={undefined}
            mode={picking}
            draft={draft}
            openId={null}
            actions={actions}
            facts={facts}
            composerBlocked={saving || destination.status !== 'ready'}
            // What is being saved is what the box shows: an edit made now would be dropped when the save lands.
            composerReadOnly={saving}
            composerNote={
              <CommentDestination
                destination={destination}
                saving={saving}
                error={error}
                onChoose={commenting.choose}
                onReload={threads.reload}
              />
            }
          />
        </div>
      )}
    </Cover>
  );
}
