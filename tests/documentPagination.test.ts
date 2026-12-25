import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { paginateBlocks } from '../src/engines/documentPagination';
import { buildDocxFromHtml } from '../src/engines/docxEngine';
import { getPdfPageCount, htmlToSimplePdf } from '../src/engines/pdfEngine';

describe('Document pagination', (): void => {
  it('moves overflowing blocks and respects a later explicit page break', (): void => {
    expect(paginateBlocks([
      { position: 0, top: 0, bottom: 780, kind: 'content' },
      { position: 5, top: 790, bottom: 830, kind: 'content' },
      { position: 11, top: 840, bottom: 840, kind: 'break' },
      { position: 12, top: 850, bottom: 895, kind: 'content' },
    ], 1000, 800)).toEqual({
      pageCount: 3,
      spacers: [
        { position: 5, height: 210, kind: 'content' },
        { position: 11, height: 940, kind: 'break' },
      ],
    });
  });

  it('writes actual new pages into PDF and DOCX and keeps regular rules on the same page', async (): Promise<void> => {
    const html: string = '<p>First page</p><hr><hr data-page-break="true"><p>Second page</p>';
    const pdf: Awaited<ReturnType<typeof htmlToSimplePdf>> = await htmlToSimplePdf('Test', html);
    if (!pdf.ok) throw new Error(pdf.error.message);
    expect(await getPdfPageCount(pdf.value)).toEqual({ ok: true, value: 2 });
    const docx: Awaited<ReturnType<typeof buildDocxFromHtml>> = await buildDocxFromHtml('Test', html);
    if (!docx.ok) throw new Error(docx.error.message);
    const zip: JSZip = await JSZip.loadAsync(docx.value);
    const xml: string | undefined = await zip.file('word/document.xml')?.async('string');
    expect(xml?.match(/<w:br w:type="page"\s*\/>/g)).toHaveLength(1);
    expect(xml).toMatch(/First page.*w:type="page".*Second page/);
  });
});
