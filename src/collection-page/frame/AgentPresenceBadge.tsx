/**
 * One status beside a verified target, above the title or at the visible frame edge.
 * It keeps its size as the canvas zooms out and never takes the pointer.
 */
import React, { useLayoutEffect, useRef } from 'react';

import { CheckIcon } from '@storybook/icons';
import { keyframes, styled } from 'storybook/theming/emotion';

import type { AgentPresence } from '../../agent-presence';
import { SparkleIcon } from '../comments/SparkleIcon';
import { positionPresence, AVATAR_SIZE as SIZE, LABEL_WIDTH } from './presence-position';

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
  '&[data-placement]:not([data-placement="title"])': { bottom: 'auto', paddingBottom: 0, transformOrigin: '0 0' },
  '&[data-placement="edge"][data-compact] > span:first-child': { borderRadius: 6 },
  '&[data-placement="section"][data-compact] > span:first-child': { borderRadius: '50% 50% 50% 4px' },
  '&[data-compact] > span:last-child': { display: 'none' },
  '&[data-placement="edge"] > span:last-child::before': { content: '"Frame · "', fontWeight: 600 },
  '&[data-placement="section"] > span:last-child::before': { content: '"Section · "', fontWeight: 600 },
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
  maxWidth: LABEL_WIDTH,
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

type Props = Pick<AgentPresence, 'state' | 'label'> &
  Partial<Pick<AgentPresence, 'storyId' | 'anchor'>> & { iframe?: HTMLIFrameElement | null };

export function AgentPresenceBadge({ state, label, storyId, anchor, iframe }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current && storyId) return positionPresence(ref.current, iframe ?? null, { storyId, anchor });
  }, [storyId, iframe, anchor]);
  return (
    <Badge ref={ref} data-colab-agent-presence="" data-state={state} role="img" aria-label={`Agent ${state}: ${label}`}>
      <Avatar aria-hidden="true">
        <SparkleIcon />
        {state === 'done' && (
          <Check>
            <CheckIcon size={8} />
          </Check>
        )}
      </Avatar>
      <Label aria-hidden="true">{label}</Label>
    </Badge>
  );
}
