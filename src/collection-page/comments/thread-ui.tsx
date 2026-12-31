/**
 * Pieces shared by the new-thread composer on a pin (`FrameComments`) and the thread sidebar
 * (`ThreadSidebar`): who wrote a message, and a text box with its send button.
 */
import React, { useEffect, useId, useState } from 'react';

import { Button, Form } from 'storybook/internal/components';
import { UserIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { messageText } from '../../comment-images';
import { type Author, MAX_MESSAGE_LENGTH } from '../../collection-file';
import { type DraftImage, DraftImages, useImagePicker } from './message-images';
import { SparkleIcon } from './SparkleIcon';
import { isTyping } from './use-threads';

export function authorLabel(author: Author): string {
  return author === 'agent' ? 'Agent' : 'You';
}

export function AuthorIcon({ author }: { author: Author }) {
  return author === 'agent' ? <SparkleIcon aria-hidden /> : <UserIcon aria-hidden />;
}

/** Re-renders every minute, so "5 min ago" stays true. */
export function useMinuteTick() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
}

/** Scrolls only the thread list, and only as far as the card needs to clear the sticky group title. */
export function revealInList(card: Element, list: HTMLElement) {
  const rect = card.getBoundingClientRect();
  const view = list.getBoundingClientRect();
  const scale = view.height / list.offsetHeight || 1;
  const top = view.top + 28 * scale;
  if (rect.top < top || rect.bottom > view.bottom)
    list.scrollTop += (rect.top < top ? rect.top - top : Math.min(rect.top - top, rect.bottom - view.bottom)) / scale;
}

/** The agent's colour, readable as text on the theme's content background. */
export const agentText = (theme: { base?: string; color: { purple: string } }) =>
  theme.base === 'dark' ? '#c9a2f2' : theme.color.purple;

export const AuthorName = styled.span(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  fontWeight: theme.typography.weight.bold,
  '&[data-author="agent"]': { color: agentText(theme) },
  '& svg': { width: 12, height: 12 },
}));

export const Muted = styled.span(({ theme }) => ({
  minWidth: 0,
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}));

/** The new-thread composer's box inside its popover: what it is about, then the text box. */
export const ComposerCard = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  width: 300,
  maxHeight: 420,
  padding: 12,
  boxSizing: 'border-box',
  overflowY: 'auto',
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
  lineHeight: '18px',
  color: theme.color.defaultText,
  '& textarea': { width: '100%', boxSizing: 'border-box', fontFamily: 'inherit' },
}));

const Box = styled.div({ display: 'flex', flexDirection: 'column', gap: 8 });
const Actions = styled.div({
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'center',
  gap: 6,
  '& > [data-colab-add-image]': { marginRight: 'auto' },
});

const Count = styled.span(({ theme }) => ({
  marginRight: 'auto',
  minWidth: 0,
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
  fontVariantNumeric: 'tabular-nums',
  '&[data-over]': { color: theme.base === 'dark' ? '#ff8a80' : theme.color.negativeText },
}));

/** From this many characters on, the text box shows how many are left. */
const COUNT_FROM = Math.round(MAX_MESSAGE_LENGTH * 0.9);
const formatCount = (count: number) => count.toLocaleString('en-US');

/** What the counter under a text box says, or null while the text is well under the limit. */
export function lengthHint(text: string): { over: boolean; message: string } | null {
  const length = text.trim().length;
  if (length < COUNT_FROM) return null;
  if (length > MAX_MESSAGE_LENGTH) {
    const over = length - MAX_MESSAGE_LENGTH;
    return {
      over: true,
      message: `${formatCount(over)} ${over === 1 ? 'character' : 'characters'} over the ${formatCount(MAX_MESSAGE_LENGTH)} limit`,
    };
  }
  return { over: false, message: `${formatCount(length)} / ${formatCount(MAX_MESSAGE_LENGTH)}` };
}

export function isResolveKey(event: KeyboardEvent) {
  return (
    event.key === 'r' &&
    !event.defaultPrevented &&
    !event.repeat &&
    !event.shiftKey &&
    !isComposing(event) &&
    !isTyping(event)
  );
}

export function isComposing(event: KeyboardEvent) {
  // WebKit can end composition just before dispatching the Enter that confirms it.
  return event.isComposing || event.keyCode === 229;
}

export function handleComposerKey(event: React.KeyboardEvent, submit: () => void) {
  const composing = isComposing(event.nativeEvent);
  if (event.key === 'Escape' && !composing) return;
  event.stopPropagation();
  if (event.key !== 'Enter' || event.shiftKey || composing) return;
  event.preventDefault();
  if (!event.repeat) submit();
}

/** A text box and a primary button: the new-thread composer and the reply box. ⌘/Ctrl+Enter sends. */
export function Composer({
  name,
  placeholder,
  submitLabel,
  initial = '',
  initialImages = [],
  autoFocus,
  maxRows = 8,
  blocked = false,
  readOnly = false,
  onSubmit,
  onCancel,
  onTextChange,
  onImagesChange,
}: {
  name: string;
  placeholder: string;
  submitLabel: string;
  initial?: string;
  initialImages?: DraftImage[];
  autoFocus?: boolean;
  maxRows?: number;
  /** Cannot be sent now; the text can still be written. */
  blocked?: boolean;
  /** The text cannot be changed now, as while what it says is being saved. */
  readOnly?: boolean;
  /** `body` is never empty: with images only, it says so. */
  onSubmit: (body: string, images: readonly DraftImage[]) => Promise<boolean>;
  onCancel?: () => void;
  onTextChange?: (text: string) => void;
  onImagesChange?: (images: DraftImage[]) => void;
}) {
  const [text, setTextState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const setText = (value: string) => {
    setTextState(value);
    onTextChange?.(value);
  };
  const [images, setImagesState] = useState(initialImages);
  const picker = useImagePicker({
    images,
    disabled: busy || readOnly,
    onChange: (next) => {
      setImagesState(next);
      onImagesChange?.(next);
    },
  });
  const body = messageText(text, images);
  const unsendable = !body || picker.reading;
  const hint = lengthHint(text);
  const tooLong = !!hint?.over;
  const hintId = useId();
  const submit = () => {
    if (unsendable || tooLong || busy || blocked || readOnly) return;
    setBusy(true);
    void onSubmit(body, images).then(
      (ok) => {
        setBusy(false);
        // The owner clears the acknowledged draft and may already have another one.
        if (ok) {
          setTextState('');
          setImagesState([]);
        }
      },
      () => setBusy(false),
    );
  };
  return (
    <Box {...picker.box}>
      <Form.Textarea
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        minRows={2}
        maxRows={maxRows}
        autoFocus={autoFocus}
        data-colab-composer={name}
        readOnly={busy || readOnly || undefined}
        aria-invalid={tooLong || undefined}
        aria-describedby={hint ? hintId : undefined}
        onChange={(event) => setText(event.target.value)}
        onPaste={picker.onPaste}
        onKeyDown={(event) => handleComposerKey(event, submit)}
      />
      <DraftImages images={images} onRemove={picker.remove} disabled={busy || readOnly} />
      <Actions>
        {picker.picker}
        {picker.error && (
          <Count role="alert" data-over="" data-colab-image-error="">
            {picker.error}
          </Count>
        )}
        {hint && (
          <Count id={hintId} data-colab-length={name} data-over={hint.over ? '' : undefined} aria-live="polite">
            {hint.message}
          </Count>
        )}
        {onCancel && (
          <Button variant="ghost" size="small" ariaLabel={false} data-colab-cancel={name} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          variant="solid"
          size="small"
          ariaLabel={false}
          disabled={unsendable || tooLong || busy || blocked || readOnly}
          data-colab-submit={name}
          onClick={submit}
        >
          {submitLabel}
        </Button>
      </Actions>
    </Box>
  );
}
