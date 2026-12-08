import { describe, expect, it } from 'vitest';

import { heightStepFor, heightToSave } from './HeightHandle';

describe('heightStepFor', () => {
  it('grows with Down and Right, shrinks with Up and Left, larger with Shift', () => {
    expect(heightStepFor('ArrowDown', false)).toBe(10);
    expect(heightStepFor('ArrowRight', true)).toBe(50);
    expect(heightStepFor('ArrowUp', false)).toBe(-10);
    expect(heightStepFor('ArrowLeft', true)).toBe(-50);
    expect(heightStepFor('Enter', false)).toBeUndefined();
  });
});

describe('heightToSave', () => {
  it("saves none at the story's own height, so it follows its content again", () => {
    expect(heightToSave(480, 480)).toBeNull();
    expect(heightToSave(480, 479.6)).toBeNull();
    expect(heightToSave(480, 500)).toBe(480);
    expect(heightToSave(480, undefined)).toBe(480);
  });
});
