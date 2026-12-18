/** In the new comment's box on a story page: the collection it is saved to, and what went wrong saving it. */
import React, { useId } from 'react';

import { Button, Form } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import { INBOX_COLLECTION_NAME } from '../collection-file';
import type { StoryCommentingState } from './story-commenting';

const Line = styled.div(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  color: theme.textMutedColor,
  '& > label': { flex: 'none' },
  '& > :not(label, button)': { flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' },
  '& select': { width: '100%' },
}));

const Problem = styled.div(({ theme }) => ({
  paddingLeft: 8,
  boxShadow: `inset 3px 0 ${theme.color.negative}`,
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  overflowWrap: 'anywhere',
}));

export function CommentDestination({
  destination,
  saving,
  error,
  onChoose,
  onReload,
}: Pick<StoryCommentingState, 'destination' | 'saving' | 'error'> & {
  onChoose: (collectionId: string) => void;
  onReload: () => void;
}) {
  const id = useId();
  return (
    <>
      <Line data-colab-comment-destination={destination.status}>
        {destination.status === 'loading' && <span>Looking up the story’s collections…</span>}
        {destination.status === 'error' && (
          <>
            <span>Couldn’t look up the story’s collections.</span>
            <Button variant="outline" size="small" ariaLabel={false} onClick={onReload}>
              Try again
            </Button>
          </>
        )}
        {destination.status === 'ready' && !destination.chosen && (
          <span>This story is in no collection. The comment goes to {INBOX_COLLECTION_NAME}.</span>
        )}
        {destination.status === 'ready' && destination.options.length === 1 && (
          <span>Saves to {destination.chosen!.name}</span>
        )}
        {destination.status === 'ready' && destination.options.length > 1 && (
          <>
            <label htmlFor={id}>Save to</label>
            <span>
              <Form.Select
                id={id}
                size="100%"
                value={destination.chosen!.id}
                disabled={saving}
                data-colab-comment-collection=""
                onChange={(event: React.ChangeEvent<HTMLSelectElement>) => onChoose(event.target.value)}
              >
                {destination.options.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </Form.Select>
            </span>
          </>
        )}
      </Line>
      {error && (
        <Problem role="alert" data-colab-comment-error="">
          {error}
        </Problem>
      )}
    </>
  );
}
