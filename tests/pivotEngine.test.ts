import { describe, expect, it } from 'vitest';
import { buildPivotTable, extractSheetTable } from '../src/engines/pivotEngine';

describe('pivotEngine', () => {
  it('extracts headers and builds 1D and 2D pivot summaries', () => {
    const cells = {
      A1: { raw: 'Region' },
      B1: { raw: 'Category' },
      C1: { raw: 'Sales' },
      A2: { raw: 'North' },
      B2: { raw: 'Hardware' },
      C2: { raw: '100' },
      A3: { raw: 'North' },
      B3: { raw: 'Software' },
      C3: { raw: '250' },
      A4: { raw: 'South' },
      B4: { raw: 'Hardware' },
      C4: { raw: '150' },
    };

    const table = extractSheetTable(cells, 10, 5);
    expect(table.headers).toEqual(['Region', 'Category', 'Sales']);
    expect(table.records.length).toBe(3);

    const oneD = buildPivotTable(table.records, {
      rowField: 'Region',
      valueField: 'Sales',
      agg: 'SUM',
    });
    expect(oneD.headers).toEqual(['Region', 'SUM(Sales)']);
    expect(oneD.rows).toEqual([
      ['North', '350'],
      ['South', '150'],
    ]);

    const twoD = buildPivotTable(table.records, {
      rowField: 'Region',
      colField: 'Category',
      valueField: 'Sales',
      agg: 'SUM',
    });
    expect(twoD.headers).toEqual(['Region', 'Hardware', 'Software', 'Grand Total']);
    expect(twoD.rows).toEqual([
      ['North', '100', '250', '350'],
      ['South', '150', '0', '150'],
    ]);
    expect(twoD.cells['D2']?.raw).toBe('350');
  });
});
