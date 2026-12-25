import { splitHtmlAtPageBreaks } from './documentPagination';
import {
  degrees,
  PDFCheckBox,
  PDFDocument,
  PDFImage,
  PDFPage,
  PDFTextField,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { type SlideDeck, type SlideElement, type SlideItem } from '../shared/models';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

export interface PdfImageInput {
  readonly name: string;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly bytes: Uint8Array;
}

export interface PdfTextAnnotation {
  readonly pageIndex: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize: number;
  readonly colorHex: string;
  readonly rotation?: number;
}

export interface PdfHighlightAnnotation {
  readonly pageIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function hexToRgbTuple(hex: string): { readonly r: number; readonly g: number; readonly b: number } {
  const clean: string = hex.replace('#', '');
  if (clean.length !== 6) {
    return { r: 0.1, g: 0.1, b: 0.1 };
  }
  const r: number = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g: number = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b: number = Number.parseInt(clean.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return { r: 0.1, g: 0.1, b: 0.1 };
  }
  return { r, g, b };
}

function stripHtmlToLines(html: string): ReadonlyArray<string> {
  const withBreaks: string = html
    .replace(/<\/(p|h1|h2|h3|h4|li|tr|div)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

  return withBreaks
    .split('\n')
    .map((line: string) => line.trimEnd())
    .filter((line: string, index: number, arr: string[]) => line.length > 0 || (index > 0 && arr[index - 1] !== ''));
}

export async function getPdfPageCount(bytes: Uint8Array): Promise<Result<number>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    return ok(doc.getPageCount());
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Unable to read PDF page count.'));
  }
}

export async function mergePdfs(
  pdfBuffers: ReadonlyArray<Uint8Array>,
): Promise<Result<Uint8Array>> {
  if (pdfBuffers.length < 2) {
    return err(createAppError('INVALID_INPUT', 'Select at least 2 PDF files to merge.'));
  }
  try {
    const merged: PDFDocument = await PDFDocument.create();
    for (const buffer of pdfBuffers) {
      const source: PDFDocument = await PDFDocument.load(buffer);
      const copiedPages: PDFPage[] = await merged.copyPages(source, source.getPageIndices());
      for (const page of copiedPages) {
        merged.addPage(page);
      }
    }
    const output: Uint8Array = await merged.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to merge PDF files.'));
  }
}

export async function slicePdf(
  bytes: Uint8Array,
  startPage1Based: number,
  endPage1Based: number,
): Promise<Result<Uint8Array>> {
  if (!Number.isInteger(startPage1Based) || !Number.isInteger(endPage1Based)) {
    return err(createAppError('INVALID_INPUT', 'Page numbers must be whole integers.'));
  }
  if (startPage1Based < 1 || endPage1Based < startPage1Based) {
    return err(createAppError('INVALID_INPUT', 'Invalid page range for slicing.'));
  }

  try {
    const source: PDFDocument = await PDFDocument.load(bytes);
    const totalPages: number = source.getPageCount();
    if (endPage1Based > totalPages) {
      return err(
        createAppError(
          'INVALID_INPUT',
          `End page ${endPage1Based} exceeds total page count (${totalPages}).`,
        ),
      );
    }

    const sliced: PDFDocument = await PDFDocument.create();
    const indices: number[] = [];
    for (let page: number = startPage1Based - 1; page < endPage1Based; page += 1) {
      indices.push(page);
    }
    const copied: PDFPage[] = await sliced.copyPages(source, indices);
    for (const page of copied) {
      sliced.addPage(page);
    }
    const output: Uint8Array = await sliced.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to slice PDF.'));
  }
}

export async function addTextAnnotationToPdf(
  bytes: Uint8Array,
  annotation: PdfTextAnnotation,
): Promise<Result<Uint8Array>> {
  return addTextAnnotationsToPdf(bytes, [annotation]);
}

export async function addTextAnnotationsToPdf(
  bytes: Uint8Array,
  annotations: readonly PdfTextAnnotation[],
): Promise<Result<Uint8Array>> {
  if (annotations.length === 0) return ok(bytes);
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const font: Awaited<ReturnType<PDFDocument['embedFont']>> = await doc.embedFont(StandardFonts.Helvetica);
    for (const annotation of annotations) {
      if (annotation.text.trim().length === 0) {
        return err(createAppError('INVALID_INPUT', 'Annotation text cannot be empty.'));
      }
      const page: PDFPage | undefined = pages[annotation.pageIndex];
      if (!page) {
        return err(createAppError('INVALID_INPUT', `Page ${annotation.pageIndex + 1} does not exist.`));
      }
      const color: ReturnType<typeof hexToRgbTuple> = hexToRgbTuple(annotation.colorHex);
      page.drawText(annotation.text, {
        x: annotation.x,
        y: annotation.y,
        size: annotation.fontSize,
        font,
        color: rgb(color.r, color.g, color.b),
        rotate: degrees(annotation.rotation ?? 0),
      });
    }
    return ok(await doc.save());
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to add text to PDF.'));
  }
}

export async function addHighlightAnnotationToPdf(
  bytes: Uint8Array,
  highlight: PdfHighlightAnnotation,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const page: PDFPage | undefined = pages[highlight.pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${highlight.pageIndex + 1} does not exist.`));
    }
    page.drawRectangle({
      x: highlight.x,
      y: highlight.y,
      width: highlight.width,
      height: highlight.height,
      color: rgb(1, 0.92, 0.23),
      opacity: 0.35,
    });
    const saved: Uint8Array = await doc.save();
    return ok(saved);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to add highlight to PDF.'));
  }
}

export async function imagesToPdf(
  images: ReadonlyArray<PdfImageInput>,
): Promise<Result<Uint8Array>> {
  if (images.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Select at least one image to convert to PDF.'));
  }

  try {
    const doc: PDFDocument = await PDFDocument.create();
    for (const img of images) {
      const embedded: PDFImage =
        img.mimeType === 'image/png'
          ? await doc.embedPng(img.bytes)
          : await doc.embedJpg(img.bytes);

      const page: PDFPage = doc.addPage([embedded.width, embedded.height]);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: embedded.width,
        height: embedded.height,
      });
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to convert images to PDF.'));
  }
}

export async function htmlToSimplePdf(
  title: string,
  html: string,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

    const pageWidth: number = 595.28;
    const pageHeight: number = 841.89;
    const margin: number = 54;
    const maxWidth: number = pageWidth - margin * 2;
    const lineHeight: number = 17;

    let page: PDFPage = doc.addPage([pageWidth, pageHeight]);
    let cursorY: number = pageHeight - margin;

    page.drawText(title || 'Untitled Document', {
      x: margin,
      y: cursorY,
      size: 20,
      font: boldFont,
      color: rgb(0.08, 0.1, 0.16),
    });
    cursorY -= 32;

    const sections: string[] = splitHtmlAtPageBreaks(html);
    for (const [index, section] of sections.entries()) {
      if (index > 0) {
        page = doc.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - margin;
      }
      for (const rawLine of stripHtmlToLines(section)) {
        const words: string[] = rawLine.split(/\s+/);
        let currentLine: string = '';

        for (const word of words) {
          const candidate: string = currentLine.length > 0 ? `${currentLine} ${word}` : word;
          const width: number = font.widthOfTextAtSize(candidate, 11.5);
          if (width > maxWidth && currentLine.length > 0) {
            if (cursorY < margin + lineHeight) {
              page = doc.addPage([pageWidth, pageHeight]);
              cursorY = pageHeight - margin;
            }
            page.drawText(currentLine, {
              x: margin,
              y: cursorY,
              size: 11.5,
              font,
              color: rgb(0.15, 0.18, 0.25),
            });
            cursorY -= lineHeight;
            currentLine = word;
          } else {
            currentLine = candidate;
          }
        }

        if (currentLine.length > 0) {
          if (cursorY < margin + lineHeight) {
            page = doc.addPage([pageWidth, pageHeight]);
            cursorY = pageHeight - margin;
          }
          page.drawText(currentLine, {
            x: margin,
            y: cursorY,
            size: 11.5,
            font,
            color: rgb(0.15, 0.18, 0.25),
          });
        }
        cursorY -= lineHeight;
      }
    }

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to export document to PDF.'));
  }
}

export async function slidesToPdf(deck: SlideDeck): Promise<Result<Uint8Array>> {
  if (deck.slides.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Deck has no slides to export.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);

    const slideWidth: number = 960;
    const slideHeight: number = 540;

    for (const slide of deck.slides as ReadonlyArray<SlideItem>) {
      const page: PDFPage = doc.addPage([slideWidth, slideHeight]);
      const bg = hexToRgbTuple(slide.backgroundColor);
      page.drawRectangle({
        x: 0,
        y: 0,
        width: slideWidth,
        height: slideHeight,
        color: rgb(bg.r, bg.g, bg.b),
      });

      for (const el of slide.elements as ReadonlyArray<SlideElement>) {
        const pdfY: number = slideHeight - el.y - el.height;
        if (el.kind === 'shape') {
          const fill = hexToRgbTuple(el.fillColor);
          page.drawRectangle({
            x: el.x,
            y: pdfY,
            width: el.width,
            height: el.height,
            color: rgb(fill.r, fill.g, fill.b),
          });
        } else if (el.kind === 'text') {
          const textColor = hexToRgbTuple(el.textColor);
          page.drawText(el.content, {
            x: el.x + 8,
            y: slideHeight - el.y - el.fontSize - 8,
            size: el.fontSize,
            font: el.fontSize >= 24 ? boldFont : font,
            color: rgb(textColor.r, textColor.g, textColor.b),
            maxWidth: Math.max(40, el.width - 16),
          });
        }
      }
    }

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to export slides to PDF.'));
  }
}

export function parsePageList(
  input: string,
  maxPages: number,
): Result<ReadonlyArray<number>> {
  const trimmed: string = input.trim();
  if (trimmed.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Enter at least one page number (e.g. "1, 3-5").'));
  }
  const pages: number[] = [];
  const parts: string[] = trimmed.split(',');
  for (const rawPart of parts) {
    const part: string = rawPart.trim();
    if (part.length === 0) continue;
    if (part.includes('-')) {
      const bounds: string[] = part.split('-');
      if (bounds.length !== 2) {
        return err(createAppError('INVALID_INPUT', `Invalid page range "${part}".`));
      }
      const start: number = Number(bounds[0]?.trim());
      const end: number = Number(bounds[1]?.trim());
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > maxPages) {
        return err(createAppError('INVALID_INPUT', `Page range "${part}" is out of bounds (1–${maxPages}).`));
      }
      for (let p: number = start; p <= end; p += 1) {
        pages.push(p);
      }
    } else {
      const pageNum: number = Number(part);
      if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > maxPages) {
        return err(createAppError('INVALID_INPUT', `Page "${part}" is out of bounds (1–${maxPages}).`));
      }
      pages.push(pageNum);
    }
  }
  if (pages.length === 0) {
    return err(createAppError('INVALID_INPUT', 'No valid pages specified.'));
  }
  return ok(pages);
}

export async function removePdfPages(
  bytes: Uint8Array,
  pagesToRemove1Based: ReadonlyArray<number>,
): Promise<Result<Uint8Array>> {
  try {
    const source: PDFDocument = await PDFDocument.load(bytes);
    const total: number = source.getPageCount();
    const removeSet: Set<number> = new Set<number>(pagesToRemove1Based);

    for (const page of removeSet) {
      if (!Number.isInteger(page) || page < 1 || page > total) {
        return err(createAppError('INVALID_INPUT', `Page ${page} does not exist (1–${total}).`));
      }
    }

    const keepIndices: number[] = [];
    for (let i: number = 0; i < total; i += 1) {
      if (!removeSet.has(i + 1)) {
        keepIndices.push(i);
      }
    }

    if (keepIndices.length === 0) {
      return err(createAppError('INVALID_INPUT', 'Cannot remove all pages from a PDF.'));
    }

    const outDoc: PDFDocument = await PDFDocument.create();
    const copied: PDFPage[] = await outDoc.copyPages(source, keepIndices);
    for (const page of copied) {
      outDoc.addPage(page);
    }
    const output: Uint8Array = await outDoc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to remove PDF pages.'));
  }
}

export async function reorderPdfPages(
  bytes: Uint8Array,
  pageOrder1Based: ReadonlyArray<number>,
): Promise<Result<Uint8Array>> {
  if (pageOrder1Based.length === 0) {
    return err(createAppError('INVALID_INPUT', 'Provide at least one page in the new order.'));
  }
  try {
    const source: PDFDocument = await PDFDocument.load(bytes);
    const total: number = source.getPageCount();
    const indices: number[] = [];
    for (const page of pageOrder1Based) {
      if (!Number.isInteger(page) || page < 1 || page > total) {
        return err(createAppError('INVALID_INPUT', `Page ${page} does not exist (1–${total}).`));
      }
      indices.push(page - 1);
    }

    const outDoc: PDFDocument = await PDFDocument.create();
    const copied: PDFPage[] = await outDoc.copyPages(source, indices);
    for (const page of copied) {
      outDoc.addPage(page);
    }
    const output: Uint8Array = await outDoc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to reorder PDF pages.'));
  }
}

export async function rotatePdfPages(
  bytes: Uint8Array,
  angleDegrees: 90 | 180 | 270,
  pages1Based?: ReadonlyArray<number>,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const targetSet: Set<number> | null = pages1Based ? new Set<number>(pages1Based) : null;

    pages.forEach((page: PDFPage, index: number) => {
      if (targetSet === null || targetSet.has(index + 1)) {
        const currentAngle: number = page.getRotation().angle;
        page.setRotation(degrees((currentAngle + angleDegrees) % 360));
      }
    });

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to rotate PDF pages.'));
  }
}

export async function addWatermarkToPdf(
  bytes: Uint8Array,
  watermarkText: string,
  opacity: number = 0.25,
): Promise<Result<Uint8Array>> {
  if (watermarkText.trim().length === 0) {
    return err(createAppError('INVALID_INPUT', 'Watermark text cannot be empty.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const clampedOpacity: number = Math.max(0.05, Math.min(1, opacity));

    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const fontSize: number = Math.max(24, Math.min(54, Math.floor(width / 10)));
      const textWidth: number = font.widthOfTextAtSize(watermarkText, fontSize);
      page.drawText(watermarkText, {
        x: Math.max(20, (width - textWidth * 0.7) / 2),
        y: height / 2 - fontSize / 2,
        size: fontSize,
        font,
        color: rgb(0.45, 0.48, 0.55),
        opacity: clampedOpacity,
        rotate: degrees(35),
      });
    }

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to add watermark to PDF.'));
  }
}

export async function addPageNumbersToPdf(
  bytes: Uint8Array,
  position: 'bottom-center' | 'bottom-right' = 'bottom-center',
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages: PDFPage[] = doc.getPages();
    const total: number = pages.length;

    pages.forEach((page: PDFPage, idx: number) => {
      const { width } = page.getSize();
      const label: string = `${idx + 1} / ${total}`;
      const labelWidth: number = font.widthOfTextAtSize(label, 10);
      const x: number =
        position === 'bottom-center' ? (width - labelWidth) / 2 : width - labelWidth - 28;
      page.drawText(label, {
        x: Math.max(16, x),
        y: 20,
        size: 10,
        font,
        color: rgb(0.25, 0.28, 0.35),
      });
    });

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to add page numbers to PDF.'));
  }
}

export async function optimizePdf(bytes: Uint8Array): Promise<Result<Uint8Array>> {
  try {
    const source: PDFDocument = await PDFDocument.load(bytes);
    const rebuilt: PDFDocument = await PDFDocument.create();
    const copied: PDFPage[] = await rebuilt.copyPages(source, source.getPageIndices());
    for (const page of copied) {
      rebuilt.addPage(page);
    }
    const output: Uint8Array = await rebuilt.save({ useObjectStreams: true });
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to optimize PDF.'));
  }
}

export interface PdfDrawPoint {
  readonly x: number;
  readonly y: number;
}

export interface PdfCropMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PdfMetadata {
  readonly title: string;
  readonly author: string;
  readonly subject: string;
  readonly keywords: string;
}

export async function stampImageOnPdf(
  bytes: Uint8Array,
  pageIndex: number,
  imageBytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg',
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const page: PDFPage | undefined = doc.getPages()[pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${pageIndex + 1} does not exist.`));
    }
    const embedded: PDFImage =
      mimeType === 'image/png' ? await doc.embedPng(imageBytes) : await doc.embedJpg(imageBytes);
    page.drawImage(embedded, {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to stamp image/signature onto PDF.'));
  }
}

export async function addDrawStrokeToPdf(
  bytes: Uint8Array,
  pageIndex: number,
  points: ReadonlyArray<PdfDrawPoint>,
  colorHex: string = '#2563EB',
  thickness: number = 2.5,
): Promise<Result<Uint8Array>> {
  if (points.length < 2) {
    return err(createAppError('INVALID_INPUT', 'Draw stroke requires at least 2 points.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const page: PDFPage | undefined = doc.getPages()[pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${pageIndex + 1} does not exist.`));
    }
    const color = hexToRgbTuple(colorHex);
    for (let i: number = 1; i < points.length; i += 1) {
      const start: PdfDrawPoint | undefined = points[i - 1];
      const end: PdfDrawPoint | undefined = points[i];
      if (!start || !end) continue;
      page.drawLine({
        start: { x: start.x, y: start.y },
        end: { x: end.x, y: end.y },
        thickness,
        color: rgb(color.r, color.g, color.b),
      });
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to draw stroke on PDF.'));
  }
}

export async function cropPdfPages(
  bytes: Uint8Array,
  margins: PdfCropMargins,
  pageIndex?: number,
): Promise<Result<Uint8Array>> {
  const offsets: readonly number[] = [margins.top, margins.right, margins.bottom, margins.left];
  if (offsets.some((offset: number): boolean => !Number.isFinite(offset) || offset < 0)) {
    return err(createAppError('INVALID_INPUT', 'Crop margins must be finite, non-negative numbers.'));
  }
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    if (pageIndex !== undefined && (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages.length)) {
      return err(createAppError('INVALID_INPUT', 'The page selected for cropping does not exist.'));
    }

    for (const [index, page] of pages.entries()) {
      if (pageIndex !== undefined && index !== pageIndex) continue;
      const box: ReturnType<PDFPage['getCropBox']> = page.getCropBox();
      const newWidth: number = box.width - margins.left - margins.right;
      const newHeight: number = box.height - margins.top - margins.bottom;
      if (newWidth <= 20 || newHeight <= 20) {
        return err(createAppError('INVALID_INPUT', `Crop margins are too large for page ${index + 1}.`));
      }
      page.setCropBox(box.x + margins.left, box.y + margins.bottom, newWidth, newHeight);
    }

    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to crop PDF pages.'));
  }
}

export interface PdfDocumentSummary {
  readonly pageCount: number;
  readonly metadata: PdfMetadata;
}

export async function getPdfDocumentSummary(bytes: Uint8Array): Promise<Result<PdfDocumentSummary>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    return ok({
      pageCount: doc.getPageCount(),
      metadata: {
        title: doc.getTitle() ?? '',
        author: doc.getAuthor() ?? '',
        subject: doc.getSubject() ?? '',
        keywords: doc.getKeywords() ?? '',
      },
    });
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Unable to read PDF document.'));
  }
}

export async function getPdfMetadata(bytes: Uint8Array): Promise<Result<PdfMetadata>> {
  const summary: Result<PdfDocumentSummary> = await getPdfDocumentSummary(bytes);
  if (!summary.ok) return summary;
  return ok(summary.value.metadata);
}

export async function setPdfMetadata(
  bytes: Uint8Array,
  meta: PdfMetadata,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    doc.setTitle(meta.title);
    doc.setAuthor(meta.author);
    doc.setSubject(meta.subject);
    if (meta.keywords.trim().length > 0) {
      doc.setKeywords(
        meta.keywords
          .split(',')
          .map((k: string) => k.trim())
          .filter((k: string) => k.length > 0),
      );
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to update PDF metadata.'));
  }
}

export interface PdfRectInput {
  readonly pageIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export async function addRedactRectToPdf(
  bytes: Uint8Array,
  rect: PdfRectInput,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const page: PDFPage | undefined = pages[rect.pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${rect.pageIndex + 1} does not exist.`));
    }
    const { height } = page.getSize();
    const pdfY: number = height - rect.y - rect.height;
    page.drawRectangle({
      x: rect.x,
      y: pdfY,
      width: Math.max(4, rect.width),
      height: Math.max(4, rect.height),
      color: rgb(0, 0, 0),
    });
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to add redaction to PDF.'));
  }
}

export interface PdfShapeAnnotationInput {
  readonly pageIndex: number;
  readonly kind: 'rect' | 'arrow';
  readonly x: number;
  readonly y: number;
  readonly endX: number;
  readonly endY: number;
  readonly colorHex?: string;
}

export async function addShapeAnnotationToPdf(
  bytes: Uint8Array,
  shape: PdfShapeAnnotationInput,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const page: PDFPage | undefined = pages[shape.pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${shape.pageIndex + 1} does not exist.`));
    }
    const { height } = page.getSize();
    const strokeColor = rgb(0.86, 0.15, 0.15);
    if (shape.kind === 'rect') {
      const rx: number = Math.min(shape.x, shape.endX);
      const ryTop: number = Math.min(shape.y, shape.endY);
      const rw: number = Math.max(4, Math.abs(shape.endX - shape.x));
      const rh: number = Math.max(4, Math.abs(shape.endY - shape.y));
      page.drawRectangle({
        x: rx,
        y: height - ryTop - rh,
        width: rw,
        height: rh,
        borderColor: strokeColor,
        borderWidth: 2,
      });
    } else {
      const startY: number = height - shape.y;
      const endY: number = height - shape.endY;
      page.drawLine({
        start: { x: shape.x, y: startY },
        end: { x: shape.endX, y: endY },
        thickness: 2.5,
        color: strokeColor,
      });
      const angle: number = Math.atan2(endY - startY, shape.endX - shape.x);
      const headLen: number = 12;
      page.drawLine({
        start: { x: shape.endX, y: endY },
        end: {
          x: shape.endX - headLen * Math.cos(angle - Math.PI / 6),
          y: endY - headLen * Math.sin(angle - Math.PI / 6),
        },
        thickness: 2.5,
        color: strokeColor,
      });
      page.drawLine({
        start: { x: shape.endX, y: endY },
        end: {
          x: shape.endX - headLen * Math.cos(angle + Math.PI / 6),
          y: endY - headLen * Math.sin(angle + Math.PI / 6),
        },
        thickness: 2.5,
        color: strokeColor,
      });
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to add shape annotation to PDF.'));
  }
}

export async function addWhiteoutRectToPdf(
  bytes: Uint8Array,
  rect: PdfRectInput,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const page: PDFPage | undefined = pages[rect.pageIndex];
    if (!page) {
      return err(createAppError('INVALID_INPUT', `Page ${rect.pageIndex + 1} does not exist.`));
    }
    const { height } = page.getSize();
    const pdfY: number = height - rect.y - rect.height;
    page.drawRectangle({
      x: rect.x,
      y: pdfY,
      width: Math.max(4, rect.width),
      height: Math.max(4, rect.height),
      color: rgb(1, 1, 1),
    });
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to apply whiteout to PDF.'));
  }
}

export async function splitPdfToSinglePages(
  bytes: Uint8Array,
): Promise<Result<ReadonlyArray<Uint8Array>>> {
  try {
    const src: PDFDocument = await PDFDocument.load(bytes);
    const count: number = src.getPageCount();
    const pagesOut: Uint8Array[] = [];
    for (let i: number = 0; i < count; i += 1) {
      const single: PDFDocument = await PDFDocument.create();
      const [copied] = await single.copyPages(src, [i]);
      if (copied) single.addPage(copied);
      pagesOut.push(await single.save());
    }
    return ok(pagesOut);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to split PDF into single pages.'));
  }
}

export async function insertBlankPageToPdf(
  bytes: Uint8Array,
  afterPage1Based: number,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const pages: PDFPage[] = doc.getPages();
    const refPage: PDFPage | undefined = pages[Math.max(0, afterPage1Based - 1)] ?? pages[0];
    const size = refPage ? refPage.getSize() : { width: 612, height: 792 };
    const insertIdx: number = Math.min(pages.length, Math.max(0, afterPage1Based));
    doc.insertPage(insertIdx, [size.width, size.height]);
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to insert blank page into PDF.'));
  }
}

export async function flattenPdfAnnotations(bytes: Uint8Array): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const form = doc.getForm();
    if (form.getFields().length > 0) {
      form.flatten();
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to flatten PDF form/annotations.'));
  }
}

export interface PdfFormFieldEntry {
  readonly name: string;
  readonly kind: 'text' | 'checkbox';
  readonly value: string | boolean;
}

export async function getPdfFormFields(
  bytes: Uint8Array,
): Promise<Result<ReadonlyArray<PdfFormFieldEntry>>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const form = doc.getForm();
    const entries: PdfFormFieldEntry[] = [];
    for (const field of form.getFields()) {
      if (field instanceof PDFTextField) {
        entries.push({
          name: field.getName(),
          kind: 'text',
          value: field.getText() ?? '',
        });
      } else if (field instanceof PDFCheckBox) {
        entries.push({
          name: field.getName(),
          kind: 'checkbox',
          value: field.isChecked(),
        });
      }
    }
    return ok(entries);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to read PDF form fields.'));
  }
}

export async function fillPdfFormFields(
  bytes: Uint8Array,
  values: Readonly<Record<string, string | boolean>>,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const form = doc.getForm();
    for (const [name, val] of Object.entries(values)) {
      const field = form.getFieldMaybe(name);
      if (!field) continue;
      if (field instanceof PDFTextField && typeof val === 'string') {
        field.setText(val);
      } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
        if (val) field.check();
        else field.uncheck();
      }
    }
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to fill PDF form fields.'));
  }
}

export async function addBatesNumberingToPdf(
  bytes: Uint8Array,
  prefix: string = 'DOC-',
  startNumber: number = 1,
): Promise<Result<Uint8Array>> {
  try {
    const doc: PDFDocument = await PDFDocument.load(bytes);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages: PDFPage[] = doc.getPages();
    pages.forEach((page: PDFPage, idx: number) => {
      const { width } = page.getSize();
      const seq: string = String(startNumber + idx).padStart(4, '0');
      const label: string = `${prefix}${seq}`;
      page.drawText(label, {
        x: Math.max(24, width - label.length * 6.5 - 24),
        y: 18,
        size: 10,
        font,
        color: rgb(0.25, 0.25, 0.3),
      });
    });
    const output: Uint8Array = await doc.save();
    return ok(output);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to add Bates numbering to PDF.'));
  }
}
