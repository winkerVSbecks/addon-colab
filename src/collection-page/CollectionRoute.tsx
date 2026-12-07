/**
 * The collection page in the preview iframe: loads one collection over the collection channel, follows its
 * changes live, and shows its stories (`CollectionPage`) or a message. In a static build the collection
 * comes with the entry (`published`) and is shown read-only, with nothing asked of the channel. Works in any browser. Rendered by the preview decorator for collection
 * entries (`parameters.colabCollection`).
 */
import React, { useCallback, useEffect, useState } from 'react';

import { UPDATE_GLOBALS } from 'storybook/internal/core-events';

import { type ChannelLike, onCollectionChanged, requestCollection } from '../channel';
import type { CollectionFile } from '../collection-file';
import { type ThemeChoice, StorybookThemeProvider, chooseCollectionTheme } from '../ui-theme';
import { type CollectionRouteState, CollectionRouteView } from './CollectionRouteView';
import { CollectionPage } from './collection/CollectionPage';
import type { CollectionGlobals } from './collection/globals';
import type { ViewportConfig } from './collection/viewport-config';
import { useManagerTheme } from './manager-theme';
import { collectionRouteStateFromError, initialCollectionRouteState } from './page-state';

interface CollectionRouteProps {
  /** The collection file id (file name without `.json`). */
  fileId: string;
  /** The collection, bundled at build time: shown read-only, without a collection server. */
  published?: CollectionFile;
  channel: ChannelLike;
  /** Overrides the manager's theme (`parameters.colab.theme`). */
  theme?: ThemeChoice;
  /** Used until the manager says which theme it uses (`parameters.docs.theme`). */
  fallback?: ThemeChoice;
  /** The project's Storybook viewport configuration. */
  viewports?: ViewportConfig;
  /** Storybook's globals as the collection entry renders with them. */
  globals?: CollectionGlobals;
}

function useCollectionRouteState(fileId: string, channel: ChannelLike, enabled: boolean): CollectionRouteState {
  const [state, setState] = useState<CollectionRouteState>(
    () => initialCollectionRouteState(fileId) ?? { kind: 'loading' },
  );

  useEffect(() => {
    if (!enabled) return;
    // Bad file names need no answer from the server.
    const initial = initialCollectionRouteState(fileId);
    if (initial) {
      setState(initial);
      return;
    }
    let active = true;
    // A change event that arrives before the first response is newer, so it wins.
    let changed = false;
    setState({ kind: 'loading' });
    const unsubscribe = onCollectionChanged(channel, (event) => {
      if (!active || event.id !== fileId) return;
      changed = true;
      if (event.type === 'changed') setState({ kind: 'ready', collection: event.collection });
      else if (event.type === 'deleted') setState({ kind: 'missing', fileId });
      else setState({ kind: 'invalid', fileId, errors: event.errors });
    });
    requestCollection(channel, 'get', { id: fileId }).then(
      (collection) => active && !changed && setState({ kind: 'ready', collection }),
      (error) => active && !changed && setState(collectionRouteStateFromError(fileId, error)),
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [fileId, channel, enabled]);

  return state;
}

export function CollectionRoute({
  fileId,
  published,
  channel,
  theme,
  fallback,
  viewports,
  globals,
}: CollectionRouteProps) {
  const served = useCollectionRouteState(fileId, channel, !published);
  const state: CollectionRouteState = published ? { kind: 'ready', collection: published } : served;
  // As Storybook's `useGlobals` does in a decorator: the preview updates its globals, tells the manager,
  // and renders this page again with them. Read-only pages offer them too: they do not write to the collection.
  const onGlobalChange = useCallback(
    (id: string, value: string | undefined) => channel.emit(UPDATE_GLOBALS, { globals: { [id]: value } }),
    [channel],
  );
  const manager = useManagerTheme(channel);
  return (
    <StorybookThemeProvider theme={chooseCollectionTheme({ theme, manager, fallback })}>
      <CollectionRouteView
        state={state}
        renderCollection={(collection) => (
          <CollectionPage
            collection={collection}
            channel={channel}
            viewports={viewports}
            readOnly={!!published}
            globals={globals}
            onGlobalChange={globals ? onGlobalChange : undefined}
          />
        )}
      />
    </StorybookThemeProvider>
  );
}
