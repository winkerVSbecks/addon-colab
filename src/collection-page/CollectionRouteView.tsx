/**
 * What the collection page shows, as a pure function of its state, so every state has a story.
 * `CollectionRoute` (the container) works out the state from the browser and the collection channel.
 *
 * Messages use Storybook's `EmptyTabContent`, the component official addons (a11y, vitest) use for
 * empty and error states in their panels, so they match the manager in light and dark themes.
 */
import React, { type ReactNode } from 'react';

import { EmptyTabContent, Loader } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

import { type CollectionFile, isCollectionId } from '../collection-file';

export type CollectionRouteState =
  | { kind: 'loading' }
  | { kind: 'ready'; collection: CollectionFile }
  /** No such collection file (never existed, or deleted while open). */
  | { kind: 'missing'; fileId: string }
  /** The file exists but is not a valid collection. */
  | { kind: 'invalid'; fileId: string; errors: string[] }
  /** The collection server did not answer (for example in a static build, or the dev server stopped). */
  | { kind: 'error'; message: string };

interface CollectionRouteViewProps {
  state: CollectionRouteState;
  /** Renders a loaded collection; see `CollectionPage`. */
  renderCollection: (collection: CollectionFile) => ReactNode;
}

const Page = styled.div(({ theme }) => ({
  position: 'fixed',
  inset: 0,
  overflow: 'hidden',
  background: theme.background.content,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
}));

const Errors = styled.ul(({ theme }) => ({
  margin: '4px 0 0',
  padding: 0,
  listStyle: 'none',
  textAlign: 'left',
  fontFamily: theme.typography.fonts.mono,
  fontSize: theme.typography.size.s1,
  color: theme.color.defaultText,
  overflowWrap: 'anywhere',
  maxHeight: 160,
  overflowY: 'auto',
  '& li + li': { marginTop: 4 },
}));

const Code = styled.code(({ theme }) => ({
  fontFamily: theme.typography.fonts.mono,
  fontSize: '0.92em',
}));

function fileName(fileId: string) {
  return <Code>{`${fileId}.json`}</Code>;
}

export function CollectionRouteView({ state, renderCollection }: CollectionRouteViewProps) {
  switch (state.kind) {
    case 'loading':
      return (
        <Page data-colab-collection-state="loading">
          <Loader />
        </Page>
      );
    case 'ready':
      return <Page data-colab-collection-state="ready">{renderCollection(state.collection)}</Page>;
    case 'missing':
      return (
        <Page data-colab-collection-state="missing">
          <EmptyTabContent
            title="This collection no longer exists"
            description={<>The file {fileName(state.fileId)} was deleted. Pick another collection in the sidebar.</>}
          />
        </Page>
      );
    case 'invalid':
      return (
        <Page data-colab-collection-state="invalid">
          <EmptyTabContent
            title="This collection file can't be read"
            description={
              <>
                {isCollectionId(state.fileId) ? (
                  <>
                    Fix {fileName(state.fileId)} in the collection folder, or delete it from the Collections menu in the
                    toolbar.
                  </>
                ) : (
                  <>
                    Collection file names must be lowercase words joined by dashes, such as{' '}
                    <Code>design-review.json</Code>. Rename or remove {fileName(state.fileId)} in the collection folder.
                  </>
                )}
                <Errors aria-label="Problems in the file">
                  {state.errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </Errors>
              </>
            }
          />
        </Page>
      );
    case 'error':
      return (
        <Page data-colab-collection-state="error">
          <EmptyTabContent
            title="Couldn't load this collection"
            description={`Collections are served by the Storybook dev server (storybook dev). ${state.message}`}
          />
        </Page>
      );
  }
}
