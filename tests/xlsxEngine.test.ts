import { describe, expect, it } from 'vitest';
import { buildXlsxFromSheets, parseXlsxToSheets } from '../src/engines/xlsxEngine';

describe('xlsxEngine', () => {
  it('builds a real multi-sheet XLSX workbook and parses values and formulas back', async () => {
    const built = await buildXlsxFromSheets([
      {
        name: 'Budget',
        cells: {
          A1: { raw: 'Item' },
          B1: { raw: 'Amount' },
          A2: { raw: 'Rent' },
          B2: { raw: '1200' },
          A3: { raw: 'Total' },
          B3: { raw: '=SUM(B2:B2)' },
        },
      },
      {
        name: 'Notes',
        cells: {
          A1: { raw: 'Q4 Plan' },
        },
      },
    ]);

    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const parsed = await parseXlsxToSheets(built.value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value.length).toBe(2);
    expect(parsed.value[0]?.name).toBe('Budget');
    expect(parsed.value[0]?.cells['A1']?.raw).toBe('Item');
    expect(parsed.value[0]?.cells['B2']?.raw).toBe('1200');
    expect(parsed.value[0]?.cells['B3']?.raw).toBe('=SUM(B2:B2)');
    expect(parsed.value[1]?.name).toBe('Notes');
    expect(parsed.value[1]?.cells['A1']?.raw).toBe('Q4 Plan');
  });
});
