/**
 * Thread state for the collection page: which threads there are (the file's, plus ones just started here
 * that the store has not echoed back yet), commenting, the thread being written (the draft), the thread
 * open from its pin, and the actions, all saved through the collection channel.
 *
 * Commenting is three things that can differ:
 * - `mode`: a press on a story starts a thread instead of reaching the story;
 * - `pinsVisible`: pins are drawn. They come and go with `mode` and the open thread until they are shown
 *   or hidden on their own (`pinPreference`, Shift+C), which leaves the story clickable;
 * - `showing`: the thread sidebar may show (unless it was closed, `thread-list-setting.ts`).
 * Opening a thread turns `mode` on unless pins were shown or hidden on their own. Turning `mode` off, or
 * Escape, ends `showing`, which closes the open thread.
 *
 * One instance lives in `CollectionPage`; frames read it through `FrameComments` (pins, the draft's
 * composer) and the thread sidebar (`ThreadSidebar`) lists `threads`, shows the open one (`openId`)
 * and replies, resolves and reopens. `jump(id)` opens a thread and asks for it to be brought into
 * view (`reveal`): the page scrolls its story into view, then its frame scrolls to the pin and
 * calls `revealed`. Nothing in it knows about frames' DOM; pins resolve their elements in
 * `FrameComments`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Anchor, CollectionFile, TargetIdentityFacts, Thread, ThreadMatch } from '../../collection-file';
import { agentInbox } from '../../agent-inbox';
import { type ChannelLike, requestCollection, saveTimeout } from '../../channel';
import { isCollectionParked } from '../parked';
import { type DraftImage, imageInputs } from './message-images';
import { removeMessage, saveMessage, saveReply, saveThreadStatus } from './thread-actions';

/** A thread being written: what it is about. Its text is kept here so a closed composer keeps it. */
export interface Draft {
  agent?: boolean;
  anchor: Exclude<Anchor, { type: 'collection' }>;
  /** Stable identity even when the exact DOM can enrich the anchor later. */
  initialAnchor?: Draft['anchor'];
  /** Normalized click point on the visible frame. Keeps the draft pin steady while retaining its separate DOM anchor. */
  imagePoint?: { x: number; y: number };
  /** What it is about, in a few words: `button “Delete” in Rows › Keyed`. */
  label: string;
  /** Typed so far. */
  text: string;
  /** Added so far. */
  images?: DraftImage[];
  /**
   * How many times a new thread was refused because this draft has text (a press on another
   * element); its frame answers each by bringing the composer back, focused, and flashing its pin.
   */
  nudges?: number;
  /** Its composer starts closed, behind its pin: a draft come back to, rather than one just started. */
  tucked?: boolean;
}

/** Whether there is anything to lose: text or an image. */
export const hasContent = <D extends Pick<Draft, 'text' | 'images'>>(draft: D | null | undefined): draft is D =>
  !!draft && (!!draft.text.trim() || !!draft.images?.length);

interface UseThreadsOptions {
  collection: CollectionFile;
  channel: ChannelLike;
  onError: (message: string) => void;
  /** Nothing is sent to the channel (a static build): threads can be read, not started or changed. */
  readOnly?: boolean;
  /** The thread sidebar shows with comments, so a thread can be read there while pins are hidden. */
  listShown?: boolean;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether two lists hold the same threads, by identity or, for a store echo, by content. */
function sameThreads(a: readonly Thread[], b: readonly Thread[]): boolean {
  return (
    a.length === b.length && a.every((thread, i) => thread === b[i] || JSON.stringify(thread) === JSON.stringify(b[i]))
  );
}

export function useThreads({ collection, channel, onError, readOnly = false, listShown = true }: UseThreadsOptions) {
  const [mode, setPicking] = useState(false);
  const [showing, setShowing] = useState(false);
  // Whether pins were shown or hidden on their own; undefined while they follow comment mode.
  const [pinPreference, setPinPreference] = useState<boolean | undefined>(undefined);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const pinsVisible = pinPreference ?? (mode || !!openId);
  const pins = useRef({ mode, visible: pinsVisible, preference: pinPreference, listShown });
  pins.current = { mode, visible: pinsVisible, preference: pinPreference, listShown };

  /** Shows or hides pins and nothing else. Hiding them also stops picking, which needs them. */
  const setPinsVisible = useCallback((visible: boolean) => {
    if (!visible) setPicking(false);
    setPinPreference(visible);
  }, []);
  const togglePins = useCallback(() => setPinsVisible(!pins.current.visible), [setPinsVisible]);
  /** Something that needs pins was asked for: they are no longer hidden. */
  const unhidePins = useCallback(() => setPinPreference((now) => (now === false ? undefined : now)), []);

  const setMode = useCallback(
    (next: boolean | ((on: boolean) => boolean)) => {
      const on = typeof next === 'function' ? next(pins.current.mode) : next;
      if (on) unhidePins();
      setPicking(on);
      setShowing(on);
    },
    [unhidePins],
  );
  /**
   * Shows comments for a thread or the sidebar. Comment mode comes on with them, except when pins were
   * shown or hidden on their own: the story then stays as it is.
   */
  const showComments = useCallback(() => {
    if (pins.current.preference === undefined) setPicking(true);
    setShowing(true);
  }, []);
  // A request to bring the open thread into view; `n` tells one request from the next.
  const sequence = useRef(0);
  const [reveal, setReveal] = useState<{ id: string; n: number; active?: () => boolean } | null>(null);
  // Threads started here, shown until the store's change event brings them in the file.
  const [pending, setPending] = useState<readonly Thread[]>([]);
  // What each element thread's target matched where its pin was last placed (`reportMatch`), by thread id.
  const [matches, setMatches] = useState<ReadonlyMap<string, ThreadMatch>>(() => new Map());
  // The thread being re-pinned: the next element picked becomes its target instead of starting a thread.
  const [repinning, setRepinning] = useState<string | null>(null);
  const repinningRef = useRef(repinning);
  repinningRef.current = repinning;
  // `savePin` (below), as of the last render.
  const savePinRef = useRef<(threadId: string, picked: Draft['anchor']) => Promise<void>>(async () => {});

  const threads = useMemo(() => {
    const ids = new Set(collection.threads.map((thread) => thread.id));
    const extra = pending.filter((thread) => !ids.has(thread.id));
    return extra.length ? [...collection.threads, ...extra] : collection.threads;
  }, [collection.threads, pending]);

  useEffect(() => {
    if (pending.length === 0) return;
    const ids = new Set(collection.threads.map((thread) => thread.id));
    if (pending.some((thread) => ids.has(thread.id))) setPending((list) => list.filter((t) => !ids.has(t.id)));
  }, [collection.threads, pending]);

  /**
   * Threads by the item they are anchored to (element and story anchors), in file order. An item's
   * previous array is kept while its threads are the same, so a change to one item's threads (or a
   * store echo of the same file) doesn't re-render the others.
   */
  const previousByItem = useRef(new Map<string, Thread[]>());
  const byItem = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const thread of threads) {
      if (thread.anchor.type === 'collection') continue;
      const list = map.get(thread.anchor.itemId);
      if (list) list.push(thread);
      else map.set(thread.anchor.itemId, [thread]);
    }
    for (const [itemId, list] of map) {
      const previous = previousByItem.current.get(itemId);
      if (previous && sameThreads(previous, list)) map.set(itemId, previous);
    }
    previousByItem.current = map;
    return map;
  }, [threads]);

  // A thread that went away (deleted by an agent or another tab) closes.
  useEffect(() => {
    if (openId && !threads.some((thread) => thread.id === openId)) setOpenId(null);
  }, [threads, openId]);

  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** Asks the draft's frame to bring its composer back (see `Draft.nudges`). */
  const nudgeDraft = useCallback(() => {
    setDraft((current) => (current ? { ...current, nudges: (current.nudges ?? 0) + 1 } : current));
  }, []);

  /**
   * Starts writing a thread. A draft with text in it is never replaced behind the user's back: the
   * call is refused and the draft is nudged (`nudges`) so its composer comes back instead.
   */
  const startDraft = useCallback(
    (anchor: Draft['anchor'], label: string, caption?: string, imagePoint?: Draft['imagePoint']) => {
      if (repinningRef.current && !caption) {
        void savePinRef.current(repinningRef.current, anchor);
        return false;
      }
      if (caption && (readOnly || draftRef.current || pins.current.preference === false)) return false;
      if (hasContent(draftRef.current)) {
        nudgeDraft();
        return false;
      }
      setOpenId(null);
      setDraft({ anchor, initialAnchor: anchor, imagePoint, label, text: caption ?? '', agent: !!caption });
      return true;
    },
    [nudgeDraft, readOnly],
  );

  const setDraftText = useCallback((text: string) => {
    setDraft((current) => (current ? { ...current, text } : current));
  }, []);

  const setDraftImages = useCallback((images: DraftImage[]) => {
    setDraft((current) => (current ? { ...current, images } : current));
  }, []);

  /** Fills in what was still loading about the draft's anchor (an element target's story facts). */
  const updateDraftAnchor = useCallback((from: Draft['anchor'], to: Draft['anchor']) => {
    setDraft((current) => (current?.anchor === from ? { ...current, anchor: to } : current));
  }, []);

  const cancelDraft = useCallback(() => setDraft(null), []);

  const collectionId = collection.id;

  const submitDraft = useCallback(
    async (body: string, images?: readonly DraftImage[]) => {
      const current = draftRef.current;
      if (!current || !body.trim()) return false;
      try {
        const { thread } = await requestCollection(
          channel,
          'addThread',
          {
            collectionId,
            thread: {
              author: current.agent ? 'agent' : 'user',
              body: body.trim(),
              anchor: current.anchor,
              ...imageInputs(images),
            },
          },
          saveTimeout(images),
        );
        if (thread.author === 'user') agentInbox(channel).send(collectionId, thread.id);
        setPending((list) => [...list, thread]);
        setDraft((now) =>
          (now?.initialAnchor ?? now?.anchor) === (current.initialAnchor ?? current.anchor) ? null : now,
        );
        return true;
      } catch (error) {
        onError(`Couldn't save the comment: ${describe(error)}`);
        return false;
      }
    },
    [collectionId, channel, onError],
  );

  const reply = useCallback(
    (threadId: string, body: string, replyId?: string, images?: readonly DraftImage[]) =>
      saveReply(channel, collectionId, threadId, body, replyId, images),
    [collectionId, channel],
  );

  /** Changes the text of one of the user's messages (the thread's id: its first); rejects with why. */
  const editMessage = useCallback(
    (threadId: string, messageId: string, body: string) =>
      saveMessage(channel, collectionId, threadId, messageId, body),
    [collectionId, channel],
  );
  /** Deletes one of the user's messages, with its first the whole thread; rejects with why. */
  const deleteMessage = useCallback(
    async (threadId: string, messageId: string) => {
      await removeMessage(channel, collectionId, threadId, messageId);
      if (messageId === threadId) setPending((list) => list.filter((thread) => thread.id !== threadId));
      return true;
    },
    [collectionId, channel],
  );

  // Bare targets already asked for, so each is filled once per page however often its pin is placed.
  const filling = useRef(new Set<string>());
  /** Fills in a selector-only element target from the element its selector found (see `isBareTarget`). */
  const fillTarget = useCallback(
    (threadId: string, facts: TargetIdentityFacts) => {
      if (readOnly || filling.current.has(threadId)) return;
      filling.current.add(threadId);
      void requestCollection(channel, 'fillThreadTarget', { collectionId, threadId, facts }).catch(() => {
        // Not filled: the pin still attaches by its selector, and the next page load tries again.
        filling.current.delete(threadId);
      });
    },
    [collectionId, channel, readOnly],
  );

  // The last match sent per thread, so a pin placed on every frame only reports a change.
  const reportedMatches = useRef(new Map<string, string>());
  /**
   * Tells the dev server what an element thread's target matched where its pin was placed
   * (`reportThreadMatch`), so the agent tools can say a selector matched several elements or none.
   */
  const reportMatch = useCallback(
    (threadId: string, match: ThreadMatch) => {
      setMatches((now) => {
        const before = now.get(threadId);
        if (before && JSON.stringify(before) === JSON.stringify(match)) return now;
        return new Map(now).set(threadId, match);
      });
      if (readOnly) return;
      const key = JSON.stringify(match);
      if (reportedMatches.current.get(threadId) === key) return;
      reportedMatches.current.set(threadId, key);
      void requestCollection(channel, 'reportThreadMatch', { collectionId, threadId, match }).catch(() => {
        // Not reported: the next placement of the pin tries again.
        if (reportedMatches.current.get(threadId) === key) reportedMatches.current.delete(threadId);
      });
    },
    [collectionId, channel, readOnly],
  );

  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  /**
   * The pick made while re-pinning: an element of the thread's own story becomes its target (`repinThread`).
   * A press on a whole story, or on another story, changes nothing and re-pinning goes on.
   */
  async function savePin(threadId: string, picked: Draft['anchor']) {
    const thread = threadsRef.current.find((t) => t.id === threadId);
    if (!thread || thread.anchor.type !== 'element') return setRepinning(null);
    if (picked.type !== 'element') return;
    if (picked.target.storyId !== thread.anchor.target.storyId) {
      onError('Pick an element in the story the comment is about to re-pin it.');
      return;
    }
    setRepinning(null);
    try {
      await requestCollection(channel, 'repinThread', {
        collectionId,
        threadId,
        pin: picked.point ? { target: picked.target, point: picked.point } : { target: picked.target },
      });
      // What the old target matched says nothing about the new one: its pin reports afresh.
      reportedMatches.current.delete(threadId);
      setMatches((now) => {
        if (!now.has(threadId)) return now;
        const next = new Map(now);
        next.delete(threadId);
        return next;
      });
      setMode(true);
      setOpenId(threadId);
      setReveal({ id: threadId, n: ++sequence.current });
    } catch (error) {
      onError(`Couldn't re-pin the comment: ${describe(error)}`);
    }
  }

  savePinRef.current = savePin;

  /** Re-pins a thread about an element: comment mode comes on, and the element picked next is its target. */
  const repin = useCallback(
    (threadId: string) => {
      if (readOnly) return;
      setMode(true);
      setRepinning(threadId);
      if (!hasContent(draftRef.current)) setDraft(null);
    },
    [readOnly, setMode],
  );
  const cancelRepin = useCallback(() => setRepinning(null), []);

  const setStatus = useCallback(
    async (threadId: string, op: 'resolveThread' | 'reopenThread') => {
      try {
        await saveThreadStatus(channel, collectionId, threadId, op);
        return true;
      } catch (error) {
        onError(describe(error));
        return false;
      }
    },
    [collectionId, channel, onError],
  );
  const resolve = useCallback((threadId: string) => setStatus(threadId, 'resolveThread'), [setStatus]);
  const reopen = useCallback((threadId: string) => setStatus(threadId, 'reopenThread'), [setStatus]);

  /**
   * Opens a thread, or closes the open one (`null`). With pins hidden it shows in the sidebar; when that
   * is closed too, the pins come back for it. `guided`: for the agent, which never changes comment mode.
   */
  const open = useCallback(
    (threadId: string | null, guided = false) => {
      if (threadId && guided) setShowing(true);
      else if (threadId && pins.current.preference === false && !pins.current.listShown) setMode(true);
      else if (threadId) showComments();
      setOpenId(threadId);
    },
    [setMode, showComments],
  );

  /**
   * Opens a thread and brings it into view: its story, then its pin. `active`: for the agent, whether its
   * request still stands; once it doesn't, nothing moves any more.
   */
  const jump = useCallback(
    (threadId: string, active?: () => boolean) => {
      open(threadId, !!active);
      setReveal({ id: threadId, n: ++sequence.current, active });
    },
    [open],
  );

  /** The page has brought request `n` into view (or given up on it). */
  const revealed = useCallback((n: number) => setReveal((current) => (current?.n === n ? null : current)), []);

  // Leaving comments closes the open thread.
  useEffect(() => {
    if (!showing) setOpenId(null);
  }, [showing]);
  // Without comment mode nothing can be picked: re-pinning stops, and an empty draft is dropped (one with
  // text stays until it is sent or cancelled).
  useEffect(() => {
    if (mode) return;
    setRepinning(null);
    if (!hasContent(draftRef.current)) setDraft(null);
  }, [mode]);

  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  /** Escape: closes the open conversation first; with none open, leaves commenting. */
  const escape = useCallback(() => {
    if (repinningRef.current) setRepinning(null);
    else if (openIdRef.current) setOpenId(null);
    else setMode(false);
  }, [setMode]);

  return {
    /** Every thread: the file's, then ones started here that the file does not have yet. */
    threads,
    byItem,
    /** Comment mode: a press on a story starts a thread instead of reaching the story. */
    mode,
    setMode,
    /** Whether comments are showing: the thread sidebar may show, and a thread be open. */
    showing,
    setShowing,
    showComments,
    pinsVisible,
    /** Whether pins were shown or hidden on their own (`setPinsVisible`); undefined: they follow `mode`. */
    pinPreference,
    setPinsVisible,
    togglePins,
    unhidePins,
    escape,
    draft,
    startDraft,
    nudgeDraft,
    setDraftText,
    setDraftImages,
    updateDraftAnchor,
    cancelDraft,
    submitDraft,
    /** The thread shown at its pin, which is marked, and in the sidebar. */
    openId,
    open,
    jump,
    reveal,
    revealed,
    reply,
    editMessage,
    deleteMessage,
    resolve,
    reopen,
    fillTarget,
    reportMatch,
    /** What each element thread's target matched where its pin was last placed, by thread id. */
    matches,
    /** The thread being re-pinned (`repin`), or null. */
    repinning,
    repin,
    cancelRepin,
  };
}

export type ThreadState = ReturnType<typeof useThreads>;

/** Whether a key press is typing (in a field, or with a modifier), so it is not a shortcut. */
export function isTyping(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  return !!target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

/** Whether a key press is Shift+C, which shows and hides pins. */
export function isPinsKey(event: KeyboardEvent): boolean {
  return event.key.toLowerCase() === 'c' && event.shiftKey && !event.repeat && !event.isComposing;
}

/**
 * `C` toggles commenting, `Shift+C` pins, and Escape steps out of it (`escape`), on the collection page's document, in
 * every story frame on it (a live story has focus once it is pressed), and in Storybook's manager. Escape is left to whatever
 * handles it first (a composer, a popover, the sidebar's open conversation).
 */
export function useCommentModeKeys(
  doc: Document | null,
  keys: { toggle: () => void; togglePins: () => void; leave: () => void },
  collectionId: string,
) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // A parked page (kept while another story is shown, `keep-alive.tsx`) leaves the story's keys alone.
      if (event.defaultPrevented || isTyping(event) || isCollectionParked(collectionId)) return;
      if (isPinsKey(event)) {
        event.preventDefault();
        latest.current.togglePins();
      } else if (event.key === 'c' || event.key === 'C') {
        if (event.shiftKey) return;
        event.preventDefault();
        latest.current.toggle();
      } else if (event.key === 'Escape') {
        latest.current.leave();
      }
    };
    doc.addEventListener('keydown', onKeyDown);
    // Focus is often still in Storybook's manager: on a fresh load, after a click in its sidebar, and after
    // a click on empty canvas, which never moves focus (#77). Take its keys while nothing there wants them
    // (its body has focus) or the pointer is over this page.
    const view = doc.defaultView;
    const manager = view && view.frameElement?.id === 'storybook-preview-iframe' ? view.parent.document : null;
    const onManagerKeyDown = (event: KeyboardEvent) => {
      const target = event.target as Element | null;
      if (target !== manager?.body && target !== manager?.documentElement && !doc.documentElement.matches(':hover'))
        return;
      if (target?.closest?.('[role="textbox"], [role="menu"], [role="dialog"], [role="combobox"]')) return;
      // A tour's own listener (on this document too, so it can't stop this one) takes this Escape to leave the
      // tour; its thread stays open.
      if (event.key === 'Escape' && target === manager?.body && doc.querySelector('[data-colab-tour]')) return;
      onKeyDown(event);
      // Ahead of the sidebar tree's type-ahead, which would otherwise take a `C` for itself.
      if (event.defaultPrevented) event.stopPropagation();
    };
    manager?.addEventListener('keydown', onManagerKeyDown, true);
    return () => {
      doc.removeEventListener('keydown', onKeyDown);
      manager?.removeEventListener('keydown', onManagerKeyDown, true);
    };
  }, [doc, collectionId]);
}
