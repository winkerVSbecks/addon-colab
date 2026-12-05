/**
 * The bar above a "View modes" page (`ModesView`): which story's modes are shown, that the view is not
 * saved, a way to save it as a collection (asks for a name first), and a way back to the story.
 * Presentational, so each state has a story.
 */
import React, { type FormEvent, useEffect, useId, useRef, useState } from 'react';

import { Button } from 'storybook/internal/components';
import { CloseIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

export interface ModesViewBarProps {
  /** The story whose modes are shown, e.g. "Button › Themed". */
  storyLabel: string;
  /** The name the collection gets unless the user changes it. */
  defaultName: string;
  /** False where there is no collection server (a static build): the view cannot be saved. */
  canSave: boolean;
  /** Saves the view as a collection with this name. Rejects with the reason it could not. */
  onSave: (name: string) => Promise<void>;
  /** Goes back to the story. */
  onClose: () => void;
  /** Starts with the name field open (stories). */
  initiallyNaming?: boolean;
}

const Bar = styled.div(({ theme }) => ({
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minHeight: 40,
  padding: '4px 8px 4px 12px',
  boxSizing: 'border-box',
  borderBottom: `1px solid ${theme.appBorderColor}`,
  background: theme.background.app,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
  fontSize: theme.typography.size.s2,
}));

const Text = styled.div({
  flex: '1 1 auto',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

const Muted = styled.span(({ theme }) => ({ color: theme.textMutedColor }));

const Form = styled.form({ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 });

const Input = styled.input(({ theme }) => ({
  flex: '1 1 auto',
  minWidth: 80,
  maxWidth: 360,
  height: 28,
  padding: '0 8px',
  boxSizing: 'border-box',
  border: `1px solid ${theme.input.border}`,
  borderRadius: theme.input.borderRadius,
  background: theme.input.background,
  color: theme.input.color,
  fontFamily: 'inherit',
  fontSize: 'inherit',
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -1 },
}));

const ErrorText = styled.span(({ theme }) => ({
  color: theme.color.negativeText,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}));

export function ModesViewBar({
  storyLabel,
  defaultName,
  canSave,
  onSave,
  onClose,
  initiallyNaming,
}: ModesViewBarProps) {
  const [naming, setNaming] = useState(!!initiallyNaming && canSave);
  const [name, setName] = useState(defaultName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();

  useEffect(() => {
    if (naming) inputRef.current?.select();
  }, [naming]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the collection a name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed);
    } catch (reason) {
      setError(`Couldn't save: ${reason instanceof Error ? reason.message : String(reason)}`);
      setSaving(false);
    }
  };

  return (
    <Bar data-colab-modes-view-bar="" role="region" aria-label="Modes view">
      {naming ? (
        <Form onSubmit={submit}>
          <label id={labelId} htmlFor={`${labelId}-name`}>
            Collection name
          </label>
          <Input
            ref={inputRef}
            id={`${labelId}-name`}
            value={name}
            maxLength={200}
            disabled={saving}
            aria-invalid={!!error}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !saving) {
                setNaming(false);
                setError(null);
              }
            }}
          />
          <Button type="submit" variant="solid" size="small" ariaLabel={false} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="small"
            ariaLabel={false}
            disabled={saving}
            onClick={() => {
              setNaming(false);
              setError(null);
            }}
          >
            Cancel
          </Button>
          {error && <ErrorText role="alert">{error}</ErrorText>}
        </Form>
      ) : (
        <>
          <Text>
            Modes of <strong>{storyLabel}</strong>{' '}
            <Muted>{canSave ? '· Not saved' : '· Saving needs the Storybook dev server'}</Muted>
          </Text>
          {canSave && (
            <Button variant="outline" size="small" ariaLabel={false} onClick={() => setNaming(true)}>
              Save as collection
            </Button>
          )}
        </>
      )}
      <Button
        variant="ghost"
        size="small"
        padding="small"
        ariaLabel="Close modes view"
        tooltip="Back to the story"
        onClick={onClose}
      >
        <CloseIcon />
      </Button>
    </Bar>
  );
}
