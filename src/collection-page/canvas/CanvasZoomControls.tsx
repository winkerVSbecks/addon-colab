/**
 * The canvas view's zoom, in the collection toolbar: zoom out, the zoom level (press for 100%), zoom
 * in, and zoom to fit. While a collection is in the canvas view this is its only zoom: the manager
 * hides Storybook's own zoom buttons and puts Storybook's zoom back to 100% (`src/manager/layout.ts`),
 * since that zoom would scale the whole page, toolbar and sidebar included.
 */
import React from 'react';

import { Button } from 'storybook/internal/components';
import { ExpandIcon, ZoomIcon, ZoomOutIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { MAX_ZOOM, MIN_ZOOM } from './canvas-geometry';

interface CanvasZoomControlsProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onFit: () => void;
}

const Group = styled.span({ display: 'inline-flex', alignItems: 'center', gap: 2 });

const Level = styled(Button)({ minWidth: 52, justifyContent: 'center', fontVariantNumeric: 'tabular-nums' });

export function CanvasZoomControls({ zoom, onZoomIn, onZoomOut, onReset, onFit }: CanvasZoomControlsProps) {
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <Group role="group" aria-label="Canvas zoom" data-colab-canvas-zoom="">
      <Button
        variant="ghost"
        padding="small"
        ariaLabel="Zoom out"
        aria-keyshortcuts="-"
        disabled={zoom <= MIN_ZOOM + 1e-6}
        data-colab-zoom="out"
        onClick={onZoomOut}
      >
        <ZoomOutIcon />
      </Button>
      <Level
        variant="ghost"
        padding="small"
        ariaLabel={`Zoom ${percent}. Press for 100%`}
        tooltip="Zoom to 100% (0)"
        aria-keyshortcuts="0"
        data-colab-zoom="reset"
        data-colab-zoom-level={zoom}
        onClick={onReset}
      >
        {percent}
      </Level>
      <Button
        variant="ghost"
        padding="small"
        ariaLabel="Zoom in"
        aria-keyshortcuts="+"
        disabled={zoom >= MAX_ZOOM - 1e-6}
        data-colab-zoom="in"
        onClick={onZoomIn}
      >
        <ZoomIcon />
      </Button>
      <Button
        variant="ghost"
        padding="small"
        ariaLabel="Zoom to fit every story"
        tooltip="Zoom to fit (Shift+1)"
        aria-keyshortcuts="Shift+1"
        data-colab-zoom="fit"
        onClick={onFit}
      >
        <ExpandIcon />
      </Button>
    </Group>
  );
}
