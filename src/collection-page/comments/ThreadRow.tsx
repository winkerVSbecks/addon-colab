/** A single conversation owns the controlled draft in both the list and the pin card. */
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpIcon, CheckIcon, CrossIcon, DragIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';
import type { Author, Thread } from '../../collection-file';
import { imagesLabel, isImageOnly, messageText, messageWords } from '../../comment-images';
import { type DraftImage, DraftImages, MessageImages, useImagePicker } from './message-images';
import { newReplyId, type ReplyDrafts } from './reply-drafts';
import { CopyLink, MessageText, isRich, useSpokenText } from './MessageText';
import { NonModalPopover } from './NonModalPopover';
import {
  Edited,
  type MessageView,
  OwnMessageBody,
  OwnMessageButtons,
  type OwnMessageProps,
  type OwnMessages,
  useOwnMessages,
} from './OwnMessage';
import { SparkleIcon } from './SparkleIcon';
import { describeTarget, timeAgo } from './comment-pins';
import { repliesLabel, spokenExcerpt, waitingBadge } from './thread-list';
import { authorLabel, handleComposerKey, isComposing, isResolveKey, lengthHint, useMinuteTick } from './thread-ui';

const Card = styled.li(({ theme }) => ({
  position: 'relative',
  margin: '2px 0 6px',
  borderRadius: 6,
  color: theme.base === 'dark' ? theme.color.defaultText : '#2e3338',
  '--muted': theme.base === 'dark' ? theme.textMutedColor : 'hsl(212 10% 40%)',
  fontSize: 14,
  lineHeight: '18px',
  fontWeight: 400,
  transition: 'box-shadow 150ms ease-out',
  '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
  '&:hover, &:focus-within, &[data-colab-thread]': {
    background: theme.background.content,
    boxShadow: theme.base === 'dark' ? '0 0 0 1px ' + theme.appBorderColor : '0 3px 10px rgba(0,0,0,.08)',
  },
  '& [data-row-actions]': {
    position: 'absolute',
    top: 4,
    right: 4,
    display: 'flex',
    // Kept to the row's first line: a press in the middle of even a short row still closes it.
    alignItems: 'flex-start',
    pointerEvents: 'none',
    '& [data-own-message] button, & > [data-colab-copy-link]': { height: 20 },
  },
  '& [data-row-actions] > *': { opacity: 0 },
  '&:hover [data-row-actions] > *, &:focus-within [data-row-actions] > *': { opacity: 1, pointerEvents: 'auto' },
  '& [data-first-message]': {
    padding: '0 8px 0 36px',
    '& p': { margin: '-4px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.45 },
    '&:not(:empty)': { paddingBottom: 8 },
  },
  // `data-shown` keeps what else there is to do with the thread there without hover: it reports something going on.
  '& [data-row-actions] > [data-colab-thread-actions]': { display: 'flex' },
  '& [data-row-actions] > [data-colab-thread-actions][data-shown]': { opacity: 1, pointerEvents: 'auto' },
  '@media (hover: none), (any-pointer: coarse)': {
    '& [data-row-actions] > *': { opacity: 1, pointerEvents: 'auto' },
  },
}));

const Row = styled.button({
  display: 'grid',
  gridTemplateColumns: '20px minmax(0,1fr)',
  gap: '2px 8px',
  alignItems: 'start',
  width: '100%',
  padding: '8px 8px 10px',
  border: 0,
  margin: 0,
  background: 'transparent',
  color: 'inherit',
  borderRadius: 6,
  scrollMarginTop: 36,
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  '&[data-status="resolved"]:not([aria-expanded="true"])': { opacity: 0.6 },
  '& > span': { gridColumn: 2, minWidth: 0, overflowWrap: 'anywhere' },
  '& > span:first-of-type': { gridColumn: 1 },
  '& > [data-row-byline]': { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  '&[aria-expanded="true"] [data-colab-thread-about]:not([data-context])': { display: 'none' },
  '& [data-colab-thread-about]': { minWidth: 0, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' },
  '& time': { marginLeft: 8, color: 'var(--muted)' },
  '& [data-colab-thread-excerpt]': {
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  },
  '&[aria-expanded="true"] [data-colab-thread-excerpt]': { display: 'block', overflow: 'visible' },
  '&[data-text-below] [data-colab-thread-excerpt]': { display: 'none' },
});

const Face = styled.span({
  display: 'inline-grid',
  placeItems: 'center',
  flex: 'none',
  width: 16,
  height: 16,
  borderRadius: '50%',
  background: '#dcd0fc',
  color: '#482984',
  fontSize: 9,
  fontWeight: 700,
  lineHeight: 1,
  '&[data-avatar="agent"]': { background: '#f5f0fa', color: '#723aa6' },
});
export function Avatar({ author, large = false }: { author: Author; large?: boolean }) {
  return (
    <Face data-avatar={author} aria-hidden style={large ? { width: 18, height: 18 } : undefined}>
      {author === 'agent' ? <SparkleIcon size={10} /> : 'Y'}
    </Face>
  );
}

const Action = styled.button(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  minWidth: 28,
  minHeight: 28,
  padding: '6px 7px',
  borderRadius: 4,
  border: 0,
  background: 'transparent',
  color: 'var(--muted)',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  lineHeight: '16px',
  cursor: 'pointer',
  '&:hover:not(:disabled)': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  '&:disabled, &[aria-disabled="true"]': { opacity: 0.5, cursor: 'default' },
  '&[aria-pressed="true"]': { color: theme.base === 'dark' ? '#99d689' : '#448028' },
}));

const Panel = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  width: 320,
  maxWidth: 'var(--discussion-width, calc(100vw - 24px))',
  maxHeight: 'var(--discussion-height, min(560px, 100vh - 24px))',
  overflowY: 'auto',
  '& > *': { flexShrink: 0 },
  '@media (max-width: 640px)': { '& [data-discussion-header] button': { padding: '4px', fontSize: 11 } },
  fontFamily: theme.typography.fonts.base,
  fontSize: 14,
  fontWeight: 400,
  lineHeight: '20px',
  color: theme.base === 'dark' ? theme.color.defaultText : '#2e3338',
  '--muted': theme.base === 'dark' ? theme.textMutedColor : '#5c6570',
  background: theme.background.content,
  borderRadius: 6,
  boxShadow: '0 0 3px rgba(0,0,0,.1), 0 5px 5px rgba(0,0,0,.05)',
  '& > [data-discussion-header]': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    padding: '0 6px',
    borderBottom: '1px solid ' + theme.appBorderColor,
    // The header moves the card (`NonModalPopover`).
    cursor: 'grab',
    userSelect: 'none',
    touchAction: 'none',
    '[data-moving] > &': { cursor: 'grabbing' },
    '& [data-discussion-grip]': { cursor: 'inherit', minWidth: 20, padding: '6px 3px' },
  },
}));

const History = styled.div(({ theme }) => ({
  overflowWrap: 'anywhere',
  lineHeight: '20px',
  '& time': { color: 'var(--muted)' },
  '& p': { margin: 0, whiteSpace: 'pre-wrap' },
  '& [data-author]': { padding: '0 12px 12px 40px' },
  // A message's own buttons show when it is pointed at or used.
  '& [data-own-message]': { marginLeft: 'auto', opacity: 0 },
  '& [data-author]:hover [data-own-message], & [data-own-message]:focus-within': { opacity: 1 },
  '@media (hover: none), (any-pointer: coarse)': { '& [data-own-message]': { opacity: 1 } },
  '& > div:last-child': { paddingBottom: 16 },
  '&[data-colab-thread-messages]': {
    marginLeft: 16,
    borderLeft: '1px solid ' + theme.appBorderColor,
    '& [data-author]': { padding: '0 8px 8px 36px' },
    '& [data-author] > div:first-of-type': { height: '24px', paddingTop: 0 },
  },
  '&[data-pin-messages]': {
    flexShrink: 1,
    minHeight: 64,
    overflowY: 'auto',
    overscrollBehaviorY: 'contain',
    '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
  },
}));

const Earlier = styled(Action)(({ theme }) => ({
  margin: '0 0 6px 28px',
  color: theme.base === 'dark' ? '#91caff' : '#0062b8',
  scrollMarginTop: 36,
}));

const Byline = styled.div({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  marginLeft: -28,
  paddingTop: 6,
  height: 28,
  boxSizing: 'content-box',
  '& b': { marginLeft: 6 },
});
const ReplyBox = styled.div(({ theme }) => ({
  '&[data-colab-reply-box]': {
    position: 'sticky',
    bottom: 0,
    background: theme.background.content,
    borderRadius: '0 0 6px 6px',
    padding: 8,
    boxShadow: '0 -5px 6px -3px ' + theme.background.content,
  },
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '4px 6px 6px 12px',
  '&[data-expanded]': { alignItems: 'flex-start', '& > span': { marginTop: 12 } },
  '& > div': {
    display: 'flex',
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    borderRadius: 6,
    border: '1px solid transparent',
    padding: '1px 5px 1px 11px',
    background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(210 50% 98%)',
  },
  '&[data-expanded] > div': {
    flexWrap: 'wrap',
    '& textarea': { flex: '0 0 100%' },
    justifyContent: 'flex-end',
    padding: '10px 6px 0 12px',
    background: theme.background.content,
    '& button': { margin: '6px 0' },
  },
  '& > div:focus-within': { borderColor: '#0069e0', background: theme.background.content },
  // The text box takes all the width it can: without this it squeezes the button, and its round icon to an oval.
  '& button': { flex: 'none' },
  '& textarea': {
    boxSizing: 'border-box',
    minWidth: 0,
    width: '100%',
    background: 'transparent',
    padding: 0,
    border: 0,
    resize: 'none',
    outline: 'none',
    font: 'inherit',
    lineHeight: '20px',
    color: 'inherit',
    minHeight: 22,
    maxHeight: 'min(120px, 18vh)',
  },
  '& textarea::placeholder': { color: 'var(--muted)', opacity: 1 },
  '& small': {
    flex: '1 1 100px',
    minWidth: 0,
    overflowWrap: 'anywhere',
    lineHeight: '16px',
    color: 'var(--muted)',
    '&[data-over]': { color: theme.base === 'dark' ? '#ffad9e' : '#b42318' },
  },
}));

function When({ iso }: { iso: string }) {
  return (
    <time title={new Date(iso).toLocaleString()} dateTime={iso}>
      {timeAgo(iso).replace(' min', 'm').replace(' h', 'h').replace(' d', 'd')}
    </time>
  );
}

const PREVIEW_REPLIES = 3;

interface MessagesProps {
  thread: Thread;
  own?: OwnMessages;
}

function Message({
  message,
  popup = false,
  thread,
  own,
}: MessagesProps & { message: Thread['replies'][number]; popup?: boolean }) {
  const view: MessageView = popup ? 'pin' : 'row';
  return (
    <div
      data-colab-message={popup ? undefined : ''}
      data-colab-reply={popup ? undefined : message.id}
      data-author={message.author}
    >
      <Byline>
        <Avatar author={message.author} />
        <b>{authorLabel(message.author)}</b>
        <When iso={message.createdAt} />
        <Edited at={message.editedAt} />
        {own?.can(message) && (
          <OwnMessageButtons own={own} message={message} view={view} first={message.id === thread.id} />
        )}
      </Byline>
      <OwnMessageBody own={own} thread={thread} messageId={message.id} view={view}>
        {!isImageOnly(message) && (
          <p>
            <MessageText text={message.body} />
          </p>
        )}
      </OwnMessageBody>
      <MessageImages images={message.images} />
    </div>
  );
}

function Replies({ thread, own, showAll, toggle }: MessagesProps & { showAll: boolean; toggle: () => void }) {
  const id = useId();
  const earlier = thread.replies.length - PREVIEW_REPLIES;
  if (!thread.replies.length) return null;
  return (
    <History data-colab-thread-messages="">
      {earlier > 0 && (
        <Earlier type="button" aria-expanded={showAll} aria-controls={id} onClick={toggle}>
          {showAll ? 'Show fewer replies' : 'Show ' + earlier + ' earlier ' + (earlier === 1 ? 'reply' : 'replies')}
        </Earlier>
      )}
      {earlier > 0 && (
        <div id={id} hidden={!showAll} style={{ padding: 0 }}>
          {showAll &&
            thread.replies
              .slice(0, earlier)
              .map((message) => <Message key={message.id} message={message} thread={thread} own={own} />)}
        </div>
      )}
      {thread.replies.slice(-PREVIEW_REPLIES).map((message) => (
        <Message key={message.id} message={message} thread={thread} own={own} />
      ))}
    </History>
  );
}

function PinMessages({ thread, own }: MessagesProps) {
  return (
    <History
      data-pin-messages=""
      role="region"
      aria-label="Messages"
      aria-description={
        own ? 'Tab goes to Reply. Shift+Tab from there goes to the buttons and links in messages' : undefined
      }
      tabIndex={0}
      onKeyDown={(event) => {
        // Past the messages' own buttons and links, however many there are: they come before Reply, latest first.
        if (event.key !== 'Tab' || event.shiftKey || event.target !== event.currentTarget) return;
        const reply = event.currentTarget
          .closest('[data-colab-discussion]')
          ?.querySelector<HTMLElement>('[data-colab-composer="pin-reply"]');
        if (!reply) return;
        event.preventDefault();
        reply.focus({ preventScroll: true });
      }}
    >
      {[thread, ...thread.replies].map((message) => (
        <Message key={message.id} message={message} thread={thread} own={own} popup />
      ))}
    </History>
  );
}

interface ReplyProps {
  text: string;
  images?: readonly DraftImage[];
  busy: boolean;
  error?: string;
  onChange: (text: string) => void;
  onImages: (images: DraftImage[]) => void;
  onSend: () => Promise<boolean | undefined> | undefined;
}
function Reply({
  text,
  images,
  busy,
  error,
  onChange,
  onImages,
  onSend,
  row,
  popup = false,
}: ReplyProps & { row: React.RefObject<HTMLButtonElement | null>; popup?: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const hint = lengthHint(text);
  const picker = useImagePicker({ images, onChange: onImages, disabled: busy });
  const message = error ? 'Reply not confirmed. Try again.' : (picker.error ?? hint?.message);
  const hintId = useId();
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
    // Grow within the list. Never scroll the page or the canvas while editing.
    const list = el.closest<HTMLElement>('[data-colab-thread-list]');
    const box = el.closest('[data-colab-reply-box]');
    if (list && box && el.ownerDocument.activeElement === el) {
      const view = list.getBoundingClientRect();
      const delta = box.getBoundingClientRect().bottom - view.bottom;
      if (delta > 0) list.scrollTop += Math.ceil((delta * list.offsetHeight) / view.height);
    }
  }, [text, images]);
  const disabled = busy || picker.reading || !messageText(text, images) || !!hint?.over;
  const name = popup ? 'pin-reply' : 'reply';
  const focusThread = () => {
    const messages = field.current
      ?.closest('[data-colab-discussion]')
      ?.querySelector<HTMLElement>('[data-pin-messages]');
    const target = popup ? messages : row.current;
    target?.focus({ preventScroll: true });
    return target;
  };
  const send = (retryFocusFrom?: HTMLElement | null) => {
    const editor = field.current;
    if (disabled || !editor) return;
    void onSend()?.then((ok) => {
      const active = editor.ownerDocument.activeElement;
      if (ok && active === editor) focusThread();
      // Keep a failed draft ready to edit if the user is still at the focus target we chose.
      if (ok === false && active === retryFocusFrom) editor.focus({ preventScroll: true });
    });
  };
  return (
    <ReplyBox data-colab-reply-box={popup ? undefined : ''} data-expanded={text || images?.length ? '' : undefined}>
      <Avatar author="user" />
      <div {...picker.box}>
        <textarea
          ref={field}
          rows={1}
          readOnly={busy}
          value={text}
          placeholder="Reply"
          aria-label="Reply"
          aria-describedby={message ? hintId : undefined}
          aria-invalid={hint?.over}
          data-colab-composer={name}
          onChange={(e) => onChange(e.target.value)}
          onPaste={picker.onPaste}
          onKeyDown={(event) => {
            // Escape leaves the box for the conversation it is in. From there, Escape closes the thread.
            if (event.key === 'Escape' && !isComposing(event.nativeEvent) && focusThread()) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            handleComposerKey(event, send);
          }}
        />
        <DraftImages images={images} onRemove={picker.remove} disabled={busy} />
        {message && (
          <small
            id={hintId}
            data-colab-length={name}
            title={error}
            data-over={hint?.over || error || picker.error ? '' : undefined}
            aria-live="polite"
          >
            {message}
          </small>
        )}
        {picker.picker}
        <Action
          type="button"
          aria-label="Reply"
          title="Reply (Enter)"
          data-colab-submit={name}
          disabled={disabled}
          onClick={(event) => {
            // The button becomes disabled while saving. Keep keyboard focus in the conversation.
            const button = event.currentTarget;
            send(button.ownerDocument.activeElement === button ? focusThread() : undefined);
          }}
        >
          <ArrowUpIcon
            size={18}
            style={{ border: '1px solid currentColor', borderRadius: '50%', boxSizing: 'border-box', padding: 2 }}
          />
        </Action>
      </div>
    </ReplyBox>
  );
}

// One transient buffer per thread, shared by both composers. Only its own row rerenders on input.
function useReply(thread: Thread, drafts: ReplyDrafts, onReply: RowProps['onReply']): ReplyProps {
  const [, refresh] = React.useReducer((n) => n + 1, 0);
  const saved = drafts.get(thread);
  // An echo can precede the response, arrive after a timeout, or be in the first
  // snapshot on return. Identical text alone never identifies a submitted reply.
  const confirmed =
    saved?.replyId &&
    thread.replies.some(
      (r) =>
        r.id === saved.replyId &&
        r.author === 'user' &&
        r.body === messageText(saved.text, saved.images) &&
        (r.images?.length ?? 0) === (saved.images?.length ?? 0),
    );
  const draft = confirmed ? undefined : saved;
  useLayoutEffect(() => {
    if (confirmed && drafts.get(thread) === saved) drafts.delete(thread);
  }, [drafts, thread, confirmed, saved]);
  const pending = draft?.pending;
  React.useEffect(() => {
    if (pending) void pending.then(refresh);
  }, [pending]);
  /** An edited message is a new one: it gets its own reply id when it is sent. */
  const edit = (next: { text: string; images?: DraftImage[] }) => {
    if (next.text || next.images?.length) drafts.set(thread, next);
    else drafts.delete(thread);
    refresh();
  };
  return {
    text: draft?.text ?? '',
    images: draft?.images,
    busy: !!pending,
    error: draft?.error,
    onChange(text) {
      edit({ text, images: draft?.images });
    },
    onImages(images) {
      edit({ text: draft?.text ?? '', images });
    },
    onSend() {
      const body = messageText(draft?.text ?? '', draft?.images);
      if (!draft || draft.pending || !body) return;
      delete draft.error;
      draft.replyId ??= newReplyId();
      draft.pending = onReply(thread.id, body, draft.replyId, draft.images)
        .then((ok) => {
          if (!ok) {
            draft.error = 'Reply not saved';
            return drafts.get(thread) === draft ? false : undefined;
          }
          if (drafts.get(thread) === draft) drafts.delete(thread);
          return drafts.get(thread) ? undefined : true;
        })
        .catch((error: unknown) => {
          // This feedback belongs to the submitted buffer, even after leaving the page.
          draft.error = error instanceof Error ? error.message : 'Reply not saved';
          return drafts.get(thread) === draft ? false : undefined;
        })
        .finally(() => {
          delete draft.pending;
        });
      refresh();
      return draft.pending;
    },
  };
}

interface RowProps extends OwnMessageProps {
  thread: Thread;
  about: string;
  /** Before what the thread is about. */
  lead?: React.ReactNode;
  /** `lead` in words, first in the row's spoken label. */
  leadLabel?: string;
  /** After it: something to know about the element. */
  note?: string;
  /** What became of the user's last comment on its way to the agent (`deliveryLabel`). */
  delivery?: string;
  /** Shown first in the expanded thread, such as what to do about `note`. */
  extra?: React.ReactNode;
  /** The link to the thread. Without it, no Copy link. */
  link?: string;
  /** Beside Resolve: one small control for something else to do with the thread. */
  actions?: React.ReactNode;
  /** `actions` shows without pointing at the thread, because it reports something going on. */
  actionsShown?: boolean;
  expanded: boolean;
  pin?: HTMLElement | null;
  readOnly: boolean;
  onToggle: () => void;
  onStatus: () => Promise<boolean> | void;
  drafts: ReplyDrafts;
  onReply: (id: string, text: string, replyId: string, images?: readonly DraftImage[]) => Promise<boolean>;
}
/** Resolve or Reopen: its button, and `R` for whatever contains it. */
function useStatus(thread: Thread, readOnly: boolean, onStatus: RowProps['onStatus']) {
  const [saving, setSaving] = useState(false);
  const resolved = thread.status === 'resolved';
  const label = resolved ? 'Reopen' : 'Resolve';
  const changeStatus = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onStatus();
    } finally {
      setSaving(false);
    }
  };
  const canResolve = !readOnly && !resolved;
  const status = !readOnly && (
    <Action
      type="button"
      aria-pressed={resolved}
      aria-label={label}
      title={canResolve ? 'Resolve (R)' : label}
      aria-keyshortcuts={canResolve ? 'R' : undefined}
      aria-disabled={saving}
      data-colab-thread-status-toggle={resolved ? 'reopen' : 'resolve'}
      onClick={changeStatus}
    >
      <CheckIcon size={14} />
      {resolved ? 'Resolved' : 'Resolve'}
    </Action>
  );
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!canResolve || !isResolveKey(event.nativeEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    void changeStatus();
  };
  return { status, onKeyDown };
}

interface DiscussionProps {
  thread: Thread;
  about: string;
  pin: HTMLElement;
  status: React.ReactNode;
  link?: string;
  /** After `status`. */
  actions?: React.ReactNode;
  /** First in the card, such as what to do about a detached pin. */
  extra?: React.ReactNode;
  /** What became of the last comment on its way to the agent. */
  delivery?: React.ReactNode;
  /** Without it the thread can only be read. */
  reply?: ReplyProps;
  own: OwnMessages;
  row: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

/** The whole conversation, in a card at its pin. */
function Discussion({
  thread,
  about,
  pin,
  status,
  link,
  actions,
  extra,
  delivery,
  reply,
  own,
  row,
  onClose,
}: DiscussionProps) {
  const close = () => {
    onClose();
    pin.focus({ preventScroll: true });
  };
  return (
    <NonModalPopover
      anchor={pin}
      clip={pin.closest('[data-colab-collection-scroller]')}
      ariaLabel={'Discussion on ' + about}
      discussion
      onClose={(reason, target) => {
        // The sidebar shows the same thread, so using it or opening and closing it keeps the card.
        if (reason === 'outside' && target?.closest('[data-colab-thread-sidebar], [data-colab-thread-list-toggle]'))
          return;
        onClose();
      }}
    >
      <Panel data-colab-discussion={thread.id}>
        <div data-discussion-header="">
          <Action
            type="button"
            aria-label="Move this discussion"
            aria-description="Arrow keys move it, Enter puts it back beside its pin"
            title="Drag to move. Double-click to put it back"
            data-discussion-grip=""
          >
            <DragIcon size={12} />
          </Action>
          {status}
          {actions}
          {link && (
            <CopyLink
              url={link}
              what="this comment"
              size={14}
              style={{ marginLeft: 'auto', minWidth: 28, height: 28 }}
            />
          )}
          <Action
            type="button"
            style={{ marginLeft: link ? undefined : 'auto' }}
            aria-label="Close thread"
            onClick={close}
          >
            <CrossIcon size={14} />
          </Action>
        </div>
        {extra}
        <PinMessages thread={thread} own={own} />
        {delivery}
        {reply && <Reply {...reply} row={row} popup />}
      </Panel>
    </NonModalPopover>
  );
}

type PinDiscussionProps = Pick<
  RowProps,
  | 'thread'
  | 'about'
  | 'link'
  | 'extra'
  | 'actions'
  | 'readOnly'
  | 'onStatus'
  | 'drafts'
  | 'onReply'
  | 'onEdit'
  | 'onDelete'
> & {
  pin: HTMLElement;
  delivery?: React.ReactNode;
  onClose: () => void;
};

/** The open thread at its pin while the sidebar, whose row otherwise owns the card, is closed. */
export function PinDiscussion({
  thread,
  about,
  link,
  extra,
  actions,
  readOnly,
  onStatus,
  drafts,
  onReply,
  onEdit,
  onDelete,
  pin,
  delivery,
  onClose,
}: PinDiscussionProps) {
  useMinuteTick();
  const reply = useReply(thread, drafts, onReply);
  const own = useOwnMessages(thread, drafts, readOnly, { onEdit, onDelete });
  const { status, onKeyDown } = useStatus(thread, readOnly, onStatus);
  const row = useRef<HTMLButtonElement>(null);
  return (
    // The card is in a portal: its key presses still reach this element.
    <div style={{ display: 'contents' }} onKeyDown={onKeyDown}>
      <Discussion
        thread={thread}
        about={about}
        pin={pin}
        status={status}
        link={link}
        actions={actions}
        extra={extra}
        delivery={delivery}
        reply={readOnly ? undefined : reply}
        own={own}
        row={row}
        onClose={onClose}
      />
    </div>
  );
}

export function ThreadRow({
  thread,
  about,
  lead,
  leadLabel,
  note,
  delivery,
  extra,
  link,
  actions,
  actionsShown,
  expanded,
  pin,
  readOnly,
  onToggle,
  onStatus,
  drafts,
  onReply,
  onEdit,
  onDelete,
}: RowProps) {
  const reply = useReply(thread, drafts, onReply);
  const own = useOwnMessages(thread, drafts, readOnly, { onEdit, onDelete });
  const { status, onKeyDown } = useStatus(thread, readOnly, onStatus);
  const [showAll, setShowAll] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!expanded && showAll) setShowAll(false);
  }, [expanded, showAll]);
  const resolved = thread.status === 'resolved';
  const count = thread.replies.length;
  const badge = waitingBadge(thread);
  const region = useId();
  const ownButtons = expanded && own.can(thread);
  const editingFirst = expanded && own.edit?.messageId === thread.id && own.edit.view === 'row';
  // The row is a button, which can't hold links or text to select: with links or formatting, its text is under it
  // while it is open.
  const rich = expanded && isRich(thread.body);
  const spoken = useSpokenText();
  return (
    <Card data-thread-id={thread.id} data-colab-thread={expanded ? thread.id : undefined} onKeyDown={onKeyDown}>
      <Row
        ref={row}
        type="button"
        data-colab-thread-row={thread.id}
        data-status={thread.status}
        data-text-below={editingFirst || rich ? '' : undefined}
        data-waiting={badge ? '' : undefined}
        aria-expanded={expanded}
        aria-controls={expanded ? region : undefined}
        aria-label={
          (leadLabel ? leadLabel + '. ' : '') +
          authorLabel(thread.author) +
          ': ' +
          spokenExcerpt(spoken(messageWords(thread))) +
          '. ' +
          about +
          (note ? ', ' + note.toLowerCase() : '') +
          '. ' +
          (count ? repliesLabel(count) : 'No replies') +
          (badge ? ', waiting on you' : '') +
          (delivery ? ', ' + delivery.toLowerCase() : '') +
          (resolved ? ', resolved' : '')
        }
        onClick={onToggle}
      >
        <Avatar author={thread.author} large />
        <span
          data-row-byline=""
          style={{
            paddingRight:
              (readOnly ? 0 : 76) + (ownButtons ? 48 : 0) + (expanded && link ? 34 : 0) + (actions ? 32 : 0),
          }}
        >
          <b>{authorLabel(thread.author)}</b>
          <When iso={thread.createdAt} /> <Edited at={thread.editedAt} />
        </span>
        <span
          data-colab-thread-excerpt=""
          data-colab-message={expanded && !rich ? '' : undefined}
          data-author={thread.author}
        >
          {expanded && isImageOnly(thread) ? null : <MessageText text={messageWords(thread)} plain />}
        </span>
        <span
          style={{ fontSize: 12, lineHeight: '16px', color: 'var(--muted)', marginTop: 2 }}
          data-colab-thread-about=""
          data-context={resolved || delivery || thread.anchor.type === 'element' ? '' : undefined}
          title={about}
        >
          {lead}
          {[
            !expanded && thread.images && !isImageOnly(thread) ? imagesLabel(thread.images.length) : null,
            count && !expanded ? repliesLabel(count) : null,
            expanded ? null : badge,
            delivery,
            thread.anchor.type === 'element' ? describeTarget(thread.anchor.target) : null,
            note,
            resolved ? 'Resolved' : null,
          ]
            .filter(Boolean)
            .join(' · ') || about}
        </span>
      </Row>
      {(status || actions || ownButtons || (expanded && link)) && (
        <div data-row-actions="">
          {ownButtons && <OwnMessageButtons own={own} message={thread} view="row" first />}
          {expanded && link && <CopyLink url={link} what="this comment" />}
          {actions && (
            <span data-colab-thread-actions="" data-shown={actionsShown ? '' : undefined}>
              {actions}
            </span>
          )}
          {status}
        </div>
      )}
      {expanded && (
        <div id={region} style={{ display: 'contents' }}>
          <div data-first-message="">
            <OwnMessageBody own={own} thread={thread} messageId={thread.id} view="row">
              {rich && (
                <p data-colab-message="" data-author={thread.author}>
                  <MessageText text={thread.body} />
                </p>
              )}
            </OwnMessageBody>
          </div>
          {thread.images && (
            <div style={{ padding: '0 8px 8px 36px', marginTop: rich || editingFirst || own.removing ? 0 : -6 }}>
              <MessageImages images={thread.images} />
            </div>
          )}
          {extra}
          <Replies thread={thread} own={own} showAll={showAll} toggle={() => setShowAll((v) => !v)} />
          {!readOnly && <Reply {...reply} row={row} />}
          {pin && (
            <Discussion
              thread={thread}
              about={about}
              pin={pin}
              status={status}
              link={link}
              actions={actions}
              reply={readOnly ? undefined : reply}
              own={own}
              row={row}
              onClose={onToggle}
            />
          )}
        </div>
      )}
    </Card>
  );
}
