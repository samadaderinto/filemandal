import { describe, expect, it } from 'vitest';
import { fitPdfScale } from '../src/engines/viewerLayout';

describe('PDF viewer fit', (): void => {
  it('uses the available width and fits the full page when requested', (): void => {
    const page = { width: 600, height: 800 };
    expect(fitPdfScale({ width: 650, height: 495 }, page, 'width')).toBe(1);
    expect(fitPdfScale({ width: 650, height: 495 }, page, 'page')).toBe(0.5);
    expect(fitPdfScale({ width: 350, height: 895 }, page, 'page')).toBe(0.5);
  });
});
