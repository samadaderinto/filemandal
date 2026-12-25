import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFObject } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  addBatesNumberingToPdf,
  addDrawStrokeToPdf,
  addHighlightAnnotationToPdf,
  addPageNumbersToPdf,
  addRedactRectToPdf,
  addShapeAnnotationToPdf,
  addTextAnnotationToPdf,
  addTextAnnotationsToPdf,
  type PdfTextAnnotation,
  addWatermarkToPdf,
  addWhiteoutRectToPdf,
  cropPdfPages,
  fillPdfFormFields,
  flattenPdfAnnotations,
  getPdfDocumentSummary,
  getPdfFormFields,
  getPdfMetadata,
  getPdfPageCount,
  htmlToSimplePdf,
  imagesToPdf,
  insertBlankPageToPdf,
  mergePdfs,
  optimizePdf,
  parsePageList,
  removePdfPages,
  reorderPdfPages,
  rotatePdfPages,
  setPdfMetadata,
  slicePdf,
  slidesToPdf,
  splitPdfToSinglePages,
  stampImageOnPdf,
} from '../src/engines/pdfEngine';
import { type SlideDeck } from '../src/shared/models';

// Valid 1x1 transparent PNG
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

async function createSamplePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i: number = 0; i < pages; i += 1) {
    doc.addPage([400, 400]);
  }
  return doc.save();
}

describe('pdfEngine', () => {
  it('merges multiple PDFs and preserves total page count', async () => {
    const pdfA = await createSamplePdf(2);
    const pdfB = await createSamplePdf(3);
    const merged = await mergePdfs([pdfA, pdfB]);
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;

    const count = await getPdfPageCount(merged.value);
    expect(count.ok).toBe(true);
    if (!count.ok) return;
    expect(count.value).toBe(5);
  });

  it('slices a PDF to the requested 1-based page range', async () => {
    const pdf = await createSamplePdf(5);
    const sliced = await slicePdf(pdf, 2, 4);
    expect(sliced.ok).toBe(true);
    if (!sliced.ok) return;

    const count = await getPdfPageCount(sliced.value);
    expect(count.ok).toBe(true);
    if (!count.ok) return;
    expect(count.value).toBe(3);
  });

  it('returns INVALID_INPUT when slicing beyond total pages', async () => {
    const pdf = await createSamplePdf(2);
    const sliced = await slicePdf(pdf, 1, 5);
    expect(sliced.ok).toBe(false);
    if (sliced.ok) return;
    expect(sliced.error.code).toBe('INVALID_INPUT');
  });

  it('adds text and highlight annotations to a PDF page', async () => {
    const pdf = await createSamplePdf(1);
    const withText = await addTextAnnotationToPdf(pdf, {
      pageIndex: 0,
      text: 'Approved',
      x: 50,
      y: 200,
      fontSize: 16,
      colorHex: '#FF0000',
    });
    expect(withText.ok).toBe(true);
    if (!withText.ok) return;

    const withHighlight = await addHighlightAnnotationToPdf(withText.value, {
      pageIndex: 0,
      x: 40,
      y: 190,
      width: 120,
      height: 24,
    });
    expect(withHighlight.ok).toBe(true);
    if (!withHighlight.ok) return;

    const count = await getPdfPageCount(withHighlight.value);
    expect(count.ok).toBe(true);
    if (count.ok) expect(count.value).toBe(1);
  });

  it('converts a batch of PNG images into a multi-page PDF', async () => {
    const res = await imagesToPdf([
      { name: 'img1.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
      { name: 'img2.png', mimeType: 'image/png', bytes: TINY_PNG_BYTES },
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const count = await getPdfPageCount(res.value);
    expect(count.ok).toBe(true);
    if (count.ok) expect(count.value).toBe(2);
  });

  it('exports HTML document and SlideDeck to valid PDFs', async () => {
    const docPdf = await htmlToSimplePdf('My Doc', '<p>Hello FilemanDAL</p>');
    expect(docPdf.ok).toBe(true);

    const deck: SlideDeck = {
      id: 'deck-1',
      title: 'Test Deck',
      updatedAt: 1,
      slides: [
        {
          id: 's1',
          title: 'Slide 1',
          backgroundColor: '#FFFFFF',
          notes: '',
          elements: [
            {
              id: 'e1',
              kind: 'text',
              x: 40,
              y: 40,
              width: 300,
              height: 50,
              content: 'Hello Slides',
              fillColor: 'transparent',
              textColor: '#000000',
              fontSize: 24,
            },
          ],
        },
      ],
    };
    const slidePdf = await slidesToPdf(deck);
    expect(slidePdf.ok).toBe(true);
    if (slidePdf.ok) {
      const count = await getPdfPageCount(slidePdf.value);
      expect(count.ok).toBe(true);
      if (count.ok) expect(count.value).toBe(1);
    }
  });

  it('parses page lists and ranges accurately', () => {
    const valid = parsePageList('1, 3-5', 6);
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.value).toEqual([1, 3, 4, 5]);

    const invalid = parsePageList('2-9', 5);
    expect(invalid.ok).toBe(false);
  });

  it('removes and reorders PDF pages', async () => {
    const pdf = await createSamplePdf(4);
    const removed = await removePdfPages(pdf, [2, 4]);
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      const cnt = await getPdfPageCount(removed.value);
      expect(cnt.ok).toBe(true);
      if (cnt.ok) expect(cnt.value).toBe(2);
    }

    const reordered = await reorderPdfPages(pdf, [4, 2, 1]);
    expect(reordered.ok).toBe(true);
    if (reordered.ok) {
      const cnt = await getPdfPageCount(reordered.value);
      expect(cnt.ok).toBe(true);
      if (cnt.ok) expect(cnt.value).toBe(3);
    }
  });

  it('rotates PDF pages and verifies rotation angle in saved bytes', async () => {
    const pdf = await createSamplePdf(2);
    const rotated = await rotatePdfPages(pdf, 90);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;

    const loaded = await PDFDocument.load(rotated.value);
    expect(loaded.getPage(0).getRotation().angle).toBe(90);
    expect(loaded.getPage(1).getRotation().angle).toBe(90);
  });

  it('adds watermark, page numbers, and optimizes PDF', async () => {
    const pdf = await createSamplePdf(2);
    const watermarked = await addWatermarkToPdf(pdf, 'CONFIDENTIAL', 0.3);
    expect(watermarked.ok).toBe(true);
    if (!watermarked.ok) return;

    const numbered = await addPageNumbersToPdf(watermarked.value, 'bottom-center');
    expect(numbered.ok).toBe(true);
    if (!numbered.ok) return;

    const optimized = await optimizePdf(numbered.value);
    expect(optimized.ok).toBe(true);
    if (!optimized.ok) return;

    const cnt = await getPdfPageCount(optimized.value);
    expect(cnt.ok).toBe(true);
    if (cnt.ok) expect(cnt.value).toBe(2);
  });

  it('stamps signature image, draws stroke, crops margins, and updates metadata', async () => {
    const pdf = await createSamplePdf(1);

    const stamped = await stampImageOnPdf(pdf, 0, TINY_PNG_BYTES, 'image/png', {
      x: 50,
      y: 50,
      width: 100,
      height: 40,
    });
    expect(stamped.ok).toBe(true);
    if (!stamped.ok) return;

    const drawn = await addDrawStrokeToPdf(
      stamped.value,
      0,
      [
        { x: 10, y: 10 },
        { x: 100, y: 100 },
      ],
      '#2563EB',
      2,
    );
    expect(drawn.ok).toBe(true);
    if (!drawn.ok) return;

    const cropped = await cropPdfPages(drawn.value, { top: 20, right: 20, bottom: 20, left: 20 });
    expect(cropped.ok).toBe(true);
    if (!cropped.ok) return;

    const loadedCropped = await PDFDocument.load(cropped.value);
    expect(loadedCropped.getPage(0).getCropBox()).toEqual({
      x: 20,
      y: 20,
      width: 360,
      height: 360,
    });

    const withMeta = await setPdfMetadata(cropped.value, {
      title: 'Signed Contract',
      author: 'Samad',
      subject: 'Legal',
      keywords: 'local, pdf',
    });
    expect(withMeta.ok).toBe(true);
    if (!withMeta.ok) return;

    const readMeta = await getPdfMetadata(withMeta.value);
    expect(readMeta.ok).toBe(true);
    if (readMeta.ok) {
      expect(readMeta.value.title).toBe('Signed Contract');
      expect(readMeta.value.author).toBe('Samad');
    }
  });

  it('applies blackout redactions and rect/arrow shape annotations to PDF pages', async () => {
    const pdf = await createSamplePdf(1);
    const redacted = await addRedactRectToPdf(pdf, {
      pageIndex: 0,
      x: 40,
      y: 40,
      width: 120,
      height: 30,
    });
    expect(redacted.ok).toBe(true);
    if (!redacted.ok) return;

    const withRect = await addShapeAnnotationToPdf(redacted.value, {
      pageIndex: 0,
      kind: 'rect',
      x: 50,
      y: 100,
      endX: 180,
      endY: 160,
    });
    expect(withRect.ok).toBe(true);
    if (!withRect.ok) return;

    const withArrow = await addShapeAnnotationToPdf(withRect.value, {
      pageIndex: 0,
      kind: 'arrow',
      x: 60,
      y: 220,
      endX: 190,
      endY: 260,
    });
    expect(withArrow.ok).toBe(true);
    if (!withArrow.ok) return;

    expect(withArrow.value.byteLength).toBeGreaterThan(pdf.byteLength);
    const count = await getPdfPageCount(withArrow.value);
    expect(count.ok).toBe(true);
    if (count.ok) expect(count.value).toBe(1);
  });

  it('applies whiteout rectangles and splits multi-page PDFs into single-page PDFs', async () => {
    const pdf = await createSamplePdf(3);
    const whiteout = await addWhiteoutRectToPdf(pdf, {
      pageIndex: 0,
      x: 20,
      y: 20,
      width: 100,
      height: 40,
    });
    expect(whiteout.ok).toBe(true);
    if (!whiteout.ok) return;

    const split = await splitPdfToSinglePages(whiteout.value);
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    expect(split.value.length).toBe(3);
    const p1Count = await getPdfPageCount(split.value[0]!);
    expect(p1Count.ok).toBe(true);
    if (p1Count.ok) expect(p1Count.value).toBe(1);
  });

  it('inserts blank pages, reads/fills AcroForm fields, and flattens PDF forms', async () => {
    const pdf = await createSamplePdf(1);
    const withBlank = await insertBlankPageToPdf(pdf, 1);
    expect(withBlank.ok).toBe(true);
    if (!withBlank.ok) return;
    const cnt = await getPdfPageCount(withBlank.value);
    expect(cnt.ok).toBe(true);
    if (cnt.ok) expect(cnt.value).toBe(2);

    const formDoc = await PDFDocument.create();
    const page = formDoc.addPage([400, 400]);
    const form = formDoc.getForm();
    const nameField = form.createTextField('fullName');
    nameField.addToPage(page, { x: 40, y: 300, width: 200, height: 30 });
    const agreeBox = form.createCheckBox('agree');
    agreeBox.addToPage(page, { x: 40, y: 250, width: 20, height: 20 });
    const formBytes = await formDoc.save();

    const readFields = await getPdfFormFields(formBytes);
    expect(readFields.ok).toBe(true);
    if (readFields.ok) {
      expect(readFields.value.map((f) => f.name)).toEqual(['fullName', 'agree']);
    }

    const filled = await fillPdfFormFields(formBytes, { fullName: 'Samad', agree: true });
    expect(filled.ok).toBe(true);
    if (!filled.ok) return;

    const readAfter = await getPdfFormFields(filled.value);
    expect(readAfter.ok).toBe(true);
    if (readAfter.ok) {
      expect(readAfter.value[0]?.value).toBe('Samad');
      expect(readAfter.value[1]?.value).toBe(true);
    }

    const flattened = await flattenPdfAnnotations(filled.value);
    expect(flattened.ok).toBe(true);
    if (flattened.ok) {
      const fieldsAfterFlatten = await getPdfFormFields(flattened.value);
      expect(fieldsAfterFlatten.ok).toBe(true);
      if (fieldsAfterFlatten.ok) expect(fieldsAfterFlatten.value.length).toBe(0);
    }

    const bates = await addBatesNumberingToPdf(withBlank.value, 'LEGAL-', 10);
    expect(bates.ok).toBe(true);
    if (bates.ok) {
      expect(bates.value.byteLength).toBeGreaterThan(withBlank.value.byteLength);
    }
  });
});

it('writes multiple inline text placements to real PDF streams without mutating the input', async (): Promise<void> => {
  const source: Uint8Array = await createSamplePdf(2);
  const placement: PdfTextAnnotation = { pageIndex: 0, x: 40, y: 600, fontSize: 16, colorHex: '#0F172A', text: 'First edit' };
  const edited: Awaited<ReturnType<typeof addTextAnnotationsToPdf>> = await addTextAnnotationsToPdf(source, [
    placement, { ...placement, pageIndex: 1, text: 'Second edit', rotation: 90 },
  ]);
  if (!edited.ok) throw new Error(edited.error.message);
  const originalDoc: PDFDocument = await PDFDocument.load(source);
  const editedDoc: PDFDocument = await PDFDocument.load(edited.value);
  const streams = (document: PDFDocument, index: number): string => {
    const content: ReturnType<PDFDocument['getPage']>['node'] = document.getPage(index).node;
    const array: ReturnType<typeof content.Contents> = content.Contents();
    if (!(array instanceof PDFArray)) return '';
    return array.asArray()
      .map((item: PDFObject): PDFObject | undefined => document.context.lookup(item))
      .filter((item: PDFObject | undefined): item is PDFRawStream => item instanceof PDFRawStream)
      .map((item: PDFRawStream): string => new TextDecoder().decode(decodePDFRawStream(item).decode()))
      .join('\n');
  };
  const first: string = Buffer.from('First edit').toString('hex').toUpperCase();
  const second: string = Buffer.from('Second edit').toString('hex').toUpperCase();
  expect(streams(editedDoc, 0)).toContain(`<${first}> Tj`);
  expect(streams(editedDoc, 1)).toContain(`<${second}> Tj`);
  expect(streams(originalDoc, 0)).not.toContain(first);
});

it('rejects crops that would skip a page and applies valid margins to the visible crop box', async (): Promise<void> => {
  const source: PDFDocument = await PDFDocument.create();
  source.addPage([400, 400]).setCropBox(25, 40, 220, 230);
  source.addPage([80, 80]);
  const bytes: Uint8Array = await source.save();
  const margins = { top: 35, right: 35, bottom: 35, left: 35 };
  const allPages: Awaited<ReturnType<typeof cropPdfPages>> = await cropPdfPages(bytes, margins);
  expect(allPages).toMatchObject({ ok: false, error: { message: 'Crop margins are too large for page 2.' } });
  const firstPage: Awaited<ReturnType<typeof cropPdfPages>> = await cropPdfPages(bytes, margins, 0);
  if (!firstPage.ok) throw new Error(firstPage.error.message);
  const edited: PDFDocument = await PDFDocument.load(firstPage.value);
  expect(edited.getPage(0).getCropBox()).toEqual({ x: 60, y: 75, width: 150, height: 160 });
  expect(edited.getPage(1).getCropBox()).toEqual({ x: 0, y: 0, width: 80, height: 80 });
});

it('reads page count and metadata in a single getPdfDocumentSummary pass', async (): Promise<void> => {
  const source: PDFDocument = await PDFDocument.create();
  source.addPage([400, 500]);
  source.addPage([400, 500]);
  source.addPage([400, 500]);
  source.setTitle('Quarterly Report');
  source.setAuthor('FilemanDAL');
  const bytes: Uint8Array = await source.save();

  const summary = await getPdfDocumentSummary(bytes);
  expect(summary.ok).toBe(true);
  if (!summary.ok) return;
  expect(summary.value.pageCount).toBe(3);
  expect(summary.value.metadata.title).toBe('Quarterly Report');
  expect(summary.value.metadata.author).toBe('FilemanDAL');
});
