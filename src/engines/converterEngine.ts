import { PDFDocument, PDFImage, PDFPage } from 'pdf-lib';
import { type EpubChapter, buildEpubFromChapters, parseEpub } from './epubEngine';
import { type NamedBinaryFile, zipNamedFiles } from './imageEngine';
import { type PdfImageInput } from './pdfEngine';
import { mapWithConcurrency } from '../shared/asyncPool';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

function parseCsvRows(csvText: string): ReadonlyArray<ReadonlyArray<string>> {
  const lines: string[] = csvText.replace(/\r\n/g, '\n').split('\n').filter((l) => l.length > 0);
  return lines.map((line: string) => {
    const values: string[] = [];
    let current: string = '';
    let inQuotes: boolean = false;
    for (let i: number = 0; i < line.length; i += 1) {
      const ch: string | undefined = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        values.push(current);
        current = '';
      } else if (ch !== undefined) {
        current += ch;
      }
    }
    values.push(current);
    return values;
  });
}

export function csvToJson(csvText: string): Result<string> {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return err(createAppError('INVALID_INPUT', 'CSV must have a header row and at least one data row.'));
  }
  const headers: ReadonlyArray<string> = rows[0] ?? [];
  const records: Array<Record<string, string>> = [];
  for (let r: number = 1; r < rows.length; r += 1) {
    const row: ReadonlyArray<string> = rows[r] ?? [];
    const obj: Record<string, string> = {};
    headers.forEach((h: string, idx: number) => {
      obj[h || `col_${idx + 1}`] = row[idx] ?? '';
    });
    records.push(obj);
  }
  return ok(JSON.stringify(records, null, 2));
}

export function jsonToCsv(jsonText: string): Result<string> {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return err(createAppError('INVALID_INPUT', 'JSON must be a non-empty array of objects.'));
    }
    const headers: string[] = [];
    const headerSet: Set<string> = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'object' && item !== null) {
        for (const key of Object.keys(item)) {
          if (!headerSet.has(key)) {
            headerSet.add(key);
            headers.push(key);
          }
        }
      }
    }
    const escapeCell = (val: string): string =>
      val.includes(',') || val.includes('"') || val.includes('\n')
        ? `"${val.replace(/"/g, '""')}"`
        : val;

    const lines: string[] = [headers.map(escapeCell).join(',')];
    for (const item of parsed) {
      const record = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
      lines.push(
        headers.map((h: string) => escapeCell(String(record[h] ?? ''))).join(','),
      );
    }
    return ok(lines.join('\n'));
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Invalid JSON input.'));
  }
}

export function csvToMarkdownTable(csvText: string): Result<string> {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return err(createAppError('INVALID_INPUT', 'CSV is empty.'));
  }
  const header: ReadonlyArray<string> = rows[0] ?? [];
  const colCount: number = header.length;
  const headerLine: string = `| ${header.join(' | ')} |`;
  const sepLine: string = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const bodyLines: string[] = rows.slice(1).map((r) => {
    const padded = Array.from({ length: colCount }, (_v, i: number) => r[i] ?? '');
    return `| ${padded.join(' | ')} |`;
  });
  return ok([headerLine, sepLine, ...bodyLines].join('\n'));
}

export function csvToHtmlTable(title: string, csvText: string): Result<string> {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return err(createAppError('INVALID_INPUT', 'CSV is empty.'));
  }
  const escapeHtml = (v: string): string =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const header = rows[0] ?? [];
  const thead: string = `<thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
  const tbody: string = `<tbody>${rows
    .slice(1)
    .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody>`;
  return ok(
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(
      title,
    )}</title><style>body{font-family:sans-serif;padding:24px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#f1f5f9}</style></head><body><h1>${escapeHtml(
      title,
    )}</h1><table>${thead}${tbody}</table></body></html>`,
  );
}

export function formatOrMinifyJson(jsonText: string, mode: 'pretty' | 'minify'): Result<string> {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return ok(mode === 'pretty' ? JSON.stringify(parsed, null, 2) : JSON.stringify(parsed));
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Invalid JSON file.'));
  }
}

export function splitPlainTextIntoChapters(text: string): ReadonlyArray<EpubChapter> {
  const clean: string = text.replace(/\r\n/g, '\n').trim();
  if (clean.length === 0) return [];
  const paragraphs: string[] = clean.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const chunkSize: number = 12;
  const chapters: EpubChapter[] = [];

  for (let i: number = 0; i < paragraphs.length; i += chunkSize) {
    const slice: string[] = paragraphs.slice(i, i + chunkSize);
    const chNum: number = Math.floor(i / chunkSize) + 1;
    chapters.push({
      id: `ch-${chNum}`,
      title: `Chapter ${chNum}`,
      htmlContent: slice.map((p) => `<p>${p.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join(''),
    });
  }
  return chapters;
}

export async function mergeEpubs(
  epubBuffers: ReadonlyArray<Uint8Array>,
  title: string,
  author: string,
): Promise<Result<Uint8Array>> {
  if (epubBuffers.length < 2) {
    return err(createAppError('INVALID_INPUT', 'Select at least 2 EPUB files to merge.'));
  }
  const allChapters: EpubChapter[] = [];
  for (let i: number = 0; i < epubBuffers.length; i += 1) {
    const buf: Uint8Array | undefined = epubBuffers[i];
    if (!buf) continue;
    const parsed = await parseEpub(buf);
    if (!parsed.ok) return parsed;
    parsed.value.chapters.forEach((ch: EpubChapter, chIdx: number) => {
      allChapters.push({
        id: `book-${i + 1}-ch-${chIdx + 1}`,
        title: `${parsed.value.title} — ${ch.title}`,
        htmlContent: ch.htmlContent,
      });
    });
  }
  return buildEpubFromChapters(title, author, allChapters);
}

export async function imagesToContactSheetPdf(
  images: ReadonlyArray<PdfImageInput>,
  columnsPerRow: 2 | 3 = 3,
): Promise<Result<Uint8Array>> {
  if (images.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Select at least one image.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.create();
    const pageW: number = 595.28;
    const pageH: number = 841.89;
    const margin: number = 28;
    const gap: number = 12;
    const cellW: number = (pageW - margin * 2 - gap * (columnsPerRow - 1)) / columnsPerRow;
    const cellH: number = cellW;
    const rowsPerPage: number = Math.max(1, Math.floor((pageH - margin * 2) / (cellH + gap)));
    const perPage: number = columnsPerRow * rowsPerPage;

    let page: PDFPage = doc.addPage([pageW, pageH]);
    for (let i: number = 0; i < images.length; i += 1) {
      if (i > 0 && i % perPage === 0) {
        page = doc.addPage([pageW, pageH]);
      }
      const imgInput: PdfImageInput | undefined = images[i];
      if (!imgInput) continue;
      const embedded: PDFImage =
        imgInput.mimeType === 'image/png'
          ? await doc.embedPng(imgInput.bytes)
          : await doc.embedJpg(imgInput.bytes);

      const idxOnPage: number = i % perPage;
      const col: number = idxOnPage % columnsPerRow;
      const row: number = Math.floor(idxOnPage / columnsPerRow);

      const x: number = margin + col * (cellW + gap);
      const y: number = pageH - margin - (row + 1) * cellH - row * gap;

      const scale: number = Math.min(cellW / embedded.width, cellH / embedded.height);
      const drawW: number = embedded.width * scale;
      const drawH: number = embedded.height * scale;

      page.drawImage(embedded, {
        x: x + (cellW - drawW) / 2,
        y: y + (cellH - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }

    const bytes: Uint8Array = await doc.save();
    return ok(bytes);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to create contact sheet PDF.'));
  }
}

export async function generateAppIconPackZip(imageBytes: Uint8Array): Promise<Result<Uint8Array>> {
  try {
    const blob: Blob = new Blob([imageBytes.slice()]);
    const url: string = URL.createObjectURL(blob);
    const img: HTMLImageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el: HTMLImageElement = new Image();
      el.onload = (): void => resolve(el);
      el.onerror = (): void => reject(new Error('Failed to decode source icon image.'));
      el.src = url;
    });
    URL.revokeObjectURL(url);

    const sizes: ReadonlyArray<number> = [16, 32, 64, 128, 256, 512];
    const files: NamedBinaryFile[] = [];

    for (const size of sizes) {
      const canvas: HTMLCanvasElement = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(img, 0, 0, size, size);
      const outBlob: Blob | null = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (outBlob) {
        const buf: ArrayBuffer = await outBlob.arrayBuffer();
        files.push({ name: `icon-${size}x${size}.png`, bytes: new Uint8Array(buf) });
      }
    }

    return zipNamedFiles(files);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to generate app icon pack.'));
  }
}

export async function batchTransformImagesToZip(
  files: ReadonlyArray<NamedBinaryFile>,
  mode: 'grayscale' | 'strip-exif' | 'watermark',
  watermarkText: string = 'filemanDAL',
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<Uint8Array>> {
  if (files.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Select at least one image.'));
  }
  try {
    const transformed = await mapWithConcurrency(
      files,
      4,
      async (file: NamedBinaryFile): Promise<Result<NamedBinaryFile>> => {
        const blob: Blob = new Blob([file.bytes.slice()]);
        const url: string = URL.createObjectURL(blob);
        const img: HTMLImageElement = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el: HTMLImageElement = new Image();
          el.onload = (): void => resolve(el);
          el.onerror = (): void => reject(new Error(`Failed to decode "${file.name}".`));
          el.src = url;
        });
        URL.revokeObjectURL(url);

        const w: number = img.naturalWidth || img.width;
        const h: number = img.naturalHeight || img.height;
        const canvas: HTMLCanvasElement = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
        if (!ctx) {
          return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
        }

        if (mode === 'grayscale') {
          ctx.filter = 'grayscale(100%)';
        }
        ctx.drawImage(img, 0, 0, w, h);
        if (mode === 'watermark' && watermarkText.trim().length > 0) {
          ctx.filter = 'none';
          ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.font = `bold ${Math.max(18, Math.floor(w / 18))}px sans-serif`;
          ctx.fillText(watermarkText, 24, h - 28);
        }

        const outBlob: Blob | null = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/png'),
        );
        if (!outBlob) {
          return err(createAppError('CONVERSION_FAILED', `Failed to encode "${file.name}".`));
        }
        const buf: ArrayBuffer = await outBlob.arrayBuffer();
        const base: string = file.name.replace(/\.[^.]+$/, '');
        return ok({ name: `${base}.png`, bytes: new Uint8Array(buf) });
      },
      onProgress,
    );
    if (!transformed.ok) return transformed;
    return zipNamedFiles(transformed.value);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to batch process images.'));
  }
}
