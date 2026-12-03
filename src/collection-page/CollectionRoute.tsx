/**
 * The collection page in the preview iframe: loads one collection over the collection channel, follows its
 * changes live, and shows its stories (`CollectionPage`) or a message. Works in any browser. Rendered by the preview decorator for collection
 * entries (`parameters.colabCollection`).
 */
import React, { useEffect, useState } from 'react';

import { type ChannelLike, onCollectionChanged, requestCollection } from '../channel';
import { type ThemeChoice, StorybookThemeProvider, chooseCollectionTheme } from '../ui-theme';
import { type CollectionRouteState, CollectionRouteView } from './CollectionRouteView';
import { CollectionPage } from './collection/CollectionPage';
import type { ViewportConfig } from './collection/viewport-config';
import { useManagerTheme } from './manager-theme';
import { collectionRouteStateFromError, initialCollectionRouteState } from './page-state';

interface CollectionRouteProps {
  /** The collection file id (file name without `.json`). */
  fileId: string;
  channel: ChannelLike;
  /** Overrides the manager's theme (`parameters.colab.theme`). */
  theme?: ThemeChoice;
  /** Used until the manager says which theme it uses (`parameters.docs.theme`). */
  fallback?: ThemeChoice;
  /** The project's Storybook viewport configuration. */
  viewports?: ViewportConfig;
}

function useCollectionRouteState(fileId: string, channel: ChannelLike): CollectionRouteState {
  const [state, setState] = useState<CollectionRouteState>(
    () => initialCollectionRouteState(fileId) ?? { kind: 'loading' },
  );

  useEffect(() => {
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
  }, [fileId, channel]);

  return state;
}

export function CollectionRoute({ fileId, channel, theme, fallback, viewports }: CollectionRouteProps) {
  const state = useCollectionRouteState(fileId, channel);
  const manager = useManagerTheme(channel);
  return (
    <StorybookThemeProvider theme={chooseCollectionTheme({ theme, manager, fallback })}>
      <CollectionRouteView
        state={state}
        renderCollection={(collection) => (
          <CollectionPage collection={collection} channel={channel} viewports={viewports} />
        )}
      />
    </StorybookThemeProvider>
  );
}
