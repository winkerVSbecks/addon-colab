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

import { ADDON_ID } from '../constants';
import { FrameComments } from '../collection-page/comments/FrameComments';
import { storyDocument } from '../collection-page/comments/story-dom';
import { isTyping } from '../collection-page/comments/use-threads';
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
  // and can be changed or turned off in its settings.
  useEffect(() => {
    void api.setAddonShortcut(ADDON_ID, {
      label: 'Comment on the story',
      defaultShortcut: SHORTCUT,
      actionName: SHORTCUT_ACTION,
      showInMenu: false,
      action: commenting.toggle,
    });
  }, [api, commenting]);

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

  if (!storyId || (!picking && !draft)) return null;
  return <StoryLayer key={storyId} storyId={storyId} {...props} />;
}

function StoryLayer({ storyId, commenting, threads, rendered, getIframe }: HostProps & { storyId: string }) {
  const api = useStorybookApi();
  const { picking, draft, destination, saving, error } = useCommenting(commenting);
  const [cover, setCover] = useState<HTMLElement | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => rendered.subscribe(refresh), [rendered]);
  const iframe = getIframe();
  const box = useIframeBox(iframe, cover);
  const actions = useMemo(() => commenting.actionsFor(storyId), [commenting, storyId]);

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
