import { describe, expect, it } from 'vitest';
import { decodeSheetClipboard, encodeSheetClipboard, readRichClipboardHtml } from '../src/engines/sheetClipboard';

describe('Sheet clipboard', (): void => {
  it('round-trips formatted cells and escapes clipboard HTML', (): void => {
    const data: ReturnType<typeof encodeSheetClipboard> = encodeSheetClipboard([
      [{ raw: '<hello>', bold: true, italic: true, bgColor: '#336699', numberFormat: 'percent' }],
    ]);
    expect(data.text).toBe('<hello>');
    expect(data.html).toContain('<em><strong>&lt;hello&gt;</strong></em>');
    expect(decodeSheetClipboard(data.json)).toMatchObject({
      ok: true, value: [[{ raw: '<hello>', bold: true, italic: true, bgColor: '#336699', numberFormat: 'percent' }]],
    });
  });
});

it('recognizes bold from another app’s rich clipboard', (): void => {
  expect(readRichClipboardHtml('<span style="font-weight: 700">Budget</span>', 'Budget'))
    .toMatchObject([[{ raw: 'Budget', bold: true }]]);
});
