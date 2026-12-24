/**
 * Thread state for the collection page: which threads there are (the file's, plus ones just started here
 * that the store has not echoed back yet), placement mode, canvas visibility, the optional sidebar, the thread being written (the draft), the thread open from its pin, and
 * the actions, all saved through the collection channel.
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
import { type ChannelLike, requestCollection } from '../../channel';
import { isCollectionParked } from '../parked';
import { saveReply, saveThreadStatus } from './thread-actions';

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
  /**
   * How many times a new thread was refused because this draft has text (a press on another
   * element); its frame answers each by bringing the composer back, focused, and flashing its pin.
   */
  nudges?: number;
  /** Its composer starts closed, behind its pin: a draft come back to, rather than one just started. */
  tucked?: boolean;
}

interface UseThreadsOptions {
  collection: CollectionFile;
  channel: ChannelLike;
  onError: (message: string) => void;
  /** Nothing is sent to the channel (a static build): threads can be read, not started or changed. */
  readOnly?: boolean;
  inspecting?: boolean;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether two lists hold the same threads, by identity or, for a store echo, by content. */
function sameThreads(a: readonly Thread[], b: readonly Thread[]): boolean {
  return (
    a.length === b.length && a.every((thread, i) => thread === b[i] || JSON.stringify(thread) === JSON.stringify(b[i]))
  );
}

export function useThreads({ collection, channel, onError, readOnly = false, inspecting = false }: UseThreadsOptions) {
  const [mode, setPlacement] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pinPreference, setPinPreference] = useState<boolean>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const pinsVisible = pinPreference ?? (mode || inspecting || !!openId || !!draft?.agent);
  const setPinsVisible = useCallback((visible: boolean) => {
    if (!visible) setPlacement(false);
    setPinPreference(visible);
  }, []);
  const togglePins = useCallback(() => setPinsVisible(!pinsVisible), [pinsVisible, setPinsVisible]);
  const showForPlacement = useCallback(
    () => setPinPreference((current) => (current === false ? undefined : current)),
    [],
  );
  // Entering placement explicitly needs visible pins, even after hiding annotations.
  const setMode = useCallback(
    (next: React.SetStateAction<boolean>) => {
      const enabled = typeof next === 'function' ? next(mode) : next;
      if (enabled) showForPlacement();
      setPlacement(enabled);
    },
    [mode, showForPlacement],
  );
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
      if (caption && (readOnly || pinPreference === false || draftRef.current)) return false;
      if (draftRef.current?.text.trim()) {
        nudgeDraft();
        return false;
      }
      setOpenId(null);
      setDraft({ anchor, initialAnchor: anchor, imagePoint, label, text: caption ?? '', agent: !!caption });
      return true;
    },
    [nudgeDraft, readOnly, pinPreference],
  );

  const setDraftText = useCallback((text: string) => {
    setDraft((current) => (current ? { ...current, text } : current));
  }, []);

  /** Fills in what was still loading about the draft's anchor (an element target's story facts). */
  const updateDraftAnchor = useCallback((from: Draft['anchor'], to: Draft['anchor']) => {
    setDraft((current) => (current?.anchor === from ? { ...current, anchor: to } : current));
  }, []);

  const cancelDraft = useCallback(() => setDraft(null), []);

  const collectionId = collection.id;

  const submitDraft = useCallback(
    async (body: string) => {
      const current = draftRef.current;
      if (!current || !body.trim()) return false;
      try {
        const { thread } = await requestCollection(channel, 'addThread', {
          collectionId,
          thread: { author: current.agent ? 'agent' : 'user', body: body.trim(), anchor: current.anchor },
        });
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
    (threadId: string, body: string, replyId?: string) => saveReply(channel, collectionId, threadId, body, replyId),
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
      if (draftRef.current && !draftRef.current.text.trim()) setDraft(null);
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

  /** Opening a conversation never changes the reviewer's sidebar choice. */
  const open = useCallback((threadId: string | null) => {
    setOpenId(threadId);
  }, []);

  /** Opens a thread and brings it into view: its story, then its pin. */
  const jump = useCallback((threadId: string, active?: () => boolean) => {
    setOpenId(threadId);
    setReveal({ id: threadId, n: ++sequence.current, active });
  }, []);

  /** The page has brought request `n` into view (or given up on it). */
  const revealed = useCallback((n: number) => setReveal((current) => (current?.n === n ? null : current)), []);

  // Placement owns the draft, not the selected conversation.
  useEffect(() => {
    if (mode) return;
    setRepinning(null);
    if (draftRef.current && !draftRef.current.text.trim()) setDraft(null);
  }, [mode]);

  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  /** Escape: closes the open conversation first; with none open, leaves commenting. */
  const escape = useCallback(() => {
    if (repinningRef.current) setRepinning(null);
    else if (openIdRef.current) setOpenId(null);
    else setPlacement(false);
  }, []);

  return {
    /** Every thread: the file's, then ones started here that the file does not have yet. */
    threads,
    byItem,
    sidebarOpen,
    setSidebarOpen,
    pinsVisible,
    pinPreference,
    setPinsVisible,
    togglePins,
    showForPlacement,
    /** A press on a story starts a thread instead of reaching the story. */
    mode,
    setMode,
    escape,
    draft,
    startDraft,
    nudgeDraft,
    setDraftText,
    updateDraftAnchor,
    cancelDraft,
    submitDraft,
    /** The thread shown in the sidebar (and whose pin is marked). */
    openId,
    open,
    jump,
    reveal,
    revealed,
    reply,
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
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return true;
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  return (
    target.isContentEditable ||
    !!target.closest('input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])')
  );
}

/**
 * `C` toggles commenting and Escape steps out of it (`escape`), on the collection page's document, in
 * every story frame on it (a live story has focus once it is pressed), and in Storybook's manager. Escape is left to whatever
 * handles it first (a composer, a popover, the sidebar's open conversation).
 */
export function useCommentModeKeys(
  doc: Document | null,
  toggle: () => void,
  leave: () => void,
  collectionId: string,
  togglePins: () => void,
) {
  const latest = useRef({ toggle, leave, togglePins });
  latest.current = { toggle, leave, togglePins };
  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // A parked page (kept while another story is shown, `keep-alive.tsx`) leaves the story's keys alone.
      if (event.defaultPrevented || isTyping(event) || isCollectionParked(collectionId)) return;
      if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        if (!event.repeat) (event.shiftKey ? latest.current.togglePins : latest.current.toggle)();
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
