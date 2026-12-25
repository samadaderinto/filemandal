import { describe, expect, it } from 'vitest';
import {
  extractLegacyBinaryText,
  legacyDocBytesToPlainHtml,
  legacyXlsToSheetCells,
} from '../src/engines/legacyOfficeEngine';

describe('legacyOfficeEngine', () => {
  it('extracts UTF-16LE strings from legacy binary .xls/.doc streams', () => {
    const text = 'Revenue\u0000Summary';
    const utf16 = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      utf16[i * 2] = text.charCodeAt(i);
      utf16[i * 2 + 1] = 0;
    }

    const lines = extractLegacyBinaryText(utf16);
    expect(lines).toEqual(['Revenue', 'Summary']);

    const cells = legacyXlsToSheetCells(utf16);
    expect(cells['A1']?.raw).toBe('Revenue');
    expect(cells['A2']?.raw).toBe('Summary');

    const html = legacyDocBytesToPlainHtml(utf16);
    expect(html).toBe('<p>Revenue</p><p>Summary</p>');
  });
});
