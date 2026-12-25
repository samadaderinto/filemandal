import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  compressPdf,
  formatPdfCompressionSummary,
} from '../src/engines/pdfCompressionEngine';

describe('pdfCompressionEngine', () => {
  it('formats before/after compression summaries accurately', () => {
    expect(formatPdfCompressionSummary(1024 * 100, 1024 * 25)).toBe(
      '100.0 KB → 25.0 KB (-75%)',
    );
    expect(formatPdfCompressionSummary(1024 * 10, 1024 * 10)).toBe(
      '10.0 KB → 10.0 KB (already optimal)',
    );
  });

  it('compresses a real multi-page PDF without inflating size or losing pages', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.setTitle('Sample Lecture Notes');
    for (let i = 1; i <= 3; i += 1) {
      const page = doc.addPage([600, 800]);
      page.drawText(`Page ${i}: Thermodynamics & Entropy`, { x: 40, y: 740, size: 16, font });
    }
    const rawBytes: Uint8Array = await doc.save({ useObjectStreams: false });

    const res = await compressPdf(rawBytes, 'strong');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.beforeBytes).toBe(rawBytes.byteLength);
    expect(res.value.afterBytes).toBe(res.value.bytes.byteLength);
    expect(res.value.afterBytes).toBeLessThanOrEqual(res.value.beforeBytes);

    const reloaded = await PDFDocument.load(res.value.bytes);
    expect(reloaded.getPageCount()).toBe(3);
  });
});
