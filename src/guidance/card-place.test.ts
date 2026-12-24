import { describe, expect, it } from 'vitest';

import { type Box, placeCard } from './card-place';

const area = { width: 1100, height: 800 };
const card = { width: 320, height: 70 };
const hits = (spot: { left: number; top: number }, box: Box) =>
  spot.left < box.left + box.width &&
  box.left < spot.left + card.width &&
  spot.top < box.top + box.height &&
  box.top < spot.top + card.height;

describe('placeCard', () => {
  it('stays at the top centre when nothing is there', () => {
    const target = { left: 500, top: 400, width: 100, height: 30 };
    const frame = { left: 350, top: 300, width: 400, height: 200 };
    expect(placeCard(card, area, { target, frame })).toEqual({ left: 390, top: 14 });
  });

  it('goes beside a long frame whose header is at the top (#71)', () => {
    const frame = { left: 350, top: 20, width: 400, height: 2000 };
    const header = { left: 350, top: 20, width: 400, height: 32 };
    const target = { left: 370, top: 100, width: 200, height: 30 };
    const spot = placeCard(card, area, { target, header, frame });
    expect(hits(spot, frame)).toBe(false);
  });

  it('goes below the target when the frame fills the canvas', () => {
    const frame = { left: -100, top: 10, width: 1400, height: 2000 };
    const header = { left: -100, top: 10, width: 1400, height: 32 };
    const target = { left: 20, top: 100, width: 1000, height: 200 };
    expect(placeCard(card, area, { target, header, frame })).toEqual({ left: 390, top: 716 });
  });

  it('gives up the header before the target when it must cover one', () => {
    const frame = { left: 0, top: 0, width: 1100, height: 2000 };
    const header = { left: 0, top: 0, width: 1100, height: 90 };
    const target = { left: 0, top: 110, width: 1100, height: 1900 };
    expect(hits(placeCard(card, area, { target, header, frame }), target)).toBe(false);
  });

  it('leaves the open thread clear, before the header', () => {
    const frame = { left: 0, top: 0, width: 1100, height: 800 };
    const header = { left: 0, top: 0, width: 1100, height: 90 };
    const target = { left: 0, top: 400, width: 700, height: 390 };
    const thread = { left: 724, top: 100, width: 320, height: 690 };
    const spot = placeCard(card, area, { target, thread, header, frame });
    expect(hits(spot, target)).toBe(false);
    expect(hits(spot, thread)).toBe(false);
  });

  it('moves when the thread opens under it', () => {
    const current = { left: 390, top: 14 };
    const frame = { left: 350, top: 300, width: 400, height: 200 };
    const target = { left: 500, top: 400, width: 100, height: 30 };
    const thread = { left: 624, top: 20, width: 320, height: 400 };
    expect(hits(placeCard(card, area, { target, thread, frame }, current), thread)).toBe(false);
  });

  it('leaves the zoom panel clear', () => {
    const frame = { left: 0, top: 0, width: 1100, height: 2000 };
    const header = { left: 0, top: 0, width: 1100, height: 90 };
    const target = { left: 0, top: 100, width: 700, height: 690 };
    const controls = { left: 850, top: 760, width: 242, height: 32 };
    expect(placeCard(card, area, { target, header, controls, frame })).toEqual({ left: 766, top: 365 });
  });

  it('keeps its place until the view moves something under it', () => {
    const current = { left: 14, top: 716 };
    const frame = { left: 350, top: 300, width: 400, height: 200 };
    const target = { left: 500, top: 400, width: 100, height: 30 };
    expect(placeCard(card, area, { target, frame }, current)).toBe(current);
    expect(placeCard(card, area, { target: { ...target, left: 100, top: 720 }, frame }, current)).not.toEqual(current);
  });

  it('stays inside a canvas too small for it', () => {
    const box = { left: 0, top: 0, width: 200, height: 50 };
    expect(placeCard(card, { width: 200, height: 50 }, { target: box, frame: box })).toEqual({ left: 14, top: 14 });
  });
});
