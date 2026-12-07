/**
 * The thread sidebar on the right of the collection page: one place to see every thread in the collection,
 * jump to one, and read and reply.
 *
 * - The list: threads grouped by where they are (the collection as a whole, then each story in the
 *   collection's order, then stories no longer in the collection), open before resolved, with filters
 *   (Open, Waiting on me, Resolved, All) and counts on each filter and group. It scrolls on its own.
 *   Pressing a thread jumps to it (`onJump`: the page scrolls its story and pin into view) and
 *   shows its conversation in place of the list; the list keeps its scroll position for Back.
 * - The conversation: every message with its author and time (the agent's set apart), Resolve or
 *   Reopen, and a reply box. The messages scroll between a fixed header and the reply box, so the
 *   reply box is always in view however long the thread is, and a new message scrolls into view.
 *   A reply being written is kept per thread when the conversation closes.
 * - Keys (in the sidebar): Escape closes the conversation, ↑/↓ move between threads in the list. J
 *   and K (next and previous open thread) are the page's (`CollectionPage`). Opening a thread from
 *   its row moves focus to the conversation's messages; Back or Escape returns it to the row.
 *
 * Storybook's toolbar zoom scales the whole collection page; the sidebar undoes it (CSS `zoom`) so it
 * stays the same size on screen and usable at 50% and 200%.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { Badge, Button, ToggleButton } from 'storybook/internal/components';
import { ChevronLeftIcon, CommentIcon, SidebarAltIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { describeTarget, timeAgo } from './comment-pins';
import type { StoryItem, Thread } from '../../collection-file';
import { storyFrameTitles } from '../frame/StoryFrame';
import {
  FILTER_LABELS,
  THREAD_FILTERS,
  type ThreadFilter,
  type ThreadGroup,
  filterCounts,
  lastAuthor,
  lastMessageAt,
  openCountLabel,
  repliesLabel,
  threadGroups,
  waitingBadge,
  waitingOnUser,
  spokenExcerpt,
} from './thread-list';
import { AuthorIcon, AuthorName, Composer, Muted, agentText, authorLabel } from './thread-ui';

/** The sidebar's width on screen, in CSS px at Storybook zoom 100%. */
const THREAD_SIDEBAR_WIDTH = 320;

export interface ThreadSidebarProps {
  threads: readonly Thread[];
  items: readonly StoryItem[];
  /** The thread whose conversation is shown. */
  openId: string | null;
  /** A thread was picked in the list: open it and bring it into view. */
  onJump: (threadId: string) => void;
  /** Closes the conversation (back to the list). */
  onClose: () => void;
  onReply: (threadId: string, body: string) => Promise<boolean>;
  onResolve: (threadId: string) => Promise<boolean> | void;
  onReopen: (threadId: string) => Promise<boolean> | void;
  /** Threads can be read, not answered, resolved or reopened (a static build). */
  readOnly?: boolean;
  /** Closes the sidebar; on the collection page this also leaves comment mode. */
  onCollapse?: () => void;
  initialFilter?: ThreadFilter;
  /** A story's name for headings; Storybook's index by default. */
  storyName?: (storyId: string) => string;
  /** Storybook's toolbar zoom of the page the sidebar is in; measured when absent. */
  zoom?: number;
}

const Aside = styled.aside(({ theme }) => ({
  position: 'relative',
  flex: 'none',
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  maxWidth: '50%',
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
const ThreadList = styled.ul({ listStyle: 'none', margin: 0, padding: '0 6px 6px' });

const ThreadRow = styled.button(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  width: '100%',
  margin: '2px 0',
  padding: '8px 8px 8px 10px',
  boxSizing: 'border-box',
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: theme.appBorderRadius,
  background: theme.background.content,
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  '&:hover': { background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -1 },
  '&[data-status="resolved"]': { opacity: 0.7 },
  '&[data-waiting]': { borderLeft: `3px solid ${agentText(theme)}`, paddingLeft: 8 },
}));

const RowTop = styled.span({ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 });

const Excerpt = styled.span({
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  overflowWrap: 'anywhere',
});

/** The list (filters and threads) or the conversation: fills the sidebar under its header. */
const Pane = styled.div({
  flex: '1 1 auto',
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  '&[hidden]': { display: 'none' },
});

const Empty = styled.div(({ theme }) => ({
  padding: '24px 16px',
  textAlign: 'center',
  color: theme.textMutedColor,
  '& strong': { display: 'block', marginBottom: 4, color: theme.color.defaultText },
}));

const ConversationHead = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '8px 10px 8px 6px',
  borderBottom: `1px solid ${theme.appBorderColor}`,
}));

const Line = styled.div({ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 });

const About = styled.div(({ theme }) => ({
  paddingLeft: 6,
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
  overflowWrap: 'anywhere',
}));

const Messages = styled.ol({
  listStyle: 'none',
  margin: 0,
  padding: '10px 12px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
});

const MessageItem = styled.li(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  padding: '6px 8px',
  borderRadius: theme.appBorderRadius,
  borderLeft: '3px solid transparent',
  '&[data-author="agent"]': {
    background: theme.base === 'dark' ? 'rgba(201, 162, 242, 0.1)' : 'rgba(111, 44, 172, 0.06)',
    borderLeftColor: agentText(theme),
  },
}));

const Body = styled.p({ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });

const ReplyBox = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: 10,
  borderTop: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  '& textarea': { width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' },
}));

/** Space kept above a long latest message when it is shown from its start. */
const LATEST_MESSAGE_MARGIN = 10;

/**
 * Where the messages pane scrolls to show the latest message: the bottom, unless that message is
 * taller than the pane; then its top, so it reads from the start.
 */
export function latestMessageScroll(pane: HTMLElement, last: HTMLElement): number {
  const bottom = pane.scrollHeight - pane.clientHeight;
  // Under the sidebar's CSS zoom, rects are in screen pixels and scrollTop in the pane's own.
  const paneRect = pane.getBoundingClientRect();
  const scale = pane.offsetHeight > 0 ? paneRect.height / pane.offsetHeight : 1;
  const top = (last.getBoundingClientRect().top - paneRect.top) / (scale || 1) + pane.scrollTop;
  return Math.max(0, Math.min(bottom, top - LATEST_MESSAGE_MARGIN));
}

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

/** Re-renders every minute, so "5 min ago" stays true. */
function useMinuteTick() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
}

const defaultStoryName = (storyId: string) => storyFrameTitles(storyId).short;

function groupTitle(group: ThreadGroup, storyName: (storyId: string) => string): string {
  if (group.kind === 'collection') return 'Whole collection';
  if (group.kind === 'removed') return 'Removed stories';
  return storyName(group.item!.storyId);
}

/** What a thread is about: "button “Log in” in Header / Logged In", a story's name, or the collection. */
function threadAbout(
  thread: Thread,
  items: readonly StoryItem[],
  storyName: (storyId: string) => string = defaultStoryName,
): string {
  const { anchor } = thread;
  if (anchor.type === 'collection') return 'The whole collection';
  const storyId = anchor.type === 'element' ? anchor.target.storyId : anchor.storyId;
  const name = storyName(storyId);
  const removed = items.some((item) => item.id === anchor.itemId) ? '' : ' (no longer in the collection)';
  if (anchor.type === 'element') return `${describeTarget(anchor.target)} in ${name}${removed}`;
  return `${name}${removed}`;
}

function fullTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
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
          <FilterCount aria-hidden>{counts[option]}</FilterCount>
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

function ThreadRowButton({
  thread,
  about,
  onJump,
}: {
  thread: Thread;
  about: string;
  onJump: (threadId: string) => void;
}) {
  const waiting = waitingOnUser(thread);
  const badge = waitingBadge(thread);
  const last = lastAuthor(thread);
  const replies = thread.replies.length;
  return (
    <li>
      <ThreadRow
        type="button"
        data-colab-thread-row={thread.id}
        data-status={thread.status}
        data-waiting={waiting ? '' : undefined}
        aria-label={`${authorLabel(thread.author)}: ${spokenExcerpt(thread.body)}. ${about}. ${replies ? repliesLabel(replies) : 'No replies'}${waiting ? ', waiting on you' : ''}${thread.status === 'resolved' ? ', resolved' : ''}`}
        onClick={() => onJump(thread.id)}
      >
        <RowTop>
          <AuthorName data-author={thread.author}>
            <AuthorIcon author={thread.author} />
            {authorLabel(thread.author)}
          </AuthorName>
          <Muted title={fullTime(lastMessageAt(thread))}>{timeAgo(lastMessageAt(thread))}</Muted>
          <Spacer />
          {thread.status === 'resolved' && <Badge status="positive">Resolved</Badge>}
          {badge && <Badge status="neutral">{badge}</Badge>}
        </RowTop>
        <Excerpt data-colab-thread-excerpt="">{thread.body}</Excerpt>
        <RowTop>
          <Muted title={about}>{about}</Muted>
          <Spacer />
          {replies > 0 && (
            <Muted>
              {repliesLabel(replies)}
              {last === 'agent' && !waiting ? ' · agent last' : ''}
            </Muted>
          )}
        </RowTop>
      </ThreadRow>
    </li>
  );
}

function Conversation({
  thread,
  about,
  initialReply,
  onReplyTextChange,
  onBack,
  onReply,
  onResolve,
  onReopen,
  readOnly = false,
}: {
  thread: Thread;
  about: string;
  initialReply: string;
  onReplyTextChange: (text: string) => void;
  onBack: () => void;
  onReply: (body: string) => Promise<boolean>;
  onResolve: () => void;
  onReopen: () => void;
  readOnly?: boolean;
}) {
  const messagesRef = useRef<HTMLDivElement>(null);
  const messages = [
    { id: 'first', author: thread.author, body: thread.body, createdAt: thread.createdAt },
    ...thread.replies,
  ];
  const count = messages.length;
  // Opening a thread shows its latest message; a new message scrolls into view. A message taller
  // than the pane is shown from its start (author and time), not its last lines.
  useLayoutEffect(() => {
    const pane = messagesRef.current;
    if (!pane) return;
    const last = pane.querySelector<HTMLElement>('[data-colab-message]:last-child');
    pane.scrollTop = last ? latestMessageScroll(pane, last) : pane.scrollHeight;
  }, [thread.id, count]);
  const resolved = thread.status === 'resolved';
  return (
    <>
      <ConversationHead>
        <Line>
          <Button
            variant="ghost"
            size="small"
            padding="small"
            ariaLabel={false}
            data-colab-thread-back=""
            onClick={onBack}
          >
            <ChevronLeftIcon />
            All threads
          </Button>
          <Spacer />
          {resolved && <Badge status="positive">Resolved</Badge>}
          {!readOnly && (
            <Button
              variant="outline"
              size="small"
              ariaLabel={false}
              data-colab-thread-status-toggle={resolved ? 'reopen' : 'resolve'}
              onClick={resolved ? onReopen : onResolve}
            >
              {resolved ? 'Reopen' : 'Resolve'}
            </Button>
          )}
        </Line>
        <About data-colab-thread-about="">{about}</About>
      </ConversationHead>
      <ScrollPane ref={messagesRef} tabIndex={0} role="region" aria-label="Messages" data-colab-thread-messages="">
        <Messages>
          {messages.map((message, index) => (
            <MessageItem
              key={message.id}
              data-colab-message=""
              data-colab-reply={index === 0 ? undefined : message.id}
              data-author={message.author}
            >
              <Line>
                <AuthorName data-author={message.author}>
                  <AuthorIcon author={message.author} />
                  {authorLabel(message.author)}
                </AuthorName>
                <Muted title={fullTime(message.createdAt)}>
                  <time dateTime={message.createdAt}>{timeAgo(message.createdAt)}</time>
                </Muted>
              </Line>
              <Body>{message.body}</Body>
            </MessageItem>
          ))}
        </Messages>
      </ScrollPane>
      {!readOnly && (
        <ReplyBox data-colab-reply-box="">
          <Composer
            key={thread.id}
            name="reply"
            placeholder={resolved ? 'Reply (keeps it resolved)…' : 'Reply…'}
            submitLabel="Reply"
            maxRows={6}
            initial={initialReply}
            onTextChange={onReplyTextChange}
            onSubmit={onReply}
          />
        </ReplyBox>
      )}
    </>
  );
}

export function ThreadSidebar({
  threads,
  items,
  openId,
  onJump,
  onClose,
  onReply,
  onResolve,
  onReopen,
  readOnly = false,
  onCollapse,
  initialFilter = 'open',
  storyName = defaultStoryName,
  zoom: zoomProp,
}: ThreadSidebarProps) {
  useMinuteTick();
  const measuredZoom = useFrameZoom();
  const zoom = zoomProp ?? measuredZoom;
  const [filter, setFilter] = useState<ThreadFilter>(initialFilter);
  const counts = useMemo(() => filterCounts(threads), [threads]);
  const groups = useMemo(() => threadGroups(threads, items, filter), [threads, items, filter]);
  const open = openId ? threads.find((thread) => thread.id === openId) : undefined;
  const replyDrafts = useRef(new Map<string, string>());
  const listRef = useRef<HTMLDivElement>(null);

  // Opening a conversation from its row, or closing it from inside the sidebar (Back, Escape),
  // removes the focused element. Focus then moves to what replaced it: the conversation's messages
  // on open, the thread's row on close. A thread opened or closed from the page (pin, J/K, Escape
  // on the page) leaves focus where it is.
  const focusNext = useRef(false);
  const jumpFromRow = (threadId: string) => {
    focusNext.current = true;
    onJump(threadId);
  };
  const closeFromSidebar = () => {
    focusNext.current = true;
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeFromSidebar();
      return;
    }
    const target = event.target as HTMLElement;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && target.matches('[data-colab-thread-row]')) {
      event.preventDefault();
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-colab-thread-row]') ?? [])];
      const index = rows.indexOf(target);
      rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };

  // The list is hidden while a conversation is shown, which loses its scroll position: keep it.
  const listScroll = useRef(0);
  const isOpen = !!open;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && !isOpen) list.scrollTop = listScroll.current;
  }, [isOpen]);

  const asideRef = useRef<HTMLElement>(null);
  const lastOpen = useRef<string | null>(null);
  useEffect(() => {
    const moveFocus = focusNext.current;
    focusNext.current = false;
    if (open) {
      lastOpen.current = open.id;
      if (moveFocus) {
        asideRef.current?.querySelector<HTMLElement>('[data-colab-thread-messages]')?.focus({ preventScroll: true });
      }
      return;
    }
    const id = lastOpen.current;
    lastOpen.current = null;
    if (!id) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-colab-thread-row="${CSS.escape(id)}"]`);
    if (row && moveFocus) row.focus({ preventScroll: true });
  }, [open]);

  return (
    <Aside
      ref={asideRef}
      aria-label="Threads"
      data-colab-thread-sidebar=""
      data-colab-thread-sidebar-view={open ? 'conversation' : 'list'}
      style={{ width: THREAD_SIDEBAR_WIDTH, zoom: zoom === 1 ? undefined : 1 / zoom }}
      onKeyDown={onKeyDown}
    >
      <Head>
        <CommentIcon aria-hidden />
        <HeadTitle>Threads</HeadTitle>
        <Muted data-colab-thread-total={counts.open}>{openCountLabel(counts.open)}</Muted>
        <Spacer />
        {onCollapse && (
          <Button
            variant="ghost"
            padding="small"
            ariaLabel="Hide threads and stop commenting"
            tooltip="Hide threads and stop commenting (Esc)"
            data-colab-thread-sidebar-collapse=""
            onClick={onCollapse}
          >
            <SidebarAltIcon />
          </Button>
        )}
      </Head>
      {open ? (
        <Pane data-colab-thread={open.id}>
          <Conversation
            thread={open}
            about={threadAbout(open, items, storyName)}
            initialReply={replyDrafts.current.get(open.id) ?? ''}
            onReplyTextChange={(text) => {
              if (text) replyDrafts.current.set(open.id, text);
              else replyDrafts.current.delete(open.id);
            }}
            onBack={closeFromSidebar}
            onReply={(body) => onReply(open.id, body)}
            onResolve={() => void onResolve(open.id)}
            onReopen={() => void onReopen(open.id)}
            readOnly={readOnly}
          />
        </Pane>
      ) : null}
      <Pane hidden={!!open}>
        <FilterBar filter={filter} counts={counts} onChange={setFilter} />
        <ScrollPane
          ref={listRef}
          data-colab-thread-list=""
          role="region"
          aria-label="Thread list"
          tabIndex={-1}
          onScroll={(event) => {
            if (!isOpen) listScroll.current = event.currentTarget.scrollTop;
          }}
        >
          {threads.length === 0 ? (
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
                    {group.threads.map((thread) => (
                      <ThreadRowButton
                        key={thread.id}
                        thread={thread}
                        about={threadAbout(thread, items, storyName)}
                        onJump={jumpFromRow}
                      />
                    ))}
                  </ThreadList>
                </div>
              );
            })
          )}
        </ScrollPane>
      </Pane>
    </Aside>
  );
}
