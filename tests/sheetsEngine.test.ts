import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { getPdfPageCount } from '../src/engines/pdfEngine';
import {
  cellKey,
  colIndexToLabel,
  computeAutoFitColWidth,
  computeRangeStats,
  csvToSheet,
  deleteColAt,
  deleteRowAt,
  evaluateCellDisplay,
  expandRange,
  extractHyperlink,
  formatCellValue,
  insertColAt,
  insertRowAt,
  SHEET_TEMPLATES,
  sheetToCsv,
  sheetToHtmlTable,
  sheetToPdf,
  sheetToXlsxBytes,
  shiftFormulaReferences,
  sortSheetRowsByColumn,
} from '../src/engines/sheetsEngine';
import { type SheetCell, type SheetDocument } from '../src/shared/models';

describe('sheetsEngine', () => {
  it('converts column indices to spreadsheet labels and expands ranges', () => {
    expect(colIndexToLabel(0)).toBe('A');
    expect(colIndexToLabel(25)).toBe('Z');
    expect(colIndexToLabel(26)).toBe('AA');
    expect(cellKey(0, 0)).toBe('A1');
    expect(expandRange('A1', 'B2')).toEqual(['A1', 'B1', 'A2', 'B2']);
  });

  it('evaluates SUM, AVG, MIN, MAX, COUNT, and arithmetic formulas', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: '10' },
      A2: { raw: '20' },
      A3: { raw: '30' },
      B1: { raw: '=SUM(A1:A3)' },
      B2: { raw: '=AVG(A1:A3)' },
      B3: { raw: '=MIN(A1:A3)' },
      B4: { raw: '=MAX(A1:A3)' },
      B5: { raw: '=COUNT(A1:A3)' },
      C1: { raw: '=(A1+A2)*2' },
    };

    expect(evaluateCellDisplay('B1', cells)).toBe('60');
    expect(evaluateCellDisplay('B2', cells)).toBe('20');
    expect(evaluateCellDisplay('B3', cells)).toBe('10');
    expect(evaluateCellDisplay('B4', cells)).toBe('30');
    expect(evaluateCellDisplay('B5', cells)).toBe('3');
    expect(evaluateCellDisplay('C1', cells)).toBe('60');
  });

  it('detects cyclic references and division by zero safely', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: '=B1+1' },
      B1: { raw: '=A1+1' },
      C1: { raw: '10' },
      C2: { raw: '0' },
      C3: { raw: '=C1/C2' },
    };

    expect(evaluateCellDisplay('A1', cells)).toBe('#CYCLE!');
    expect(evaluateCellDisplay('C3', cells)).toBe('#DIV/0!');
  });

  it('round-trips CSV import/export and exports valid PDF', async () => {
    const csv: string = 'Name,Score\nAlice,95\nBob,88';
    const doc: SheetDocument = csvToSheet('Grades', csv);
    expect(doc.cells['A1']?.raw).toBe('Name');
    expect(doc.cells['B2']?.raw).toBe('95');

    const exportedCsv: string = sheetToCsv(doc);
    expect(exportedCsv).toContain('Alice,95');

    const pdfRes = await sheetToPdf(doc);
    expect(pdfRes.ok).toBe(true);
    if (pdfRes.ok) {
      const count = await getPdfPageCount(pdfRes.value);
      expect(count.ok).toBe(true);
      if (count.ok) expect(count.value).toBe(1);
    }
  });

  it('evaluates IF, HYPERLINK, CONCAT, MEDIAN, ROUND, and range stats', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: '15' },
      A2: { raw: '25' },
      A3: { raw: '100' },
      B1: { raw: '=IF(A1>10, "Pass", "Fail")' },
      B2: { raw: '=HYPERLINK("https://filemandal.local", "Docs")' },
      B3: { raw: '=CONCAT("Score: ", A1)' },
      B4: { raw: '=MEDIAN(A1:A3)' },
      B5: { raw: '=ROUND(3.14159, 2)' },
    };

    expect(evaluateCellDisplay('B1', cells)).toBe('Pass');
    expect(evaluateCellDisplay('B2', cells)).toBe('Docs');
    expect(extractHyperlink(cells['B2'], cells)).toBe('https://filemandal.local');
    expect(evaluateCellDisplay('B3', cells)).toBe('Score: 15');
    expect(evaluateCellDisplay('B4', cells)).toBe('25');
    expect(evaluateCellDisplay('B5', cells)).toBe('3.14');
    expect(formatCellValue('45', 'currency')).toBe('$45.00');
    expect(formatCellValue('0.25', 'percent')).toBe('25.0%');

    const stats = computeRangeStats(['A1', 'A2', 'A3'], cells);
    expect(stats.sum).toBe(140);
    expect(stats.max).toBe(100);
  });

  it('sorts rows by column while preserving header row', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: 'Name' },
      B1: { raw: 'Score' },
      A2: { raw: 'Zara' },
      B2: { raw: '90' },
      A3: { raw: 'Adam' },
      B3: { raw: '70' },
    };

    const sorted = sortSheetRowsByColumn(cells, 5, 2, 0, 'asc', true);
    expect(sorted['A1']?.raw).toBe('Name');
    expect(sorted['A2']?.raw).toBe('Adam');
    expect(sorted['A3']?.raw).toBe('Zara');
  });

  it('preserves empty formatted cells and formatting-only rows when sorting', (): void => {
    const cells: Readonly<Record<string, SheetCell>> = {
      A1: { raw: 'Header' }, A2: { raw: 'Zulu' }, B2: { raw: '', bold: true },
      B3: { raw: '', bgColor: '#ffeedd' }, A4: { raw: 'Alpha' },
    };
    expect(sortSheetRowsByColumn(cells, 5, 2, 0, 'asc')).toEqual({
      A1: cells['A1'], A2: cells['A4'], B3: cells['B3'], A4: cells['A2'], B4: cells['B2'],
    });
  });

  it('evaluates SUMIF, COUNTIF, VLOOKUP, and shifts formula references', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: 'Apple' },
      B1: { raw: '10' },
      A2: { raw: 'Banana' },
      B2: { raw: '25' },
      A3: { raw: 'Apple' },
      B3: { raw: '15' },
      C1: { raw: '=COUNTIF(A1:A3, "Apple")' },
      C2: { raw: '=SUMIF(A1:A3, "Apple", B1:B3)' },
      C3: { raw: '=VLOOKUP("Banana", A1:B3, 2)' },
    };

    expect(evaluateCellDisplay('C1', cells)).toBe('2');
    expect(evaluateCellDisplay('C2', cells)).toBe('25');
    expect(evaluateCellDisplay('C3', cells)).toBe('25');
    expect(shiftFormulaReferences('=A1+B2', 2, 1)).toBe('=B3+C4');
  });

  it('inserts and deletes rows and columns cleanly and builds HTML table', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: 'Header' },
      A2: { raw: 'Row2' },
      B2: { raw: 'ValB2' },
    };

    const withRow = insertRowAt(cells, 1);
    expect(withRow['A1']?.raw).toBe('Header');
    expect(withRow['A3']?.raw).toBe('Row2');

    const deletedRow = deleteRowAt(withRow, 1);
    expect(deletedRow['A2']?.raw).toBe('Row2');

    const withCol = insertColAt(cells, 1);
    expect(withCol['C2']?.raw).toBe('ValB2');

    const deletedCol = deleteColAt(withCol, 1);
    expect(deletedCol['B2']?.raw).toBe('ValB2');

    expect(SHEET_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    const html = sheetToHtmlTable('Budget', cells, 5, 3);
    expect(html).toContain('<table');
    expect(html).toContain('ValB2');
  });

  it('evaluates namedRanges in formulas and computes auto-fit column widths', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: '10' },
      A2: { raw: '20' },
      A3: { raw: '30' },
      B1: { raw: '=SUM(Expenses)' },
      B2: { raw: 'Very Long Budget Description Here' },
    };
    const namedRanges: Record<string, string> = { Expenses: 'A1:A3' };
    expect(evaluateCellDisplay('B1', cells, new Set<string>(), namedRanges)).toBe('60');
    const col0W: number = computeAutoFitColWidth(cells, 0, 10);
    const col1W: number = computeAutoFitColWidth(cells, 1, 10);
    expect(col1W).toBeGreaterThan(col0W);
    expect(col1W).toBeGreaterThanOrEqual(200);
  });

  it('evaluates XLOOKUP, INDEX, MATCH, IFS, text/math/date/PMT formulas and exports real XLSX', async () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: 'SKU-1' },
      B1: { raw: '120' },
      A2: { raw: 'SKU-2' },
      B2: { raw: '340' },
      C1: { raw: '=XLOOKUP("SKU-2", A1:A2, B1:B2, "0")' },
      C2: { raw: '=INDEX(A1:B2, MATCH("SKU-2", A1:A2, 0), 2)' },
      C3: { raw: '=IFS(B2>300, "High", B2>100, "Med")' },
      C4: { raw: '=LEFT("FilemanDAL", 7)' },
      C5: { raw: '=RIGHT("FilemanDAL", 3)' },
      C6: { raw: '=MID("FilemanDAL", 5, 3)' },
      C7: { raw: '=DATE(2026, 11, 29)' },
      C8: { raw: '=ABS(-42)' },
      C9: { raw: '=SQRT(81)' },
      C10: { raw: '=POWER(2, 5)' },
    };

    expect(evaluateCellDisplay('C1', cells)).toBe('340');
    expect(evaluateCellDisplay('C2', cells)).toBe('340');
    expect(evaluateCellDisplay('C3', cells)).toBe('High');
    expect(evaluateCellDisplay('C4', cells)).toBe('Fileman');
    expect(evaluateCellDisplay('C5', cells)).toBe('DAL');
    expect(evaluateCellDisplay('C6', cells)).toBe('man');
    expect(evaluateCellDisplay('C7', cells)).toBe('2026-11-29');
    expect(evaluateCellDisplay('C8', cells)).toBe('42');
    expect(evaluateCellDisplay('C9', cells)).toBe('9');
    expect(evaluateCellDisplay('C10', cells)).toBe('32');

    const doc: SheetDocument = {
      id: 'xlsx-1',
      title: 'Export Test',
      rowCount: 10,
      colCount: 3,
      cells,
      updatedAt: Date.now(),
    };
    const xlsxRes = await sheetToXlsxBytes(doc);
    expect(xlsxRes.ok).toBe(true);
    if (xlsxRes.ok) {
      const zip = await JSZip.loadAsync(xlsxRes.value);
      const sheet1Xml = await zip.file('xl/worksheets/sheet1.xml')?.async('string');
      expect(sheet1Xml).toContain('SKU-2');
      expect(sheet1Xml).toContain('340');
    }
  });

  it('evaluates SUMIFS, COUNTIFS, and SPARKLINE formulas', () => {
    const cells: Record<string, SheetCell> = {
      A1: { raw: 'East' },
      B1: { raw: 'Food' },
      C1: { raw: '50' },
      A2: { raw: 'East' },
      B2: { raw: 'Tech' },
      C2: { raw: '200' },
      A3: { raw: 'West' },
      B3: { raw: 'Tech' },
      C3: { raw: '300' },
      D1: { raw: '=COUNTIFS(A1:A3, "East", B1:B3, "Tech")' },
      D2: { raw: '=SUMIFS(C1:C3, A1:A3, "East", B1:B3, "Tech")' },
      D3: { raw: '=SPARKLINE(C1:C3)' },
    };
    expect(evaluateCellDisplay('D1', cells)).toBe('1');
    expect(evaluateCellDisplay('D2', cells)).toBe('200');
    expect(evaluateCellDisplay('D3', cells)).toBe('__SPARK__:50,200,300');
  });
});
