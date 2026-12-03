/**
 * The collection page in the preview iframe: loads one collection over the collection channel, follows its
 * changes live, and shows its stories (`CollectionPage`) or a message. Works in any browser. Rendered by the preview decorator for collection
 * entries (`parameters.colabCanvas`).
 */
import React, { useEffect, useState } from 'react';

import { type ChannelLike, onCanvasChanged, requestCanvas } from '../channel';
import { type ThemeChoice, StorybookThemeProvider, chooseCanvasTheme } from '../ui-theme';
import { type CanvasPageState, CanvasPageView } from './CanvasPageView';
import { CollectionPage } from './collection/CollectionPage';
import type { ViewportConfig } from './collection/viewport-config';
import { useManagerTheme } from './manager-theme';
import { canvasPageStateFromError, initialCanvasPageState } from './page-state';

interface CanvasPageProps {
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

function useCanvasPageState(fileId: string, channel: ChannelLike): CanvasPageState {
  const [state, setState] = useState<CanvasPageState>(() => initialCanvasPageState(fileId) ?? { kind: 'loading' });

  useEffect(() => {
    // Bad file names need no answer from the server.
    const initial = initialCanvasPageState(fileId);
    if (initial) {
      setState(initial);
      return;
    }
    let active = true;
    // A change event that arrives before the first response is newer, so it wins.
    let changed = false;
    setState({ kind: 'loading' });
    const unsubscribe = onCanvasChanged(channel, (event) => {
      if (!active || event.id !== fileId) return;
      changed = true;
      if (event.type === 'changed') setState({ kind: 'ready', canvas: event.collection });
      else if (event.type === 'deleted') setState({ kind: 'missing', fileId });
      else setState({ kind: 'invalid', fileId, errors: event.errors });
    });
    requestCanvas(channel, 'get', { id: fileId }).then(
      (canvas) => active && !changed && setState({ kind: 'ready', canvas }),
      (error) => active && !changed && setState(canvasPageStateFromError(fileId, error)),
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [fileId, channel]);

  return state;
}

export function CanvasPage({ fileId, channel, theme, fallback, viewports }: CanvasPageProps) {
  const state = useCanvasPageState(fileId, channel);
  const manager = useManagerTheme(channel);
  return (
    <StorybookThemeProvider theme={chooseCanvasTheme({ theme, manager, fallback })}>
      <CanvasPageView
        state={state}
        renderCanvas={(canvas) => <CollectionPage canvas={canvas} channel={channel} viewports={viewports} />}
      />
    </StorybookThemeProvider>
  );
}
