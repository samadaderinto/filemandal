import { expect, it } from 'vitest';
import { anchoredOffset, edgeSpeed } from '../src/engines/whiteboardViewport';

it('ramps toward either edge and caps speed outside the viewport', (): void => {
  expect(edgeSpeed(0, 600)).toBe(800);
  expect(edgeSpeed(24, 600)).toBe(200);
  expect(edgeSpeed(576, 600)).toBe(-200);
  expect(edgeSpeed(680, 600)).toBe(-800);
  expect(edgeSpeed(40, 80)).toBe(0);
  expect(edgeSpeed(0, 0)).toBe(0);
});

it('keeps the same world point beneath the zoom anchor', (): void => {
  const next: number = anchoredOffset(-120, 350, 0.5, 2);
  expect(350 / 2 - next).toBeCloseTo(350 / 0.5 + 120);
});
