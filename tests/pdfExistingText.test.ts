import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { replaceExistingPdfText } from '../src/engines/pdfExistingText';

describe('Existing PDF text', (): void => {
  it('replaces the original text operand using the existing PDF font', async (): Promise<void> => {
    const doc: PDFDocument = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const sourcePage = doc.addPage();
    sourcePage.drawText('Original label', { font, size: 31 });
    const originalBytes: Uint8Array = await doc.save();
    const original = await PDFDocument.load(originalBytes);
    const originalContents = original.getPage(0).node.Contents();
    if (!(originalContents instanceof PDFArray)) throw new Error('No original content array');
    const originalStream = originalContents.lookup(0);
    if (!(originalStream instanceof PDFRawStream)) throw new Error('No original stream');
    const originalOperators: string = new TextDecoder().decode(decodePDFRawStream(originalStream).decode());
    const edited: Awaited<ReturnType<typeof replaceExistingPdfText>> =
      await replaceExistingPdfText(originalBytes, 0, 'Original label', 'Revised label');
    if (!edited.ok) throw new Error(edited.error.message);
    const output: PDFDocument = await PDFDocument.load(edited.value);
    const contents = output.getPage(0).node.Contents();
    if (!(contents instanceof PDFArray)) throw new Error('No replaced content array');
    const stream = contents.lookup(0);
    if (!(stream instanceof PDFRawStream)) throw new Error('No replaced stream');
    const operators: string = new TextDecoder().decode(decodePDFRawStream(stream).decode());
    expect(operators).toContain(font.encodeText('Revised label').toString() + ' Tj');
    expect(operators).toBe(originalOperators.replace(font.encodeText('Original label').toString(), font.encodeText('Revised label').toString()));
  });

  it('rejects ambiguous text runs instead of changing the wrong position', async (): Promise<void> => {
    const doc: PDFDocument = await PDFDocument.create();
    const page = doc.addPage();
    page.drawText('Same text', { y: 100 });
    page.drawText('Same text', { y: 200 });
    expect(await replaceExistingPdfText(await doc.save(), 0, 'Same text', 'New value')).toMatchObject({
      ok: false, error: { code: 'UNSUPPORTED_FORMAT' },
    });
  });
});
