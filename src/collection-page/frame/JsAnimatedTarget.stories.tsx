/**
 * A story animated by JavaScript, for the browser check of paused frames (`check-story-frame.mjs`):
 * framed and paused, every one of its loops must stop. Each loop counts its ticks in a `data-*`
 * attribute, and moves a bar, so a check (or a person) can see whether it still runs:
 * - `raf`: a `requestAnimationFrame` loop that looks the function up on every frame;
 * - `raf-early`: one that uses a reference taken before Storybook's freezer replaced the function,
 *   the way animation libraries imported from a project's preview config (GSAP, framer-motion)
 *   keep theirs (the browser checks' preview config takes it: `scripts/check-storybook/preview.ts`;
 *   elsewhere it is taken when this module loads);
 * - `interval`: a `setInterval` timer, taken early too;
 * - `waapi`: a Web Animations API animation started from script.
 */
import React, { useEffect, useRef } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

interface Timers {
  requestAnimationFrame: typeof window.requestAnimationFrame;
  setInterval: typeof window.setInterval;
}
const taken = (window as { __colabPreviewTimers?: Timers }).__colabPreviewTimers ?? window;
const early = {
  raf: taken.requestAnimationFrame.bind(window),
  setInterval: taken.setInterval.bind(window),
};

function useTicks(name: string, start: (tick: () => void) => () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let ticks = 0;
    return start(() => {
      ticks += 1;
      const el = ref.current;
      if (!el) return;
      el.dataset.ticks = String(ticks);
      el.style.width = `${(ticks % 100) + 1}%`;
    });
  }, [start]);
  return <div ref={ref} data-loop={name} data-ticks="0" style={{ height: 8, background: '#029cfd', width: '1%' }} />;
}

const rafLoop = (tick: () => void) => {
  let stopped = false;
  const step = () => {
    if (stopped) return;
    tick();
    window.requestAnimationFrame(step);
  };
  window.requestAnimationFrame(step);
  return () => {
    stopped = true;
  };
};

const earlyRafLoop = (tick: () => void) => {
  let stopped = false;
  const step = () => {
    if (stopped) return;
    tick();
    early.raf(step);
  };
  early.raf(step);
  return () => {
    stopped = true;
  };
};

const intervalLoop = (tick: () => void) => {
  const id = early.setInterval(tick, 16);
  return () => window.clearInterval(id);
};

function Waapi() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const animation = ref.current?.animate([{ width: '1%' }, { width: '100%' }], {
      duration: 1000,
      iterations: Infinity,
    });
    return () => animation?.cancel();
  }, []);
  return <div ref={ref} data-loop="waapi" style={{ height: 8, background: '#66bf3c', width: '1%' }} />;
}

function JsAnimated() {
  return (
    <div style={{ display: 'grid', gap: 8, width: 240, fontFamily: 'sans-serif' }}>
      {useTicks('raf', rafLoop)}
      {useTicks('raf-early', earlyRafLoop)}
      {useTicks('interval', intervalLoop)}
      <Waapi />
    </div>
  );
}

const meta = {
  title: 'Addon/Story frame/JS animated target',
  component: JsAnimated,
  parameters: { chromatic: { disableSnapshot: true } },
} satisfies Meta<typeof JsAnimated>;
export default meta;

export const Running: StoryObj<typeof meta> = {};
