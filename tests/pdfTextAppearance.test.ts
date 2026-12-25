import { describe, expect, it } from 'vitest';
import { pdfTextAppearance } from '../src/engines/pdfTextAppearance';

describe('PDF typing appearance', (): void => {
  it('keeps the source font family, weight, style and baseline', (): void => {
    expect(pdfTextAppearance({ name: 'Times-BoldItalic' }, 'serif', 0.69)).toEqual({
      fontFamily: '"Times New Roman", Times, serif',
      fontWeight: 700,
      fontStyle: 'italic',
      ascent: 0.69,
    });
  });

  it('uses the PDF fallback when font metadata is unavailable', (): void => {
    expect(pdfTextAppearance(undefined, 'monospace', undefined).fontFamily).toBe('monospace');
  });
});
