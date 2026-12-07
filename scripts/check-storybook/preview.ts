// The project's own preview config.
//
// Also keeps references to the animation timers as they are when the preview's config loads, before
// Storybook's paused-frame freezer (`freeze=finished`) replaces them. Animation libraries imported from
// a project's preview config (GSAP, framer-motion) hold theirs from then on; the story
// "Addon/Story frame/JS animated target" uses these to animate the way they do.
(window as { __colabPreviewTimers?: unknown }).__colabPreviewTimers = {
  requestAnimationFrame: window.requestAnimationFrame,
  setInterval: window.setInterval,
};

export { default } from '../../.storybook/preview';
