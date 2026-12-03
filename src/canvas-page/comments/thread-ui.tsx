/**
 * Pieces shared by the new-thread composer on a pin (`FrameComments`) and the thread sidebar
 * (`ThreadSidebar`): who wrote a message, and a text box with its send button.
 */
import React, { useState } from 'react';

import { Button, Form } from 'storybook/internal/components';
import { SparkleIcon, UserIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import type { Author } from '../../canvas-file';

export function authorLabel(author: Author): string {
  return author === 'agent' ? 'Agent' : 'You';
}

export function AuthorIcon({ author }: { author: Author }) {
  return author === 'agent' ? <SparkleIcon aria-hidden /> : <UserIcon aria-hidden />;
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

const Actions = styled.div({ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 });

/** A text box and a primary button: the new-thread composer and the reply box. ⌘/Ctrl+Enter sends. */
export function Composer({
  name,
  placeholder,
  submitLabel,
  initial = '',
  autoFocus,
  maxRows = 8,
  onSubmit,
  onCancel,
  onTextChange,
}: {
  name: string;
  placeholder: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  maxRows?: number;
  onSubmit: (body: string) => Promise<boolean>;
  onCancel?: () => void;
  onTextChange?: (text: string) => void;
}) {
  const [text, setTextState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const setText = (value: string) => {
    setTextState(value);
    onTextChange?.(value);
  };
  const empty = text.trim().length === 0;
  const submit = () => {
    if (empty || busy) return;
    setBusy(true);
    void onSubmit(text).then((ok) => {
      setBusy(false);
      if (ok) setText('');
    });
  };
  return (
    <>
      <Form.Textarea
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        minRows={2}
        maxRows={maxRows}
        autoFocus={autoFocus}
        data-colab-composer={name}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <Actions>
        {onCancel && (
          <Button variant="ghost" size="small" ariaLabel={false} data-colab-cancel={name} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          variant="solid"
          size="small"
          ariaLabel={false}
          disabled={empty || busy}
          data-colab-submit={name}
          onClick={submit}
        >
          {submitLabel}
        </Button>
      </Actions>
    </>
  );
}
