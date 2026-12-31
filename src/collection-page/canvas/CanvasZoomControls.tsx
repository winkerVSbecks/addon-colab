/**
 * The canvas view's zoom: zoom out, the zoom level (press for 100%), zoom in, and zoom to fit, in a
 * small bar floating at the canvas's bottom edge, in the middle (`CanvasSurface` places it outside the
 * part that pans and zooms, so it stays put and at its own size). It is not in the collection toolbar,
 * so that bar has the same controls in the same places in every view. While a collection is in the
 * canvas view this is its only zoom: the manager hides Storybook's own zoom buttons and puts
 * Storybook's zoom back to 100% (`src/manager/layout.ts`), since that zoom would scale the whole page,
 * toolbar and sidebar included.
 *
 * Presses and the wheel on the panel never pan the canvas or start a comment (`CanvasSurface` and the
 * comment layer leave `[data-colab-canvas-controls]` alone). In Tab order it comes after the stories.
 * After the zoom, past a divider, it holds the canvas background menu (`CanvasBackgroundMenu`).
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
  /** More canvas controls after the zoom (the background menu), past a divider. */
  children?: React.ReactNode;
}

/** Where the bar sits: this far up from the canvas's bottom edge (px). */
export const ZOOM_PANEL_INSET = 8;

const Panel = styled.div(({ theme }) => ({
  position: 'absolute',
  // Centred with margins: half of an odd width, as a transform, would blur it.
  left: 0,
  right: 0,
  width: 'fit-content',
  margin: '0 auto',
  bottom: ZOOM_PANEL_INSET,
  zIndex: 2,
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  padding: 2,
  borderRadius: theme.appBorderRadius + 2,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.barBg,
  boxShadow: theme.base === 'dark' ? '0 2px 8px rgba(0, 0, 0, 0.5)' : '0 2px 8px rgba(0, 0, 0, 0.1)',
  cursor: 'default',
  transition: 'opacity 120ms',
}));

// A fixed width, so the panel does not change size between 2% and 400%.
const Divider = styled.div(({ theme }) => ({
  alignSelf: 'stretch',
  width: 1,
  margin: '4px 2px',
  background: theme.appBorderColor,
}));

const Level = styled(Button)({ width: 56, justifyContent: 'center', fontVariantNumeric: 'tabular-nums' });

export function CanvasZoomControls({ zoom, onZoomIn, onZoomOut, onReset, onFit, children }: CanvasZoomControlsProps) {
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <Panel role="group" aria-label="Canvas zoom" data-colab-canvas-zoom="" data-colab-canvas-controls="">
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
      {children && (
        <>
          <Divider aria-hidden="true" />
          {children}
        </>
      )}
    </Panel>
  );
}
