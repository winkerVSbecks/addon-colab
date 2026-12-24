/**
 * The agent at a story: an icon at the frame's top left corner with what it is doing beside it, above
 * the title bar so the title stays readable. A ring turns while it works; a check replaces it when it is
 * done. It keeps its size on screen when the canvas is zoomed out and never takes the pointer.
 */
import React from 'react';

import { CheckIcon } from '@storybook/icons';
import { keyframes, styled } from 'storybook/theming/emotion';

import type { AgentPresence } from '../../agent-presence';
import { SparkleIcon } from '../comments/SparkleIcon';

const SIZE = 28;

const turn = keyframes({ to: { transform: 'rotate(360deg)' } });

const Badge = styled.div(({ theme }) => ({
  position: 'absolute',
  left: -SIZE / 2,
  bottom: '100%',
  // Room for the ring, so it clears the title at any zoom.
  paddingBottom: 6,
  zIndex: 3,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  pointerEvents: 'none',
  transform: 'scale(clamp(1, var(--colab-unzoom, 1), 4))',
  transformOrigin: `${SIZE / 2}px 100%`,
  fontFamily: theme.typography.fonts.base,
}));

const Avatar = styled.span(({ theme }) => ({
  position: 'relative',
  flex: 'none',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  width: SIZE,
  height: SIZE,
  border: `3px solid ${theme.background.content}`,
  borderRadius: '50%',
  background: 'linear-gradient(135deg, #b05cc8, #4a48e0 55%, #2f8fff)',
  color: '#ffffff',
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.25)',
  '[data-state="working"] > &::after': {
    content: '""',
    position: 'absolute',
    inset: -5,
    border: `2px solid ${theme.color.secondary}`,
    borderBottomColor: 'transparent',
    borderRadius: '50%',
    animation: `${turn} 1.2s linear infinite`,
  },
  '@media (prefers-reduced-motion: reduce)': { '[data-state="working"] > &::after': { animation: 'none' } },
}));

const Check = styled.span(({ theme }) => ({
  position: 'absolute',
  right: -6,
  bottom: -5,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  width: 15,
  height: 15,
  border: `1.5px solid ${theme.background.content}`,
  borderRadius: '50%',
  background: '#1a8a34',
  color: '#ffffff',
}));

const Label = styled.span(({ theme }) => ({
  maxWidth: 240,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  padding: '2px 8px',
  borderRadius: 12,
  background: theme.background.content,
  color: theme.color.defaultText,
  fontSize: theme.typography.size.s1,
  lineHeight: '18px',
  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.25)',
}));

export function AgentPresenceBadge({ state, label }: Pick<AgentPresence, 'state' | 'label'>) {
  return (
    <Badge data-colab-agent-presence="" data-state={state} role="img" aria-label={`Agent: ${label}`}>
      <Avatar>
        <SparkleIcon />
        {state === 'done' && (
          <Check>
            <CheckIcon size={8} />
          </Check>
        )}
      </Avatar>
      <Label>{label}</Label>
    </Badge>
  );
}
