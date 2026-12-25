import { PDFDocument } from 'pdf-lib';
import { ok, type Result } from '../shared/result';
import { optimizePdf } from './pdfEngine';
import { pdfToJpegPages, type PdfRenderedJpegPage } from './pdfRenderEngine';

export type PdfCompressionPreset = 'light' | 'medium' | 'strong';

export interface PdfCompressionResult {
  readonly bytes: Uint8Array;
  readonly beforeBytes: number;
  readonly afterBytes: number;
  readonly strategy: 'raster' | 'structural' | 'original';
}

interface PresetConfig {
  readonly scale: number;
  readonly jpegQuality: number;
}

const PRESET_CONFIGS: Readonly<Record<PdfCompressionPreset, PresetConfig>> = {
  light: { scale: 1.5, jpegQuality: 0.85 },
  medium: { scale: 1.15, jpegQuality: 0.68 },
  strong: { scale: 0.85, jpegQuality: 0.46 },
};

export function formatPdfCompressionSummary(beforeBytes: number, afterBytes: number): string {
  const beforeKb: string = (beforeBytes / 1024).toFixed(1);
  const afterKb: string = (afterBytes / 1024).toFixed(1);
  if (beforeBytes <= 0 || afterBytes >= beforeBytes) {
    return `${beforeKb} KB → ${afterKb} KB (already optimal)`;
  }
  const pct: number = Math.round(((beforeBytes - afterBytes) / beforeBytes) * 100);
  return `${beforeKb} KB → ${afterKb} KB (-${pct}%)`;
}

/**
 * Compresses a PDF locally using structural object-stream optimization and
 * optional page image recompression, returning whichever representation is smallest.
 */
export async function compressPdf(
  bytes: Uint8Array,
  preset: PdfCompressionPreset = 'medium',
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<PdfCompressionResult>> {
  const structuralRes: Result<Uint8Array> = await optimizePdf(bytes);
  let bestBytes: Uint8Array = bytes;
  let strategy: PdfCompressionResult['strategy'] = 'original';

  if (structuralRes.ok && structuralRes.value.byteLength < bestBytes.byteLength) {
    bestBytes = structuralRes.value;
    strategy = 'structural';
  }

  const cfg: PresetConfig = PRESET_CONFIGS[preset];
  const pagesRes: Result<ReadonlyArray<PdfRenderedJpegPage>> = await pdfToJpegPages(
    bytes,
    cfg.scale,
    cfg.jpegQuality,
    onProgress,
  );

  if (pagesRes.ok && pagesRes.value.length > 0) {
    try {
      const rebuilt: PDFDocument = await PDFDocument.create();
      for (const pageItem of pagesRes.value) {
        const embedded = await rebuilt.embedJpg(pageItem.jpegBytes);
        const page = rebuilt.addPage([pageItem.widthPt, pageItem.heightPt]);
        page.drawImage(embedded, {
          x: 0,
          y: 0,
          width: pageItem.widthPt,
          height: pageItem.heightPt,
        });
      }
      const rasterBytes: Uint8Array = await rebuilt.save({ useObjectStreams: true });
      if (rasterBytes.byteLength < bestBytes.byteLength) {
        bestBytes = rasterBytes;
        strategy = 'raster';
      }
    } catch {
      // Keep structural/original bestBytes if raster rebuild fails
    }
  } else if (!structuralRes.ok) {
    return structuralRes;
  }

  return ok({
    bytes: bestBytes,
    beforeBytes: bytes.byteLength,
    afterBytes: bestBytes.byteLength,
    strategy,
  });
}
