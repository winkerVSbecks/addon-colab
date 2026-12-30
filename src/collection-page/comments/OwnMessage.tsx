/**
 * Changing and deleting the user's own messages in a thread: the two buttons beside one, the box its text is
 * changed in, and the question before it is deleted. `ThreadRow` puts them in the list and in the card at a pin.
 */
import React, { useId, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { EditIcon, TrashIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';
import type { Thread } from '../../collection-file';
import { isImageOnly, messageText } from '../../comment-images';
import type { ReplyDrafts } from './reply-drafts';
import { repliesLabel } from './thread-list';
import { handleComposerKey, lengthHint } from './thread-ui';

/** Where a message is shown: the list, or the card at its pin. Both can show the same thread. */
export type MessageView = 'row' | 'pin';

export interface OwnMessageProps {
  /** Saves a message's new text; its id is the thread's for the first one. Without it, no Edit. */
  onEdit?: (threadId: string, messageId: string, body: string) => Promise<boolean>;
  /** Deletes a message, and with the first one its thread. Without it, no Delete. */
  onDelete?: (threadId: string, messageId: string) => Promise<boolean>;
}

type OwnMessage = Pick<Thread, 'id' | 'body' | 'images'>;

interface Doomed {
  messageId: string;
  view: MessageView;
  busy?: boolean;
  error?: string;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What is being done to the user's messages in a thread. `readOnly`: nothing can be. */
export function useOwnMessages(
  thread: Thread,
  drafts: ReplyDrafts,
  readOnly: boolean,
  { onEdit, onDelete }: OwnMessageProps,
) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [doomed, setDoomed] = useState<Doomed | null>(null);
  /** The button to focus once it is back, after its box or question closed. */
  const returnTo = useRef<string | null>(null);
  const has = (id: string) => id === thread.id || thread.replies.some((reply) => reply.id === id);
  const saved = drafts.edits.get(thread);
  const edit = !readOnly && onEdit && saved && has(saved.messageId) ? saved : undefined;
  const removing = !readOnly && doomed && has(doomed.messageId) ? doomed : undefined;

  const stopEdit = () => {
    if (edit) returnTo.current = `${edit.view} ${edit.messageId} edit`;
    drafts.edits.delete(thread);
    refresh();
  };
  return {
    edit,
    removing,
    returnTo,
    canEdit: !!onEdit,
    canDelete: !!onDelete,
    /** Whether a message gets its buttons: the user wrote it, and nothing else in the thread is being changed. */
    can: (message: { author: string }) =>
      !readOnly && message.author === 'user' && !!(onEdit || onDelete) && !edit && !removing,
    startEdit(message: OwnMessage, view: MessageView) {
      const text = isImageOnly(message) ? '' : message.body;
      drafts.edits.set(thread, { messageId: message.id, text, original: text, images: message.images, view });
      refresh();
    },
    changeEdit(text: string) {
      if (edit) drafts.edits.set(thread, { ...edit, text, error: undefined });
      refresh();
    },
    stopEdit,
    async saveEdit() {
      if (!edit || edit.busy || !onEdit) return;
      const text = messageText(edit.text, edit.images);
      if (!text) return;
      if (edit.text.trim() === edit.original.trim()) return stopEdit();
      const sent = { ...edit, busy: true, error: undefined };
      drafts.edits.set(thread, sent);
      refresh();
      let error: string | undefined;
      try {
        if (!(await onEdit(thread.id, edit.messageId, text))) error = 'The change was not saved. Try again.';
      } catch (reason) {
        error = reasonOf(reason);
      }
      if (drafts.edits.get(thread) !== sent) return;
      if (error) {
        drafts.edits.set(thread, { ...edit, error });
        refresh();
      } else stopEdit();
    },
    askDelete: (messageId: string, view: MessageView) => setDoomed({ messageId, view }),
    keep() {
      if (removing) returnTo.current = `${removing.view} ${removing.messageId} delete`;
      setDoomed(null);
    },
    async confirmDelete() {
      if (!removing || removing.busy || !onDelete) return;
      setDoomed({ ...removing, busy: true, error: undefined });
      let error: string | undefined;
      try {
        if (!(await onDelete(thread.id, removing.messageId))) error = 'The comment was not deleted. Try again.';
      } catch (reason) {
        error = reasonOf(reason);
      }
      setDoomed(error ? { ...removing, error } : null);
    },
  };
}
export type OwnMessages = ReturnType<typeof useOwnMessages>;

const IconButton = styled.button(({ theme }) => ({
  display: 'inline-grid',
  placeItems: 'center',
  width: 24,
  height: 24,
  margin: 0,
  padding: 0,
  border: 0,
  borderRadius: 4,
  background: 'transparent',
  color: 'var(--muted)',
  cursor: 'pointer',
  '&:hover': { background: theme.base === 'dark' ? theme.background.hoverable : 'hsl(212 30% 95%)' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: -2 },
}));

const Buttons = styled.span({ display: 'inline-flex', flex: 'none' });

/** Edit and Delete, for a message the user wrote. */
export function OwnMessageButtons({
  own,
  message,
  view,
  first,
}: {
  own: OwnMessages;
  message: OwnMessage;
  view: MessageView;
  /** The thread's first message: deleting it deletes the thread. */
  first: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const { returnTo } = own;
  useLayoutEffect(() => {
    const [where, id, button] = returnTo.current?.split(' ') ?? [];
    if (where !== view || id !== message.id) return;
    returnTo.current = null;
    box.current?.querySelector<HTMLElement>(`[data-colab-message-${button}]`)?.focus({ preventScroll: true });
  }, [returnTo, view, message.id]);
  const what = first ? 'comment' : 'reply';
  return (
    <Buttons ref={box} data-own-message="">
      {own.canEdit && (
        <IconButton
          type="button"
          aria-label={`Edit ${what}`}
          title="Edit"
          data-colab-message-edit={message.id}
          onClick={() => own.startEdit(message, view)}
        >
          <EditIcon size={12} />
        </IconButton>
      )}
      {own.canDelete && (
        <IconButton
          type="button"
          aria-label={`Delete ${what}`}
          title="Delete"
          data-colab-message-delete={message.id}
          onClick={() => own.askDelete(message.id, view)}
        >
          <TrashIcon size={12} />
        </IconButton>
      )}
    </Buttons>
  );
}

const Box = styled.div(({ theme }) => ({
  marginTop: 4,
  padding: 8,
  borderRadius: 6,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.background.content,
  '&:focus-within': { borderColor: '#0069e0' },
  '& textarea': {
    display: 'block',
    boxSizing: 'border-box',
    width: '100%',
    minHeight: 42,
    maxHeight: 'min(200px, 30vh)',
    padding: 0,
    border: 0,
    outline: 'none',
    resize: 'none',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    lineHeight: '20px',
  },
  '& small': {
    display: 'block',
    marginTop: 4,
    fontSize: 12,
    lineHeight: '16px',
    color: 'var(--muted)',
    '&[data-over]': { color: theme.base === 'dark' ? '#ffad9e' : '#b42318' },
  },
}));

const Choices = styled.div({ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 });

const Choice = styled.button(({ theme }) => ({
  minHeight: 28,
  margin: 0,
  padding: '0 10px',
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: 4,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  '&[data-kind="save"]': { background: '#0069e0', borderColor: '#0069e0', color: '#fff' },
  '&[data-kind="delete"]': { background: '#c62d1f', borderColor: '#c62d1f', color: '#fff' },
  '&:focus-visible': { outline: '2px solid #0069e0', outlineOffset: 2 },
  '&:disabled': { opacity: 0.5, cursor: 'default' },
}));

/** Escape closes the box, not the thread it is in. */
const onEscape = (close: () => void) => (event: React.KeyboardEvent) => {
  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  close();
};

/** The message's text, being changed. */
function EditBox({ own }: { own: OwnMessages }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const { text, images, busy, error } = own.edit!;
  const hint = lengthHint(text);
  const hintId = useId();
  useLayoutEffect(() => {
    const el = field.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.closest('[data-colab-message-box]')?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const blocked = busy || !messageText(text, images) || !!hint?.over;
  const note = error ?? hint?.message;
  return (
    <Box data-colab-message-box="edit" onKeyDown={onEscape(own.stopEdit)}>
      <textarea
        ref={field}
        rows={2}
        value={text}
        readOnly={busy}
        aria-label="Edit comment"
        aria-invalid={hint?.over}
        aria-describedby={note ? hintId : undefined}
        data-colab-composer="edit"
        onChange={(event) => own.changeEdit(event.target.value)}
        onKeyDown={(event) => handleComposerKey(event, () => !blocked && void own.saveEdit())}
      />
      {note && (
        <small id={hintId} data-over={error || hint?.over ? '' : undefined} aria-live="polite">
          {note}
        </small>
      )}
      <Choices>
        <Choice type="button" data-colab-cancel="edit" onClick={own.stopEdit}>
          Cancel
        </Choice>
        <Choice
          type="button"
          data-kind="save"
          data-colab-submit="edit"
          disabled={blocked}
          onClick={() => void own.saveEdit()}
        >
          Save
        </Choice>
      </Choices>
    </Box>
  );
}

/** Asks before a message goes, as nothing brings it back. */
function DeleteQuestion({ own, first, replies }: { own: OwnMessages; first: boolean; replies: number }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const label = useId();
  const { busy, error } = own.removing!;
  useLayoutEffect(() => {
    cancel.current?.focus({ preventScroll: true });
    cancel.current?.closest('[data-colab-message-box]')?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <Box data-colab-message-box="delete" role="group" aria-labelledby={label} onKeyDown={onEscape(own.keep)}>
      <span id={label}>
        {!first
          ? 'Delete this reply?'
          : replies
            ? `Delete this comment and its ${repliesLabel(replies)}?`
            : 'Delete this comment?'}
      </span>
      {error && (
        <small data-over="" role="alert">
          {error}
        </small>
      )}
      <Choices>
        <Choice ref={cancel} type="button" data-colab-cancel="delete" onClick={own.keep}>
          Cancel
        </Choice>
        <Choice
          type="button"
          data-kind="delete"
          data-colab-submit="delete"
          aria-disabled={busy}
          onClick={(event) => {
            // The message goes with its box: focus stays in the conversation.
            const button = event.currentTarget;
            const thread =
              button.closest('[data-colab-discussion]')?.querySelector<HTMLElement>('[data-pin-messages]') ??
              button.closest('[data-thread-id]')?.querySelector<HTMLElement>('[data-colab-thread-row]');
            if (button.ownerDocument.activeElement === button) thread?.focus({ preventScroll: true });
            void own.confirmDelete();
          }}
        >
          Delete
        </Choice>
      </Choices>
    </Box>
  );
}

/** What is being done to `message` in this view: `text` is replaced by its edit box, and Delete asks below it. */
export function OwnMessageBody({
  own,
  thread,
  messageId,
  view,
  children,
}: {
  own: OwnMessages | undefined;
  thread: Thread;
  messageId: string;
  view: MessageView;
  children?: React.ReactNode;
}) {
  const here = (at?: { messageId: string; view: MessageView }) => at?.messageId === messageId && at.view === view;
  if (own && here(own.edit)) return <EditBox own={own} />;
  return (
    <>
      {children}
      {own && here(own.removing) && (
        <DeleteQuestion own={own} first={messageId === thread.id} replies={thread.replies.length} />
      )}
    </>
  );
}

/** Beside a message's time, once its text was changed. */
export function Edited({ at }: { at?: string }) {
  if (!at) return null;
  return (
    <span
      data-colab-message-edited=""
      title={`Edited ${new Date(at).toLocaleString()}`}
      style={{ color: 'var(--muted)' }}
    >
      (edited)
    </span>
  );
}
