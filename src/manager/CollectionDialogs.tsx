/**
 * Dialogs for naming and deleting collections, and for adding stories to one. Built like Storybook's own "Create new story" dialog
 * (`code/core/src/controls/components/SaveStory.tsx`): `Modal` + `Form`, a `Form.Input`, solid
 * primary action, `Modal.Close` for cancel and `Modal.Error` for server errors.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';

import { Button, Form, Modal } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import { searchStories } from './story-search';
import { deleteContents } from './wording';

const NameInput = styled(Form.Input)(({ theme }) => ({
  '::placeholder': { color: theme.color.mediumdark },
}));

const Strong = styled.strong(({ theme }) => ({
  fontWeight: theme.typography.weight.bold,
  overflowWrap: 'anywhere',
}));

const DeleteButton = styled(Button)(({ theme }) => ({
  // Storybook's Button has no destructive variant; tint the solid button with the theme's negative colour.
  '&&': { background: theme.color.negative, color: theme.color.lightest },
  '&&:hover:not(:disabled)': { background: theme.color.negativeText },
}));

const Code = styled.code(({ theme }) => ({
  fontFamily: theme.typography.fonts.mono,
  fontSize: '0.92em',
}));

/** Runs an async action and keeps its pending and error state for a dialog. */
function useSubmit(open: boolean) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setPending(false);
      setError(null);
    }
  }, [open]);
  const run = async (action: () => Promise<unknown>) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  return { pending, error, run };
}

interface CollectionNameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'rename';
  /** Current name when renaming, or a suggested name when creating. */
  initialName?: string;
  /** When creating from a story's Add to collection menu: the story that goes into the new collection. */
  storyName?: string;
  /** Resolves when done (the dialog closes itself through `onOpenChange`), rejects with a message to show. */
  onSubmit: (name: string) => Promise<unknown>;
}

export function CollectionNameDialog({
  open,
  onOpenChange,
  mode,
  initialName = '',
  storyName,
  onSubmit,
}: CollectionNameDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const { pending, error, run } = useSubmit(open);
  const creating = mode === 'create';
  const title = creating ? 'New collection' : 'Rename collection';
  const trimmed = name.trim();
  const unchanged = !creating && trimmed === initialName.trim();

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    const timer = setTimeout(() => inputRef.current?.select(), 0);
    return () => clearTimeout(timer);
  }, [open, initialName]);

  return (
    <Modal ariaLabel={title} width={360} open={open} onOpenChange={onOpenChange}>
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          if (!trimmed || unchanged) return;
          void run(async () => {
            await onSubmit(trimmed);
            onOpenChange(false);
          });
        }}
      >
        <Modal.Content>
          <Modal.Header>
            <Modal.Title>{title}</Modal.Title>
            <Modal.Description>
              {creating && storyName ? (
                <>
                  A new collection of live stories to review and discuss together, starting with{' '}
                  <Strong>{storyName}</Strong>. It is saved as a JSON file in the collection folder.
                </>
              ) : creating ? (
                'A collection is a collection of live stories to review and discuss together. It is saved as a JSON file in the collection folder.'
              ) : (
                'Only the name changes. The file name and the link to this collection stay the same.'
              )}
            </Modal.Description>
          </Modal.Header>
          <NameInput
            ref={inputRef}
            aria-label="Collection name"
            placeholder="Collection name, e.g. Checkout review"
            value={name}
            maxLength={200}
            readOnly={pending}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
          />
          <Modal.Actions>
            <Button
              ariaLabel={false}
              type="submit"
              variant="solid"
              size="medium"
              disabled={pending || !trimmed || unchanged}
            >
              {creating ? (storyName ? 'Create and add' : 'Create') : 'Rename'}
            </Button>
            <Modal.Close asChild>
              <Button ariaLabel={false} type="reset" size="medium" disabled={pending}>
                Cancel
              </Button>
            </Modal.Close>
          </Modal.Actions>
        </Modal.Content>
      </Form>
      {error && <Modal.Error>{error}</Modal.Error>}
    </Modal>
  );
}

interface CollectionDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Display name, or the file name for a broken collection. */
  name: string;
  fileId: string;
  /** Counts for the warning; omitted for a broken collection. */
  counts?: { frames: number; comments: number };
  onConfirm: () => Promise<unknown>;
}

export function CollectionDeleteDialog({
  open,
  onOpenChange,
  name,
  fileId,
  counts,
  onConfirm,
}: CollectionDeleteDialogProps) {
  const { pending, error, run } = useSubmit(open);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const contents = deleteContents(counts);

  // The modal focuses its first button (Delete). Start on Cancel, so Enter does not delete by accident.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => cancelRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <Modal ariaLabel="Delete collection" width={380} open={open} onOpenChange={onOpenChange}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>Delete collection?</Modal.Title>
          <Modal.Description>
            <Strong>{name}</Strong>
            {contents} will be deleted, and its file <Code>{`${fileId}.json`}</Code> removed. This can&apos;t be undone
            from Storybook.
          </Modal.Description>
        </Modal.Header>
        <Modal.Actions>
          <DeleteButton
            ariaLabel={false}
            variant="solid"
            size="medium"
            disabled={pending}
            onClick={() =>
              run(async () => {
                await onConfirm();
                onOpenChange(false);
              })
            }
          >
            Delete collection
          </DeleteButton>
          <Modal.Close asChild>
            <Button ref={cancelRef} ariaLabel={false} size="medium" disabled={pending}>
              Cancel
            </Button>
          </Modal.Close>
        </Modal.Actions>
      </Modal.Content>
      {error && <Modal.Error>{error}</Modal.Error>}
    </Modal>
  );
}

const StoryList = styled.div(({ theme }) => ({
  height: 280,
  overflowY: 'auto',
  margin: '0 -8px',
  padding: '0 8px',
  fontSize: theme.typography.size.s2,
}));

const StoryRow = styled.label(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'auto 1fr',
  alignItems: 'center',
  gap: 10,
  minHeight: 36,
  padding: '2px 8px',
  borderRadius: theme.appBorderRadius,
  cursor: 'pointer',
  '&:hover': { background: theme.background.hoverable },
  '& > span': { minWidth: 0, display: 'flex', flexDirection: 'column' },
  '& span > span': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '& small': {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: theme.typography.size.s1,
    color: theme.textMutedColor,
  },
}));

const Empty = styled.p(({ theme }) => ({
  margin: 0,
  padding: '12px 8px',
  fontSize: theme.typography.size.s2 - 1,
  color: theme.textMutedColor,
}));

interface AddStoriesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The collection the stories go to. */
  collectionName: string;
  /** Storybook's index (`useStorybookState().index`). */
  index: Record<string, { type?: string; id: string; title?: string; name?: string; tags?: string[] } | undefined>;
  /** Adds the chosen stories, in the order they were chosen. */
  onSubmit: (storyIds: string[]) => Promise<unknown>;
}

/** Search the project's stories and add the checked ones to the end of a collection. */
export function AddStoriesDialog({ open, onOpenChange, collectionName, index, onSubmit }: AddStoriesDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const { pending, error, run } = useSubmit(open);
  const matches = useMemo(() => searchStories(index, query), [index, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setChosen([]);
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [open]);

  const toggle = (id: string) =>
    setChosen((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));

  return (
    <Modal ariaLabel="Add stories" width={460} open={open} onOpenChange={onOpenChange}>
      <Form
        data-colab-add-stories-dialog=""
        onSubmit={(event) => {
          event.preventDefault();
          if (chosen.length === 0) return;
          void run(async () => {
            await onSubmit(chosen);
            onOpenChange(false);
          });
        }}
      >
        <Modal.Content>
          <Modal.Header>
            <Modal.Title>Add stories</Modal.Title>
            <Modal.Description>
              To <Strong>{collectionName}</Strong>. They go after the stories it already has.
            </Modal.Description>
          </Modal.Header>
          <NameInput
            ref={inputRef}
            type="search"
            aria-label="Search stories"
            placeholder="Search stories"
            value={query}
            readOnly={pending}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
          />
          <StoryList role="group" aria-label="Stories">
            {matches.length === 0 && <Empty>No stories match.</Empty>}
            {matches.map((story) => (
              <StoryRow key={story.id} data-colab-add-story={story.id}>
                <Form.Checkbox
                  checked={chosen.includes(story.id)}
                  disabled={pending}
                  onChange={() => toggle(story.id)}
                />
                <span>
                  <span>{story.name}</span>
                  <small>{story.path}</small>
                </span>
              </StoryRow>
            ))}
          </StoryList>
          <Modal.Actions>
            <Button
              ariaLabel={false}
              type="submit"
              variant="solid"
              size="medium"
              disabled={pending || chosen.length === 0}
            >
              {chosen.length > 1 ? `Add ${chosen.length} stories` : 'Add story'}
            </Button>
            <Modal.Close asChild>
              <Button ariaLabel={false} type="reset" size="medium" disabled={pending}>
                Cancel
              </Button>
            </Modal.Close>
          </Modal.Actions>
        </Modal.Content>
      </Form>
      {error && <Modal.Error>{error}</Modal.Error>}
    </Modal>
  );
}
