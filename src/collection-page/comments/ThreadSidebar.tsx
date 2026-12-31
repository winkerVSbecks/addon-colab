/** One selected thread, shared by the filtered list, the canvas pin and its non-modal card. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Button, ToggleButton } from 'storybook/internal/components';
import { ChevronDownIcon, ChevronUpIcon, CommentIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { AgentBar, useDelivery } from './AgentBar';
import { describeTarget } from './comment-pins';
import type { StoryItem, Thread, ThreadMatch } from '../../collection-file';
import { storyFrameTitles } from '../frame/StoryFrame';
import {
  FILTER_LABELS,
  THREAD_FILTERS,
  type ThreadFilter,
  type ThreadGroup,
  filterCounts,
  matchesFilter,
  openCountLabel,
  threadGroups,
} from './thread-list';
import { Muted, revealInList, useMinuteTick } from './thread-ui';
import { RepinPrompt } from './RepinPrompt';
import type { OwnMessageProps } from './OwnMessage';
import type { DraftImage } from './message-images';
import { ThreadRow } from './ThreadRow';
import { AgentChats, type AgentRuns, AgentRunsBar, NO_AGENTS, agentRowParts, summarizeRuns } from './agent-runs';
import { replyDraftsFor, type ReplyDrafts } from './reply-drafts';
import { isTyping } from './use-threads';

/** The sidebar's width on screen, in CSS px at Storybook zoom 100%. */
const THREAD_SIDEBAR_WIDTH = 360;

export interface ThreadSidebarProps extends OwnMessageProps {
  threads: readonly Thread[];
  items: readonly StoryItem[];
  /** The thread whose conversation is shown. */
  openId: string | null;
  /** A thread was picked in the list: open it and bring it into view. */
  onJump: (threadId: string) => void;
  pin?: HTMLElement | null;
  drafts?: ReplyDrafts;
  navigation?: React.MutableRefObject<((step: 1 | -1) => void) | null>;
  /** Collapse without leaving the list. */
  onClose: () => void;
  /** The link to a thread. Without it, no Copy link. */
  linkTo?: (threadId: string) => string;
  onReply: (threadId: string, body: string, replyId?: string, images?: readonly DraftImage[]) => Promise<boolean>;
  onResolve: (threadId: string) => Promise<boolean> | void;
  onReopen: (threadId: string) => Promise<boolean> | void;
  /** Threads can be read, not answered, resolved or reopened (a static build). */
  readOnly?: boolean;
  initialFilter?: ThreadFilter;
  /** A story's name for headings; Storybook's index by default. */
  storyName?: (storyId: string) => string;
  /** Storybook's toolbar zoom of the page the sidebar is in; measured when absent. */
  zoom?: number;
  /** What each element thread's target matched where its pin was last placed, by thread id. */
  matches?: ReadonlyMap<string, ThreadMatch>;
  /** Re-pins a thread whose pin is detached. Without it, no Re-pin. */
  onRepin?: (threadId: string) => void;
  /** The thread being re-pinned, while the user picks its element. */
  repinning?: string | null;
  onCancelRepin?: () => void;
  /** With it, threads say what became of their last comment on its way to the agent. */
  collectionId?: string;
  /** Agent runs, when this Storybook can run an agent on a thread. */
  agents?: AgentRuns;
}

/** Why a thread's pin is detached, for its row; undefined when it is not. */
export function detachedNote(match: ThreadMatch | undefined): string | undefined {
  if (match?.state === 'missing') return 'Not found in its story';
  if (match?.state === 'ambiguous') return `Its selector matches ${match.matches} elements`;
  return undefined;
}

const Hint = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '8px 12px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
  boxShadow: `inset 3px 0 ${theme.color.secondary}`,
  // Over the canvas, while the sidebar is closed.
  '&[data-floating]': {
    position: 'absolute',
    top: 12,
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 5,
    maxWidth: 'calc(100% - 24px)',
    boxSizing: 'border-box',
    border: `1px solid ${theme.appBorderColor}`,
    borderRadius: theme.appBorderRadius,
    background: theme.background.content,
    fontFamily: theme.typography.fonts.base,
  },
}));

/** While re-pinning: what to do, and how to stop. */
export function RepinHint({ onCancel, floating = false }: { onCancel?: () => void; floating?: boolean }) {
  return (
    <Hint role="status" data-colab-repin-hint="" data-floating={floating ? '' : undefined}>
      <span>Click the element this comment is about to re-pin it. Esc stops.</span>
      <Button variant="ghost" size="small" ariaLabel={false} onClick={onCancel}>
        Cancel
      </Button>
    </Hint>
  );
}

const Aside = styled.aside(({ theme }) => ({
  position: 'relative',
  flex: 'none',
  display: 'flex',
  flexDirection: 'column',
  containerType: 'inline-size',
  minHeight: 0,
  maxWidth: 'min(100%, max(260px,50%))',
  boxSizing: 'border-box',
  borderLeft: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  lineHeight: '18px',
}));

const Head = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 40,
  '@container (max-width: 302px)': { '& > [data-colab-thread-total]': { display: 'none' } },
  padding: '0 6px 0 12px',
  boxSizing: 'border-box',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  background: theme.barBg,
}));

const HeadTitle = styled.h2(({ theme }) => ({
  margin: 0,
  fontSize: theme.typography.size.s2,
  fontWeight: theme.typography.weight.bold,
  lineHeight: '20px',
}));

const Spacer = styled.span({ flex: '1 1 auto' });

const Filters = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  flexWrap: 'wrap',
  gap: 2,
  padding: '6px 8px',
  '@container (max-width: 320px)': {
    gap: 0,
    padding: '4px',
    '& [role="radio"]': { paddingInline: 5 },
    '& [role="radio"]:not([aria-checked="true"]) [data-filter-count]': { display: 'none' },
  },
  borderBottom: `1px solid ${theme.appBorderColor}`,
}));

const FilterCount = styled.span(({ theme }) => ({
  marginLeft: 2,
  fontVariantNumeric: 'tabular-nums',
  color: theme.textMutedColor,
  fontWeight: theme.typography.weight.regular,
}));

/** A pane that scrolls on its own, inside the sidebar (never the page or the stories). */
const ScrollPane = styled.div({
  flex: '1 1 auto',
  minHeight: 0,
  overflowY: 'auto',
  scrollPaddingTop: 32,
  overflowAnchor: 'none',
  overscrollBehavior: 'contain',
  outline: 'none',
});

const GroupHead = styled.h3(({ theme }) => ({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  margin: 0,
  padding: '8px 12px 4px',
  background: theme.background.content,
  fontSize: theme.typography.size.s1,
  fontWeight: theme.typography.weight.bold,
  lineHeight: '16px',
  color: theme.textMutedColor,
  '& > span:first-of-type': { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
}));

const GroupCount = styled.span(({ theme }) => ({
  flex: 'none',
  marginLeft: 'auto',
  fontVariantNumeric: 'tabular-nums',
  fontWeight: theme.typography.weight.regular,
}));

// A thread group is a <div role="group">, not a <section>: the collection page shares the preview
// with the project's CSS, which often styles bare `section` (Storybook's example page.css gives it
// padding, a max width and #333 text).
const ThreadList = styled.ul({
  listStyle: 'none',
  margin: 0,
  padding: '0 14px 6px',
  '@container (max-width: 320px)': { paddingInline: 8 },
});

const Empty = styled.div(({ theme }) => ({
  padding: '24px 16px',
  textAlign: 'center',
  color: theme.textMutedColor,
  '& strong': { display: 'block', marginBottom: 4, color: theme.color.defaultText },
}));

/** Storybook's toolbar zoom of the page this runs in: the preview iframe's drawn over its layout width. */
function useFrameZoom(): number {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const measure = () => {
      try {
        const frame = window.frameElement as HTMLElement | null;
        if (!frame || !frame.offsetWidth) return setZoom(1);
        const value = frame.getBoundingClientRect().width / frame.offsetWidth;
        setZoom(Number.isFinite(value) && value > 0 ? Math.round(value * 1000) / 1000 : 1);
      } catch {
        setZoom(1);
      }
    };
    measure();
    window.addEventListener('resize', measure);
    // The zoom is a transform on the iframe: it changes its layout size, but not always at once.
    const timer = setInterval(measure, 1000);
    return () => {
      window.removeEventListener('resize', measure);
      clearInterval(timer);
    };
  }, []);
  return zoom;
}

const defaultStoryName = (storyId: string) => storyFrameTitles({ storyId }).short;

function groupTitle(group: ThreadGroup, storyName: (storyId: string) => string): string {
  if (group.kind === 'collection') return 'Whole collection';
  if (group.kind === 'removed') return 'Removed stories';
  return group.item!.name ?? storyName(group.item!.storyId);
}

/** What a thread is about: "button “Log in” in Header / Logged In", a story's name, or the collection. */
export function threadAbout(
  thread: Thread,
  items: readonly StoryItem[],
  storyName: (storyId: string) => string = defaultStoryName,
): string {
  const { anchor } = thread;
  if (anchor.type === 'collection') return 'The whole collection';
  const storyId = anchor.type === 'element' ? anchor.target.storyId : anchor.storyId;
  const item = items.find((entry) => entry.id === anchor.itemId);
  const name = item?.name ?? storyName(storyId);
  const removed = item ? '' : ' (no longer in the collection)';
  if (anchor.type === 'element') return `${describeTarget(anchor.target)} in ${name}${removed}`;
  return `${name}${removed}`;
}

function FilterBar({
  filter,
  counts,
  onChange,
}: {
  filter: ThreadFilter;
  counts: Record<ThreadFilter, number>;
  onChange: (filter: ThreadFilter) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = THREAD_FILTERS.indexOf(filter);
    const next = THREAD_FILTERS[(index + step + THREAD_FILTERS.length) % THREAD_FILTERS.length]!;
    onChange(next);
    ref.current?.querySelector<HTMLElement>(`[data-colab-thread-filter="${next}"]`)?.focus();
  };
  return (
    <Filters role="radiogroup" aria-label="Show threads" ref={ref} onKeyDown={onKeyDown}>
      {THREAD_FILTERS.map((option) => (
        <ToggleButton
          key={option}
          role="radio"
          variant="ghost"
          padding="small"
          size="small"
          pressed={option === filter}
          tabIndex={option === filter ? 0 : -1}
          ariaLabel={false}
          aria-label={`${FILTER_LABELS[option]}: ${counts[option]}`}
          data-colab-thread-filter={option}
          data-count={counts[option]}
          onClick={() => onChange(option)}
        >
          {FILTER_LABELS[option]}
          <FilterCount data-filter-count="" aria-hidden>
            {counts[option]}
          </FilterCount>
        </ToggleButton>
      ))}
    </Filters>
  );
}

const EMPTY_FILTER_TEXT: Record<ThreadFilter, string> = {
  open: 'No open threads. Everything here is resolved.',
  waiting: 'Nothing is waiting on you.',
  resolved: 'No resolved threads yet.',
  all: 'No threads yet.',
};

export function ThreadSidebar({
  threads,
  items,
  openId,
  onJump,
  onClose,
  linkTo,
  onReply,
  onEdit,
  onDelete,
  onResolve,
  onReopen,
  readOnly = false,
  initialFilter = 'open',
  storyName = defaultStoryName,
  zoom: zoomProp,
  pin,
  drafts,
  navigation,
  matches,
  onRepin,
  repinning,
  onCancelRepin,
  collectionId,
  agents = NO_AGENTS,
}: ThreadSidebarProps) {
  const deliveryOf = useDelivery();
  useMinuteTick();
  const measuredZoom = useFrameZoom();
  const zoom = zoomProp ?? measuredZoom;
  const [filter, setFilter] = useState<ThreadFilter>(initialFilter);
  const runs = useMemo(() => summarizeRuns(threads, agents.runOf), [threads, agents]);
  // The agent's chats in place of the list.
  const [chatsShown, setChatsShown] = useState(false);
  const counts = useMemo(() => filterCounts(threads, runs.asking), [threads, runs]);
  const groups = useMemo(() => threadGroups(threads, items, filter, runs.asking), [threads, items, filter, runs]);
  const open = openId ? threads.find((thread) => thread.id === openId) : undefined;

  const [localDrafts] = useState(() => replyDraftsFor());
  const replyDrafts = drafts ?? localDrafts;
  const listRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const visible = useMemo(() => groups.flatMap((group) => group.threads.map((t) => t.id)), [groups]);
  const index = openId ? visible.indexOf(openId) : -1;
  const previous = visible[index - 1];
  const next = visible[index + 1];
  const row = (id: string) =>
    listRef.current?.querySelector<HTMLElement>('[data-colab-thread-row="' + CSS.escape(id) + '"]');
  const activate = (id: string) => {
    row(id)?.focus({ preventScroll: true });
    onJump(id);
  };
  const move = (step: 1 | -1) => {
    const id = step === 1 ? next : index < 0 ? visible.at(-1) : previous;
    if (id) activate(id);
  };
  React.useImperativeHandle(navigation, () => move);
  const close = () => {
    if (openId) row(openId)?.focus({ preventScroll: true });
    onClose();
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    // While re-pinning (started from here), Escape stops that first and keeps the thread open.
    if (event.key === 'Escape' && repinning) {
      event.preventDefault();
      event.stopPropagation();
      onCancelRepin?.();
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (isTyping(event.nativeEvent) || event.shiftKey) return;
    const target = event.target as HTMLElement;
    const arrow = target.matches('[data-colab-thread-row]') && ['ArrowDown', 'ArrowUp'].includes(event.key);
    if (!arrow && event.key !== 'j' && event.key !== 'k') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' || event.key === 'j' ? 1 : -1;
    if (arrow) {
      const id = visible[visible.indexOf(target.dataset.colabThreadRow!) + step];
      if (id) activate(id);
    } else move(step);
  };

  // A new pin selection can be outside the current filter. A change to a thread already
  // selected (e.g. a reply in Waiting on me) must instead respect the current filter.
  const last = useRef<string | null>(null);
  const priorOrder = useRef<string[]>([]);
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const before = priorOrder.current;
    const prior = last.current;
    const changed = prior !== openId;
    if (open && changed && index < 0) {
      setFilter(open.status === 'resolved' ? 'resolved' : 'open');
      return;
    }
    last.current = openId;
    priorOrder.current = visible;
    if (openId && index < 0) onClose();
    const lost = focused.current;
    if (lost && !visible.includes(lost)) {
      focused.current = null;
      const doc = list.ownerDocument;
      if (doc.activeElement === doc.body) {
        const id = visible[Math.min(before.indexOf(lost), visible.length - 1)];
        const target = id
          ? row(id)
          : asideRef.current?.querySelector<HTMLElement>('[data-colab-thread-filter="' + filter + '"]');
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'nearest' });
      }
    }
    if (!changed) return;
    const selected = openId ?? (prior && row(prior) === list.ownerDocument.activeElement ? prior : null);
    if (!selected) return;
    const card = row(selected)?.parentElement;
    if (card) revealInList(card, list);
  }, [visible, openId, index, open, filter, onClose]);
  return (
    <Aside
      ref={asideRef}
      aria-label="Threads"
      data-colab-thread-sidebar=""
      data-colab-thread-sidebar-view="list"
      onFocusCapture={(e) => {
        focused.current =
          e.target.closest<HTMLElement>('[data-colab-discussion]')?.dataset.colabDiscussion ??
          e.target.closest<HTMLElement>('[data-thread-id]')?.dataset.threadId ??
          null;
      }}
      style={{ width: THREAD_SIDEBAR_WIDTH, zoom: zoom === 1 ? undefined : 1 / zoom }}
      onKeyDown={onKeyDown}
    >
      <Head>
        <CommentIcon aria-hidden />
        <HeadTitle>Threads</HeadTitle>
        <Muted data-colab-thread-total={counts.open}>{openCountLabel(counts.open)}</Muted>
        <Spacer />
        <Button
          variant="ghost"
          size="small"
          padding="small"
          ariaLabel="Previous comment"
          tooltip="Previous comment (K)"
          disabled={!previous}
          onClick={() => move(-1)}
        >
          <ChevronUpIcon />
        </Button>
        <Button
          variant="ghost"
          size="small"
          padding="small"
          ariaLabel="Next comment"
          tooltip="Next comment (J)"
          disabled={!next}
          onClick={() => move(1)}
        >
          <ChevronDownIcon />
        </Button>
      </Head>
      {!readOnly && <AgentBar />}
      {repinning && <RepinHint onCancel={onCancelRepin} />}
      <FilterBar
        filter={filter}
        counts={counts}
        onChange={(value) => {
          if (open && !matchesFilter(open, value, runs.asking)) onClose();
          setChatsShown(false);
          setFilter(value);
        }}
      />
      {!readOnly && <AgentRunsBar agents={agents} summary={runs} chatsShown={chatsShown} onShowChats={setChatsShown} />}
      <ScrollPane ref={listRef} data-colab-thread-list="" role="region" aria-label="Thread list" tabIndex={-1}>
        {chatsShown && agents.enabled ? (
          <AgentChats
            agents={agents}
            threads={threads}
            onOpenThread={(id) => {
              const thread = threads.find((entry) => entry.id === id);
              if (thread && !matchesFilter(thread, filter, runs.asking)) setFilter('all');
              setChatsShown(false);
              onJump(id);
            }}
          />
        ) : threads.length === 0 ? (
          <Empty data-colab-thread-empty="">
            <strong>No threads yet</strong>
            {readOnly
              ? 'This collection has no threads.'
              : 'Press C or use Comment in the toolbar, then click a story or an element in it. Threads your agent starts show up here too.'}
          </Empty>
        ) : groups.length === 0 ? (
          <Empty data-colab-thread-empty={filter}>{EMPTY_FILTER_TEXT[filter]}</Empty>
        ) : (
          groups.map((group) => {
            const title = groupTitle(group, storyName);
            return (
              <div role="group" key={group.key} data-colab-thread-group={group.key} aria-label={title}>
                <GroupHead>
                  <span title={title}>{title}</span>
                  <GroupCount data-colab-thread-group-count={group.openCount} title={openCountLabel(group.openCount)}>
                    {group.openCount} open
                  </GroupCount>
                </GroupHead>
                <ThreadList>
                  {group.threads.map((thread) => {
                    const note = thread.anchor.type === 'element' ? detachedNote(matches?.get(thread.id)) : undefined;
                    const agent = agentRowParts(thread, agents, readOnly);
                    return (
                      <ThreadRow
                        key={thread.id}
                        thread={thread}
                        about={threadAbout(thread, items, storyName)}
                        note={[note, agent.chip].filter(Boolean).join(' · ') || undefined}
                        delivery={collectionId && deliveryOf(collectionId, thread.id)}
                        link={linkTo?.(thread.id)}
                        extra={
                          <>
                            {note && onRepin && !readOnly && thread.status === 'open' && repinning !== thread.id && (
                              <RepinPrompt onRepin={() => onRepin(thread.id)} />
                            )}
                            {agent.status}
                          </>
                        }
                        actions={agent.actions}
                        actionsShown={agent.actionsShown}
                        expanded={thread.id === openId}
                        // While re-pinning, its card would cover the story the element is picked in.
                        pin={pin?.dataset.colabPin === thread.id && !repinning ? pin : null}
                        readOnly={readOnly}
                        onToggle={() => (thread.id === openId ? onClose() : activate(thread.id))}
                        onStatus={() => (thread.status === 'resolved' ? onReopen(thread.id) : onResolve(thread.id))}
                        drafts={replyDrafts}
                        onReply={onReply}
                        onEdit={onEdit}
                        onDelete={onDelete}
                      />
                    );
                  })}
                </ThreadList>
              </div>
            );
          })
        )}
      </ScrollPane>
    </Aside>
  );
}
