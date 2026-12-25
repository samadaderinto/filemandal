import { type SheetCell } from '../shared/models';
import { err, ok, toAppError, type Result } from '../shared/result';

export const SHEET_CLIPBOARD_TYPE: string = 'application/x-filemandal-cells+json';
export type ClipboardCells = readonly (readonly SheetCell[])[];

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character: string): string =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

export function encodeSheetClipboard(cells: ClipboardCells): { readonly text: string; readonly html: string; readonly json: string } {
  return {
    text: cells.map((row: readonly SheetCell[]): string => row.map((cell: SheetCell): string => cell.raw).join('\t')).join('\n'),
    html: '<table>' + cells.map((row: readonly SheetCell[]): string => '<tr>' + row.map((cell: SheetCell): string => {
      let value: string = escapeHtml(cell.raw);
      if (cell.bold) value = '<strong>' + value + '</strong>';
      if (cell.italic) value = '<em>' + value + '</em>';
      if (cell.underline) value = '<u>' + value + '</u>';
      if (cell.strikethrough) value = '<s>' + value + '</s>';
      return '<td>' + value + '</td>';
    }).join('') + '</tr>').join('') + '</table>',
    json: JSON.stringify(cells),
  };
}

export function decodeSheetClipboard(json: string): Result<ClipboardCells> {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value) || value.length === 0) throw new Error('Expected a cell grid.');
    const rows: readonly unknown[] = value;
    const cells: ClipboardCells = rows.map((row: unknown): readonly SheetCell[] => {
      if (!Array.isArray(row) || row.length === 0) throw new Error('Expected a row of cells.');
      const items: readonly unknown[] = row;
      return items.map((item: unknown): SheetCell => {
        if (typeof item !== 'object' || item === null || !('raw' in item) || typeof item.raw !== 'string') {
          throw new Error('Expected a cell with text.');
        }
        const cell: Record<string, unknown> = item as Record<string, unknown>;
        const format: unknown = cell['numberFormat'];
        const align: unknown = cell['align'];
        const fontSize: unknown = cell['fontSize'];
        const color = (key: string): string | undefined => {
          const value: unknown = cell[key];
          return typeof value === 'string' && /^#[a-f\d]{3,8}$/i.test(value) ? value : undefined;
        };
        const bgColor: string | undefined = color('bgColor');
        const textColor: string | undefined = color('textColor');
        const fontFamily: unknown = cell['fontFamily'];
        const href: unknown = cell['href'];
        return {
          raw: item.raw, bold: cell['bold'] === true, italic: cell['italic'] === true,
          underline: cell['underline'] === true, strikethrough: cell['strikethrough'] === true,
          border: cell['border'] === true, wrapText: cell['wrapText'] === true,
          checkbox: cell['checkbox'] === true,
          ...(Array.isArray(cell['dropdownOptions']) ? {
            dropdownOptions: (cell['dropdownOptions'] as readonly unknown[]).filter((option: unknown): option is string => typeof option === 'string'),
          } : {}),
          ...(typeof href === 'string' && /^(https?:\/\/|mailto:)/i.test(href) ? { href } : {}),
          ...(align === 'left' || align === 'center' || align === 'right' ? { align } : {}),
          ...(format === 'plain' || format === 'currency' || format === 'percent' || format === 'decimal' ? { numberFormat: format } : {}),
          ...(typeof fontSize === 'number' && Number.isFinite(fontSize) && fontSize > 0 ? { fontSize } : {}),
          ...(typeof fontFamily === 'string' ? { fontFamily } : {}),
          ...(bgColor ? { bgColor } : {}), ...(textColor ? { textColor } : {}),
        };
      });
    });
    return ok(cells);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Could not read copied cells.'));
  }
}

export function readRichClipboardHtml(html: string, plainText: string): ClipboardCells | null {
  if (!html) return null;
  const template: HTMLTemplateElement = document.createElement('template');
  template.innerHTML = html;
  const readStyle = (root: ParentNode, raw: string): SheetCell => {
    const elements: Element[] = Array.from(root.querySelectorAll('strong,b,em,i,u,s,strike,del,[style]'));
    if (root instanceof HTMLElement) elements.unshift(root);
    const style: string = elements.map((element: Element): string => element.getAttribute('style') ?? '').join(';');
    return {
      raw,
      bold: elements.some((element: Element): boolean => element.matches('strong,b')) || /font-weight\s*:\s*(?:bold\b|[6-9]00\b)/i.test(style),
      italic: elements.some((element: Element): boolean => element.matches('em,i')) || /font-style\s*:\s*italic/i.test(style),
      underline: elements.some((element: Element): boolean => element.matches('u')) || /text-decoration[^:]*:[^;]*underline/i.test(style),
      strikethrough: elements.some((element: Element): boolean => element.matches('s,strike,del')) || /text-decoration[^:]*:[^;]*line-through/i.test(style),
    };
  };
  const table: HTMLTableElement | null = template.content.querySelector('table');
  if (table) return Array.from(table.rows, (row: HTMLTableRowElement): SheetCell[] =>
    Array.from(row.cells, (cell: HTMLTableCellElement): SheetCell => readStyle(cell, cell.textContent ?? '')));
  if (!plainText || /[\r\n\t]/.test(plainText)) return null;
  const cell: SheetCell = readStyle(template.content, plainText);
  return cell.bold || cell.italic || cell.underline || cell.strikethrough ? [[cell]] : null;
}
