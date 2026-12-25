import JSZip from 'jszip';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

export interface XlsxSheetInput {
  readonly name: string;
  readonly cells: Readonly<Record<string, { readonly raw: string }>>;
}

export interface ParsedXlsxSheet {
  readonly name: string;
  readonly cells: Record<string, { readonly raw: string }>;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseCellRef(ref: string): { readonly col: number; readonly row: number } | null {
  const match: RegExpMatchArray | null = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const letters: string = match[1] ?? '';
  const row: number = Number.parseInt(match[2] ?? '0', 10);
  if (!letters || row <= 0) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return { col, row };
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned: string = name.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31);
  return cleaned || `Sheet${index + 1}`;
}

export async function buildXlsxFromSheets(
  sheets: ReadonlyArray<XlsxSheetInput>,
): Promise<Result<Uint8Array>> {
  if (sheets.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Cannot export an empty workbook.'));
  }
  try {
    const zip = new JSZip();
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    );

    const sheetOverrides: string[] = [];
    const sheetTags: string[] = [];
    const workbookRels: string[] = [];

    sheets.forEach((sheet: XlsxSheetInput, idx: number): void => {
      const sheetNum: number = idx + 1;
      const safeName: string = sanitizeSheetName(sheet.name, idx);
      sheetOverrides.push(
        `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      );
      sheetTags.push(`<sheet name="${escapeXml(safeName)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`);
      workbookRels.push(
        `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`,
      );

      const rowsMap = new Map<number, Array<{ readonly col: number; readonly ref: string; readonly raw: string }>>();
      for (const [ref, cell] of Object.entries(sheet.cells)) {
        if (!cell.raw) continue;
        const parsed = parseCellRef(ref);
        if (!parsed) continue;
        const list = rowsMap.get(parsed.row) ?? [];
        list.push({ col: parsed.col, ref: ref.toUpperCase(), raw: cell.raw });
        rowsMap.set(parsed.row, list);
      }

      const sortedRows: number[] = Array.from(rowsMap.keys()).sort((a, b) => a - b);
      const rowXmls: string[] = sortedRows.map((rowNum: number): string => {
        const cols = (rowsMap.get(rowNum) ?? []).sort((a, b) => a.col - b.col);
        const cellsXml: string = cols
          .map(({ ref, raw }): string => {
            if (raw.startsWith('=')) {
              return `<c r="${ref}"><f>${escapeXml(raw.slice(1))}</f></c>`;
            }
            const asNum: number = Number(raw);
            if (raw.trim() !== '' && Number.isFinite(asNum)) {
              return `<c r="${ref}" t="n"><v>${asNum}</v></c>`;
            }
            return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(raw)}</t></is></c>`;
          })
          .join('');
        return `<row r="${rowNum}">${cellsXml}</row>`;
      });

      zip.file(
        `xl/worksheets/sheet${sheetNum}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`,
      );
    });

    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheetOverrides.join('\n  ')}
</Types>`,
    );

    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetTags.join('\n    ')}
  </sheets>
</workbook>`,
    );

    zip.file(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRels.join('\n  ')}
</Relationships>`,
    );

    const outBytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
    return ok(outBytes);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to build XLSX workbook.'));
  }
}

function parseSharedStringsXml(xmlText: string): ReadonlyArray<string> {
  const strings: string[] = [];
  const siMatches = xmlText.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
  for (const match of siMatches) {
    const inner: string = match[1] ?? '';
    const tParts: string[] = [];
    for (const tMatch of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      tParts.push(unescapeXml(tMatch[1] ?? ''));
    }
    strings.push(tParts.join(''));
  }
  return strings;
}

function parseWorksheetXml(
  xmlText: string,
  sharedStrings: ReadonlyArray<string>,
): Record<string, { readonly raw: string }> {
  const cells: Record<string, { readonly raw: string }> = {};
  const cellMatches = xmlText.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g);
  for (const match of cellMatches) {
    const attrs: string = match[1] ?? '';
    const body: string = match[2] ?? '';
    const refMatch = attrs.match(/\br="([A-Za-z]+\d+)"/);
    if (!refMatch) continue;
    const ref: string = (refMatch[1] ?? '').toUpperCase();
    const typeMatch = attrs.match(/\bt="([^"]+)"/);
    const cellType: string = typeMatch?.[1] ?? '';

    const formulaMatch = body.match(/<f\b[^>]*>([\s\S]*?)<\/f>/);
    if (formulaMatch) {
      cells[ref] = { raw: `=${unescapeXml(formulaMatch[1] ?? '')}` };
      continue;
    }

    if (cellType === 'inlineStr') {
      const tParts: string[] = [];
      for (const tMatch of body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
        tParts.push(unescapeXml(tMatch[1] ?? ''));
      }
      const val: string = tParts.join('');
      if (val !== '') cells[ref] = { raw: val };
      continue;
    }

    const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
    if (!vMatch) continue;
    const rawV: string = unescapeXml(vMatch[1] ?? '');

    if (cellType === 's') {
      const idx: number = Number.parseInt(rawV, 10);
      const resolved: string = Number.isFinite(idx) ? (sharedStrings[idx] ?? '') : '';
      if (resolved !== '') cells[ref] = { raw: resolved };
    } else if (cellType === 'b') {
      cells[ref] = { raw: rawV === '1' ? 'TRUE' : 'FALSE' };
    } else if (rawV !== '') {
      cells[ref] = { raw: rawV };
    }
  }
  return cells;
}

export async function parseXlsxToSheets(
  bytes: Uint8Array,
): Promise<Result<ReadonlyArray<ParsedXlsxSheet>>> {
  if (bytes.byteLength === 0) {
    return err(createAppError('INVALID_INPUT', 'XLSX file is empty.'));
  }
  try {
    const zip: JSZip = await JSZip.loadAsync(bytes);
    const sharedFile = zip.file('xl/sharedStrings.xml');
    const sharedStrings: ReadonlyArray<string> = sharedFile
      ? parseSharedStringsXml(await sharedFile.async('text'))
      : [];

    const relTargets = new Map<string, string>();
    const relsFile = zip.file('xl/_rels/workbook.xml.rels');
    if (relsFile) {
      const relsXml: string = await relsFile.async('text');
      for (const relMatch of relsXml.matchAll(/<Relationship\b([^>]+)\/?>/g)) {
        const attrs: string = relMatch[1] ?? '';
        const id = attrs.match(/\bId="([^"]+)"/)?.[1];
        const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
        if (id && target) {
          const cleanTarget: string = target.replace(/^\/?xl\//, '').replace(/^\//, '');
          relTargets.set(id, `xl/${cleanTarget}`);
        }
      }
    }

    const sheets: ParsedXlsxSheet[] = [];
    const wbFile = zip.file('xl/workbook.xml');
    if (wbFile) {
      const wbXml: string = await wbFile.async('text');
      for (const sMatch of wbXml.matchAll(/<sheet\b([^>]+)\/?>/g)) {
        const attrs: string = sMatch[1] ?? '';
        const name: string = unescapeXml(attrs.match(/\bname="([^"]+)"/)?.[1] ?? `Sheet ${sheets.length + 1}`);
        const rId: string | undefined = attrs.match(/\br:id="([^"]+)"/)?.[1];
        const wsPath: string | undefined = rId ? relTargets.get(rId) : undefined;
        const wsFile = wsPath ? zip.file(wsPath) : null;
        if (wsFile) {
          const cells = parseWorksheetXml(await wsFile.async('text'), sharedStrings);
          sheets.push({ name, cells });
        }
      }
    }

    if (sheets.length === 0) {
      const fallbackEntries = Object.keys(zip.files)
        .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
        .sort();
      for (let i = 0; i < fallbackEntries.length; i += 1) {
        const p: string | undefined = fallbackEntries[i];
        if (!p) continue;
        const f = zip.file(p);
        if (!f) continue;
        sheets.push({
          name: `Sheet ${i + 1}`,
          cells: parseWorksheetXml(await f.async('text'), sharedStrings),
        });
      }
    }

    if (sheets.length === 0) {
      return err(createAppError('PARSE_FAILED', 'No worksheets found in XLSX file.'));
    }
    return ok(sheets);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to parse XLSX file.'));
  }
}
