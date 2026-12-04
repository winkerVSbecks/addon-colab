/**
 * Decorators for this addon's own UI stories: render under Storybook's light or dark theme, whichever the
 * `theme` global says (the Theme toolbar, or a Chromatic mode; see `.storybook/modes.ts`).
 */
import React from 'react';

import type { Decorator, StoryContext } from '@storybook/react-vite';
import { Global, styled } from 'storybook/theming/emotion';

import { StorybookThemeProvider } from './ui-theme';

/** The addon UI's theme for a story: the `theme` global, light unless it says dark. */
export function uiTheme(context: Pick<StoryContext, 'globals'>): 'light' | 'dark' {
  return context.globals.theme === 'dark' ? 'dark' : 'light';
}

const Row = styled.div({ display: 'flex', padding: 16 });

const Pane = styled.div<{ height?: number }>(({ theme, height }) => ({
  flex: '1 1 320px',
  // A transform makes position: fixed children (the collection page) fill this pane instead of the window.
  transform: 'translateZ(0)',
  position: 'relative',
  height,
  overflow: 'hidden',
  background: theme.background.app,
  color: theme.color.defaultText,
  fontFamily: theme.typography.fonts.base,
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: theme.appBorderRadius,
}));

/**
 * Renders the story in a pane under the `theme` global's theme. `parameters.paneHeight` sets the pane
 * height. The pane has `data-theme` (`light` or `dark`).
 */
export const withThemedPane: Decorator = (Story, context) => {
  const theme = uiTheme(context);
  return (
    <StorybookThemeProvider theme={theme}>
      <Row>
        <Pane height={context.parameters.paneHeight as number | undefined} data-theme={theme}>
          <Story />
        </Pane>
      </Row>
    </StorybookThemeProvider>
  );
};

/**
 * Renders the story under the `theme` global's theme, without a pane. For modals, which portal out to
 * `<body>`: the body gets the theme's font and text colour, as it has in the manager, so the dialog text
 * is not the browser's serif, nor black on a dark dialog.
 */
export const withUiTheme: Decorator = (Story, context) => (
  <StorybookThemeProvider theme={uiTheme(context)}>
    <Global
      styles={({ typography, color }) => ({ body: { fontFamily: typography.fonts.base, color: color.defaultText } })}
    />
    <Story />
  </StorybookThemeProvider>
);
