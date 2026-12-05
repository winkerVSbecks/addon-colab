/**
 * Shows the "View modes" page over the story, in its own element on the preview's body, outside the
 * story's root (`#storybook-root`). The story itself still renders underneath, so its play function,
 * which runs on `canvasElement`, always runs on the story and never on the modes page: on a fresh link
 * or a reload with the `colabModes` global in the URL, on "Reload story", and on a rerun from the
 * Interactions panel. The page's mode frames load only once that story has settled (`useStorySettled`).
 */
import React, { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { ModesView, type ModesViewProps } from './ModesView';
import { useStorySettled } from './story-settled';

/** Above anything a story puts on the page (popovers, modals). */
const LAYER_Z_INDEX = 2147483000;

export function ModesViewLayer(props: Omit<ModesViewProps, 'waiting'>) {
  const storyId = props.story.id;
  const [layer] = useState(() => {
    const element = document.createElement('div');
    element.setAttribute('data-colab-modes-view-layer', storyId);
    Object.assign(element.style, { position: 'fixed', inset: '0', zIndex: String(LAYER_Z_INDEX) });
    return element;
  });
  // The page goes in once the layer is on the page, so its own layout effects measure a laid-out box.
  const [attached, setAttached] = useState(false);
  useLayoutEffect(() => {
    document.body.appendChild(layer);
    setAttached(true);
    return () => {
      layer.remove();
      setAttached(false);
    };
  }, [layer]);
  const settled = useStorySettled(props.channel, storyId);
  return attached ? createPortal(<ModesView {...props} waiting={!settled} />, layer) : null;
}
