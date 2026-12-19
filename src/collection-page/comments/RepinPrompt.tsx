/**
 * In an expanded thread whose element cannot be identified any more (a detached pin): what that means, and
 * Re-pin, which lets the user pick the element the thread is about now. Shared by the canvas's thread sidebar
 * and the story page's Comments panel.
 */
import React from 'react';

import { Button } from 'storybook/internal/components';
import { styled } from 'storybook/theming/emotion';

const Box = styled.div(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 6,
  // In line with the message, as the replies are.
  padding: '2px 8px 8px 36px',
  fontSize: theme.typography.size.s1,
  lineHeight: '16px',
  color: theme.textMutedColor,
}));

export function RepinPrompt({ onRepin }: { onRepin: () => void }) {
  return (
    <Box data-colab-detached="">
      <span>Its element isn’t on the story as it is now. Re-pin it to the element it’s about.</span>
      <Button variant="outline" size="small" ariaLabel={false} data-colab-repin="" onClick={onRepin}>
        Re-pin
      </Button>
    </Box>
  );
}
