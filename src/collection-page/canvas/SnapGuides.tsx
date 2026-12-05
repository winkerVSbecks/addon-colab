/**
 * The guide lines shown while a dragged story is snapped to others (`snapRect`). Drawn inside the
 * canvas surface, in world coordinates, so they pan and zoom with the stories; each line stays 1
 * screen px thick at any zoom (`--colab-unzoom`). Nothing here takes the pointer.
 */
import React from 'react';

import { styled } from 'storybook/theming/emotion';

import type { SnapGuide } from './canvas-snapping';

const Line = styled.div(({ theme }) => ({
  position: 'absolute',
  pointerEvents: 'none',
  zIndex: 3,
  background: theme.color.secondary,
}));

const THICKNESS = 'calc(1px * var(--colab-unzoom, 1))';
const HALF = 'calc(-0.5px * var(--colab-unzoom, 1))';

export function SnapGuides({ guides }: { guides: readonly SnapGuide[] }) {
  return (
    <>
      {guides.map((guide) => (
        <Line
          key={`${guide.axis}:${guide.position}`}
          aria-hidden
          data-colab-snap-guide={guide.axis}
          data-colab-snap-position={guide.position}
          style={
            guide.axis === 'x'
              ? {
                  left: guide.position,
                  top: guide.start,
                  width: THICKNESS,
                  height: guide.end - guide.start,
                  marginLeft: HALF,
                }
              : {
                  top: guide.position,
                  left: guide.start,
                  height: THICKNESS,
                  width: guide.end - guide.start,
                  marginTop: HALF,
                }
          }
        />
      ))}
    </>
  );
}
