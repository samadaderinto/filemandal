import { describe, expect, it } from 'vitest';
import {
  csvToHtmlTable,
  csvToJson,
  csvToMarkdownTable,
  formatOrMinifyJson,
  imagesToContactSheetPdf,
  jsonToCsv,
  mergeEpubs,
  splitPlainTextIntoChapters,
} from '../src/engines/converterEngine';
import { buildEpubFromChapters, parseEpub } from '../src/engines/epubEngine';
import { getPdfPageCount } from '../src/engines/pdfEngine';

const TINY_PNG_BYTES: Uint8Array = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('converterEngine', () => {
  it('converts CSV <-> JSON, Markdown table, and HTML table', () => {
    const csv: string = 'name,role\nSamad,Owner\nAlex,Editor';
    const jsonRes = csvToJson(csv);
    expect(jsonRes.ok).toBe(true);
    if (!jsonRes.ok) return;

    const backToCsv = jsonToCsv(jsonRes.value);
    expect(backToCsv.ok).toBe(true);
    if (backToCsv.ok) expect(backToCsv.value).toContain('Samad,Owner');

    const mdRes = csvToMarkdownTable(csv);
    expect(mdRes.ok).toBe(true);
    if (mdRes.ok) expect(mdRes.value).toContain('| name | role |');

    const htmlRes = csvToHtmlTable('Team', csv);
    expect(htmlRes.ok).toBe(true);
    if (htmlRes.ok) expect(htmlRes.value).toContain('<table>');
  });

  it('formats and minifies JSON safely', () => {
    const min = formatOrMinifyJson('{\n  "a": 1\n}', 'minify');
    expect(min.ok).toBe(true);
    if (min.ok) expect(min.value).toBe('{"a":1}');

    const bad = formatOrMinifyJson('{bad json', 'pretty');
    expect(bad.ok).toBe(false);
  });

  it('splits plain text into EPUB chapters and merges multiple EPUBs', async () => {
    const chapters = splitPlainTextIntoChapters('Para 1\n\nPara 2');
    expect(chapters.length).toBe(1);

    const epub1 = await buildEpubFromChapters('Vol 1', 'Author', chapters);
    const epub2 = await buildEpubFromChapters('Vol 2', 'Author', chapters);
    expect(epub1.ok && epub2.ok).toBe(true);
    if (!epub1.ok || !epub2.ok) return;

    const merged = await mergeEpubs([epub1.value, epub2.value], 'Omnibus', 'Author');
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;

    const parsed = await parseEpub(merged.value);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.chapters.length).toBe(2);
  });

  it('creates a contact sheet grid PDF from images', async () => {
    const res = await imagesToContactSheetPdf(
      [
        { name: '1.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
        { name: '2.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
        { name: '3.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
      ],
      3,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const count = await getPdfPageCount(res.value);
    expect(count.ok).toBe(true);
    if (count.ok) expect(count.value).toBe(1);
  });
});
