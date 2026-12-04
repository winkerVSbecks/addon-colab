/**
 * A pause icon (two vertical bars) drawn like the @storybook/icons set, which has none: a 14×14
 * viewBox filled with `color`, `size` 14 by default, and a ref to the svg.
 */
import React, { forwardRef, type SVGAttributes } from 'react';

interface PauseIconProps extends SVGAttributes<SVGElement> {
  color?: string;
  size?: number;
}

export const PauseIcon = forwardRef<SVGSVGElement, PauseIconProps>(
  ({ color = 'currentColor', size = 14, ...props }, ref) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      ref={ref}
      {...props}
    >
      <rect x="3" y="1.5" width="2.5" height="11" rx="0.5" fill={color} />
      <rect x="8.5" y="1.5" width="2.5" height="11" rx="0.5" fill={color} />
    </svg>
  ),
);
PauseIcon.displayName = 'PauseIcon';
