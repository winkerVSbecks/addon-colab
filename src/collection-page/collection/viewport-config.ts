/**
 * The project's Storybook viewport configuration as the collection page sees it: the collection entry's
 * context carries the project's parameters (`parameters.viewport`) and initial globals
 * (`initialGlobals.viewport`), the same ones every story starts from.
 */
import type { StorybookViewportMap } from '../../viewports';

export interface ViewportConfig {
  /** `parameters.viewport.options`; undefined when the project configures none (Storybook's defaults). */
  options?: StorybookViewportMap;
  /** The project's `initialGlobals.viewport`: every story's own viewport unless it sets one. */
  initialGlobal?: unknown;
}

export function viewportConfigFromContext(context: {
  parameters?: Record<string, unknown>;
  initialGlobals?: Record<string, unknown>;
}): ViewportConfig {
  const parameter = context.parameters?.viewport as { options?: StorybookViewportMap } | undefined;
  return {
    ...(parameter?.options ? { options: parameter.options } : {}),
    ...(context.initialGlobals && 'viewport' in context.initialGlobals
      ? { initialGlobal: context.initialGlobals.viewport }
      : {}),
  };
}
