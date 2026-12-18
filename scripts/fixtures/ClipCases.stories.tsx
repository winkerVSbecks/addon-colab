// Check-only story for scripts/check-collection-clip-cases.mjs: the ways an element can be hidden by a box
// inside a story, or escape it. Each case is drawn twice, with its target ([data-testid]) inside the box's
// visible area ("in") and below it ("out"). Whether the browser shows the target in either is for the check
// to find out: a fixed element "below" a box that is not its containing block is in plain view.
import React, { useLayoutEffect, useRef } from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';

type Draw = (target: (css?: string) => string, top: number, rect: (attributes?: string) => string) => string;

const SIZE = 'width:90px;height:30px;';
const SCROLLS = `${SIZE}overflow:auto;`;
const box = (css: string, content: string) => `<div style="${css}">${content}</div>`;
const svg = (attributes: string, content: string) => `<svg width="90" height="30" ${attributes}>${content}</svg>`;

/** A fixed and an absolute target in a scroll box with `css`. */
const containing = (css: string): Record<string, Draw> => ({
  [`fixed in ${css}`]: (target) => box(SCROLLS + css, target('position:fixed')),
  [`absolute in ${css}`]: (target) => box(SCROLLS + css, target('position:absolute')),
});

const CASES: Record<string, Draw> = {
  'static in a scroll box': (target) => box(SCROLLS, target()),
  ...containing(''),
  ...containing('position:relative'),
  ...containing('transform:translateX(0)'),
  ...containing('translate:1px'),
  ...containing('scale:1'),
  ...containing('rotate:0deg'),
  ...containing("offset-path:path('M45 15 H46');offset-rotate:0deg"),
  ...containing('transform-style:preserve-3d'),
  ...containing('perspective:100px'),
  ...containing('filter:blur(0)'),
  ...containing('backdrop-filter:blur(1px)'),
  ...containing('contain:layout'),
  ...containing('contain:size'),
  ...containing('container-type:size'),
  ...containing('container-type:inline-size'),
  ...containing('content-visibility:auto'),
  ...containing('will-change:transform'),
  ...containing('will-change:translate'),
  ...containing('will-change:perspective'),
  ...containing('will-change:filter'),
  ...containing('will-change:contain'),
  ...containing('will-change:position'),
  ...containing('will-change:opacity'),
  'hidden by the inner of two boxes': (target) => box(`${SIZE}height:60px;overflow:auto`, box(SCROLLS, target())),
  'hidden by the outer of two boxes': (target) => box(SCROLLS, box(`${SIZE}height:60px;overflow:auto`, target())),
  'in an inline box with overflow': (target) => `<span style="overflow:hidden">${target()}</span>`,
  'in display: contents with overflow': (target) => box('display:contents;overflow:hidden', target()),
  'display: contents in a scroll box': (target) => box(SCROLLS, box('display:contents', target())),
  'absolute in display: contents, position: relative': (target) =>
    box(SCROLLS, box('display:contents;position:relative', target('position:absolute'))),
  'fixed in display: contents, transform': (target) =>
    box(SCROLLS, box('display:contents;transform:scale(1)', target('position:fixed'))),
  'absolute in an inline box with transform': (target) =>
    box(SCROLLS, `<span style="transform:scale(1)">${target('position:absolute')}</span>`),
  'absolute in an inline box with position: relative': (target) =>
    box(SCROLLS, `<span style="position:relative">${target('position:absolute')}</span>`),
  'fixed in an inline box with filter': (target) =>
    box(SCROLLS, `<span style="filter:blur(0)">${target('position:fixed')}</span>`),
  'overflow: clip': (target) => box(`${SIZE}display:flow-root;overflow:clip`, target()),
  'overflow-x: clip only': (target) => box(`${SIZE}display:flow-root;overflow-x:clip`, target()),
  'overflow-y: clip only': (target) => box(`${SIZE}display:flow-root;overflow-y:clip`, target()),
  'overflow-x: clip only, to the right': (target, top) =>
    box(`${SIZE}display:flow-root;overflow-x:clip`, target(`margin:5px 0 0 ${top > 30 ? 95 : 5}px`)),
  'sticky, stuck': (target) =>
    `<div data-scroll="60" style="${SCROLLS}">${target('position:sticky;top:5px')}${box('height:200px', '')}</div>`,
  'sticky, not stuck': (target) => box(SCROLLS, target('position:sticky;top:0') + box('height:200px', '')),
  'absolute in sticky': (target) => box(SCROLLS, box('position:sticky;top:0', target('position:absolute'))),
  'scroll box at scale(2)': (target, top) => scaled(target, 2, top),
  'scroll box at scale(.5)': (target, top) => scaled(target, 0.5, top),
  'contain: paint, no overflow': (target) => box(`${SIZE}contain:paint`, target()),
  'shape in an svg': (_, __, rect) => svg('', rect()),
  'shape in a block svg': (_, __, rect) => svg('style="display:block"', rect()),
  'shape in a group in an svg': (_, __, rect) => svg('', `<g style="overflow:hidden">${rect()}</g>`),
  'shape in an svg that shows its overflow': (_, __, rect) => svg('style="overflow:visible"', rect()),
  'shape in an svg in an svg': (_, __, rect) =>
    `<svg width="100" height="70" viewBox="0 0 50 35"><svg width="45" height="15" viewBox="0 0 90 30">${rect()}</svg></svg>`,
  'shape with position: fixed in an svg': (_, __, rect) => svg('', rect('style="position:fixed"')),
  'fixed in a foreignObject': (target) =>
    svg('', `<foreignObject width="90" height="70">${target('position:fixed')}</foreignObject>`),
  'shape in an svg in a foreignObject': (_, __, rect) =>
    `<svg width="90" height="70"><foreignObject x="5" width="80" height="70">${svg('', rect())}</foreignObject></svg>`,
  'shape in an svg in a scroll box': (_, __, rect) =>
    box(SCROLLS, `<svg width="90" height="70" style="display:block">${rect()}</svg>`),
};

function scaled(target: (css?: string) => string, scale: number, top: number) {
  return box(
    `width:${90 / scale}px;height:${30 / scale}px;overflow:auto;transform:scale(${scale});transform-origin:0 0`,
    target(`width:${20 / scale}px;height:${10 / scale}px;margin-top:${(top > 30 ? 45 : 18) / scale}px`),
  );
}

function ClipCases() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const el of ref.current!.querySelectorAll('[data-scroll]'))
      el.scrollTop = Number(el.getAttribute('data-scroll'));
  }, []);
  const html = Object.entries(CASES).flatMap(([name, draw], index) =>
    ['in', 'out'].map((where) => {
      const top = where === 'in' ? 5 : 45;
      const id = `data-testid="clip-${index}-${where}" data-case="${name.replaceAll('"', '')} / ${where}"`;
      const target = (css = '') =>
        `<b ${id} style="display:block;width:20px;height:10px;margin-top:${top}px;background:#0a7;${css}"></b>`;
      const rect = (attributes = '') => `<rect ${id} y="${top}" width="20" height="10" fill="#0a7" ${attributes}/>`;
      return `<div style="height:75px">${draw(target, top, rect)}</div>`;
    }),
  );
  return (
    <div
      ref={ref}
      style={{ display: 'grid', gridTemplateColumns: 'repeat(14, 110px)', font: '10px/1 sans-serif' }}
      dangerouslySetInnerHTML={{ __html: html.join('') }}
    />
  );
}

const meta = { title: 'Checks/Clip cases', component: ClipCases } satisfies Meta<typeof ClipCases>;
export default meta;

export const All: StoryObj<typeof meta> = {};
