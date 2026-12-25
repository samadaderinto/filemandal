import { pdfTextAppearance, type PdfTextAppearance } from './pdfTextAppearance';
import * as pdfjsLib from 'pdfjs-dist';
import PdfJsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&inline';
import { createAppError, err, ok, type Result, toAppError } from '../shared/result';

let sharedWorker: pdfjsLib.PDFWorker | null = null;

function loadPdf(bytes: Uint8Array, password?: string): ReturnType<typeof pdfjsLib.getDocument> {
  if (!sharedWorker && typeof Worker !== 'undefined') {
    const worker: unknown = pdfjsLib.PDFWorker.fromPort({ port: new PdfJsWorker() });
    if (worker instanceof pdfjsLib.PDFWorker) sharedWorker = worker;
  }
  return pdfjsLib.getDocument({
    data: bytes.slice(),
    ...(password ? { password } : {}),
    ...(sharedWorker ? { worker: sharedWorker } : {}),
  });
}

export async function getPdfPageCountWithPassword(
  bytes: Uint8Array,
  password?: string,
): Promise<Result<number>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes, password);
    const pdfDoc = await task.promise;
    return ok(pdfDoc.numPages);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Invalid PDF password or unreadable PDF.'));
  } finally {
    await closePdf(task);
  }
}

async function closePdf(task: ReturnType<typeof loadPdf> | undefined): Promise<void> {
  if (!task) return;
  try {
    await task.destroy();
  } catch (error: unknown) {
    console.warn('Could not release PDF rendering resources.', error);
  }
}

export interface PdfRenderedPage {
  readonly pageNumber: number;
  readonly originalWidth: number;
  readonly originalHeight: number;
  readonly width: number;
  readonly height: number;
}

interface PageCoordinates {
  readonly x: number;
  readonly y: number;
  readonly left: number;
  readonly top: number;
  readonly rotation: number;
}

type PdfPage = Awaited<ReturnType<pdfjsLib.PDFDocumentProxy['getPage']>>;
type PdfPageText = Awaited<ReturnType<PdfPage['getTextContent']>>;

interface PdfTextRun {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly width: number;
  readonly appearance: PdfTextAppearance;
  readonly unique: boolean;
}

interface PdfTextIndex {
  readonly bytes: Uint8Array;
  readonly pageNumber: number;
  readonly runs: Result<readonly PdfTextRun[]>;
  readonly userUnit: number;
}

const textIndexes: WeakMap<HTMLCanvasElement, PdfTextIndex> = new WeakMap();

async function indexRenderedText(page: PdfPage): Promise<Result<readonly PdfTextRun[]>> {
  try {
    const content: PdfPageText = await page.getTextContent({ disableNormalization: true });
    const counts: Map<string, number> = new Map();
    for (const item of content.items) {
      if ('str' in item) counts.set(item.str, (counts.get(item.str) ?? 0) + 1);
    }
    const runs: PdfTextRun[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const style: PdfPageText['styles'][string] | undefined = content.styles[item.fontName];
      const height: number = Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0);
      if (height <= 0 || style?.vertical ||
        Math.abs(item.transform[1] ?? 0) > 0.01 || Math.abs(item.transform[2] ?? 0) > 0.01) continue;
      const font: unknown = page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : undefined;
      runs.push({
        text: item.str, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0,
        height, width: item.width, unique: counts.get(item.str) === 1,
        appearance: pdfTextAppearance(font, style?.fontFamily ?? 'sans-serif', style?.ascent),
      });
    }
    return ok(runs);
  } catch (error: unknown) {
    console.warn('Could not index editable PDF text.', error);
    return err(createAppError('PARSE_FAILED', 'Could not read selectable text on this PDF page.', error));
  }
}

const viewports: WeakMap<HTMLCanvasElement, pdfjsLib.PageViewport> = new WeakMap();
const renders: WeakMap<HTMLCanvasElement, symbol> = new WeakMap();

export function pointOnPdfCanvas(canvas: HTMLCanvasElement, clientX: number, clientY: number): PageCoordinates | null {
  const viewport: pdfjsLib.PageViewport | undefined = viewports.get(canvas);
  const bounds: DOMRect = canvas.getBoundingClientRect();
  if (!viewport || bounds.width <= 0 || bounds.height <= 0) return null;
  const left: number = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width));
  const top: number = Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height));
  const [x, y] = viewport.convertToPdfPoint(left * viewport.width, top * viewport.height);
  if (x === undefined || y === undefined) return null;
  return { x, y, left, top, rotation: viewport.rotation };
}

export async function renderPdfPageToCanvas(
  bytes: Uint8Array,
  pageNumber1Based: number,
  canvas: HTMLCanvasElement,
  scale: number = 1.4,
  password?: string,
  indexText: boolean = false,
): Promise<Result<PdfRenderedPage>> {
  const request: symbol = Symbol();
  renders.set(canvas, request);
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes, password);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    if (pageNumber1Based < 1 || pageNumber1Based > pdf.numPages) {
      return err(
        createAppError(
          'INVALID_INPUT',
          `Page ${pageNumber1Based} is out of range (1–${pdf.numPages}).`,
        ),
      );
    }

    const page: PdfPage = await pdf.getPage(pageNumber1Based);
    return await drawPdfPage(page, pageNumber1Based, bytes, canvas, scale, indexText, request);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to render PDF page.'));
  } finally {
    await closePdf(task);
  }
}

export interface PdfThumbnailRenderer {
  readonly render: (pageNumber: number, canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<Result<PdfRenderedPage>>;
  readonly close: () => Promise<void>;
}

export interface PdfPageRenderer {
  readonly render: (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
    indexText: boolean,
    signal?: AbortSignal,
  ) => Promise<Result<PdfRenderedPage>>;
  readonly close: () => Promise<void>;
}

async function openPdfSession<T>(
  bytes: Uint8Array,
  password: string | undefined,
  errorMessage: string,
  build: (pdf: pdfjsLib.PDFDocumentProxy, close: () => Promise<void>) => T,
): Promise<Result<T>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes, password);
    const documentTask: ReturnType<typeof loadPdf> = task;
    const pdf: pdfjsLib.PDFDocumentProxy = await documentTask.promise;
    return ok(build(pdf, (): Promise<void> => closePdf(documentTask)));
  } catch (error: unknown) {
    await closePdf(task);
    return err(toAppError(error, 'PARSE_FAILED', errorMessage));
  }
}

export async function openPdfThumbnailRenderer(
  bytes: Uint8Array,
  password?: string,
): Promise<Result<PdfThumbnailRenderer>> {
  return openPdfSession(bytes, password, 'Failed to open PDF thumbnails.', (pdf, close) => ({
    render: async (pageNumber: number, canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Result<PdfRenderedPage>> => {
      try {
        const page: PdfPage = await pdf.getPage(pageNumber);
        const request: symbol = Symbol();
        renders.set(canvas, request);
        try {
          const result: Result<PdfRenderedPage> = await drawPdfPage(page, pageNumber, bytes, canvas, 0.2, false, request, 24_000, signal);
          if (!signal.aborted && result.ok) {
            canvas.style.width = 'auto';
            canvas.style.height = 'auto';
          }
          return result;
        } finally {
          page.cleanup();
        }
      } catch (error: unknown) {
        return err(toAppError(error, 'PARSE_FAILED', 'Failed to render PDF thumbnail.'));
      }
    },
    close,
  }));
}

export async function openPdfPageRenderer(
  bytes: Uint8Array,
  password?: string,
): Promise<Result<PdfPageRenderer>> {
  return openPdfSession(bytes, password, 'Failed to open PDF document.', (pdf, close) => {
    let pending: Promise<void> = Promise.resolve();
    return {
    render: async (
      pageNumber: number,
      canvas: HTMLCanvasElement,
      scale: number,
      indexText: boolean,
      signal?: AbortSignal,
    ): Promise<Result<PdfRenderedPage>> => {
      const run = async (): Promise<Result<PdfRenderedPage>> => {
      try {
        if (signal?.aborted) return err(createAppError('INVALID_INPUT', 'Page render cancelled.'));
        if (pageNumber < 1 || pageNumber > pdf.numPages) {
          return err(
            createAppError(
              'INVALID_INPUT',
              `Page ${pageNumber} is out of range (1–${pdf.numPages}).`,
            ),
          );
        }
        const page: PdfPage = await pdf.getPage(pageNumber);
        const request: symbol = Symbol();
        renders.set(canvas, request);
        try {
          return await drawPdfPage(page, pageNumber, bytes, canvas, scale, indexText, request, Math.max(1, Math.floor(32_000_000 / pdf.numPages)), signal);
        } finally {
          page.cleanup();
        }
      } catch (error: unknown) {
        return err(toAppError(error, 'PARSE_FAILED', 'Failed to render PDF page.'));
      }
      };
      const result: Promise<Result<PdfRenderedPage>> = pending.then(run);
      pending = result.then((): void => undefined);
      return result;
    },
    close,
    };
  });
}

export async function renderReaderPdfPages(
  bytes: Uint8Array,
  canvases: readonly HTMLCanvasElement[],
  scale: number,
  signal: AbortSignal,
): Promise<Result<void>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    const pagePixelBudget: number = Math.max(1, Math.floor(32_000_000 / Math.max(1, canvases.length)));
    for (const [index, canvas] of canvases.entries()) {
      if (signal.aborted) break;
      const page: PdfPage = await pdf.getPage(index + 1);
      if (signal.aborted) break;
      const request: symbol = Symbol();
      renders.set(canvas, request);
      const rendered: Result<PdfRenderedPage> = await drawPdfPage(
        page, index + 1, bytes, canvas, scale, false, request, pagePixelBudget, signal,
      );
      page.cleanup();
      if (!rendered.ok && !signal.aborted) return rendered;
    }
    return ok(undefined);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to render PDF pages.'));
  } finally {
    await closePdf(task);
  }
}

async function drawPdfPage(
  page: PdfPage,
  pageNumber1Based: number,
  bytes: Uint8Array,
  canvas: HTMLCanvasElement,
  scale: number,
  indexText: boolean,
  request: symbol,
  pixelBudget: number = Infinity,
  signal?: AbortSignal,
): Promise<Result<PdfRenderedPage>> {
  const viewport = page.getViewport({ scale });
  const buffer: HTMLCanvasElement = document.createElement('canvas');
  const context: CanvasRenderingContext2D | null = buffer.getContext('2d');
  if (!context) {
    return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
  }

  const dpr: number =
    typeof window !== 'undefined' ? Math.min(2, Math.max(1, window.devicePixelRatio || 1)) : 1;
  const cssWidth: number = Math.floor(viewport.width);
  const cssHeight: number = Math.floor(viewport.height);
  const ratio: number = Math.min(dpr, Math.sqrt(pixelBudget / Math.max(1, cssWidth * cssHeight)));
  buffer.width = Math.max(1, Math.floor(cssWidth * ratio));
  buffer.height = Math.max(1, Math.floor(cssHeight * ratio));
  await page.render({
    canvasContext: context,
    viewport,
    ...(ratio !== 1 ? { transform: [ratio, 0, 0, ratio, 0, 0] } : {}),
  }).promise;

  let index: PdfTextIndex | undefined;
  if (indexText && viewport.rotation === 0 && renders.get(canvas) === request) {
    const previous: PdfTextIndex | undefined = textIndexes.get(canvas);
    index = previous?.bytes === bytes && previous.pageNumber === pageNumber1Based
      ? previous
      : { bytes, pageNumber: pageNumber1Based, runs: await indexRenderedText(page), userUnit: page.userUnit };
  }

  if (!signal?.aborted && renders.get(canvas) === request) {
    const target: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (!target) return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context is unavailable.'));
    canvas.width = buffer.width;
    canvas.height = buffer.height;
    canvas.style.width = `calc(${viewport.width / scale}px * var(--pdf-display-scale, ${scale}))`;
    canvas.style.height = `calc(${viewport.height / scale}px * var(--pdf-display-scale, ${scale}))`;
    target.drawImage(buffer, 0, 0);
    canvas.dataset['rasterScale'] = String(scale);
    viewports.set(canvas, viewport);
    if (index) textIndexes.set(canvas, index);
    else textIndexes.delete(canvas);
  }

  return ok({
    pageNumber: pageNumber1Based,
    originalWidth: viewport.width / scale,
    originalHeight: viewport.height / scale,
    width: cssWidth,
    height: cssHeight,
  });
}

export interface ExistingPdfTextHit {
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly fontSize: number;
  readonly appearance: PdfTextAppearance;
  readonly width: number;
}

export function findExistingPdfText(
  bytes: Uint8Array, pageNumber: number, canvas: HTMLCanvasElement, clientX: number, clientY: number,
): Result<ExistingPdfTextHit> {
  const point: PageCoordinates | null = pointOnPdfCanvas(canvas, clientX, clientY);
  const viewport: pdfjsLib.PageViewport | undefined = viewports.get(canvas);
  if (!point || !viewport || point.rotation !== 0) {
    return err(createAppError('UNSUPPORTED_FORMAT', 'Existing text editing requires an upright, rendered page.'));
  }
  const index: PdfTextIndex | undefined = textIndexes.get(canvas);
  if (!index || index.bytes !== bytes || index.pageNumber !== pageNumber) {
    return err(createAppError('INVALID_INPUT', 'Wait for this PDF page to finish rendering, then double-click again.'));
  }
  if (!index.runs.ok) return index.runs;
  for (const run of index.runs.value) {
    if (point.x < run.x || point.x > run.x + run.width ||
      point.y < run.y - run.height * 0.22 || point.y > run.y + run.height) continue;
    if (!run.unique) {
      return err(createAppError('UNSUPPORTED_FORMAT', 'This text appears more than once on the page.'));
    }
    const [left, top] = viewport.convertToViewportPoint(run.x, run.y);
    if (left !== undefined && top !== undefined) {
      return ok({
        text: run.text, left: left / viewport.width, top: top / viewport.height,
        fontSize: run.height * index.userUnit, width: run.width * index.userUnit, appearance: run.appearance,
      });
    }
  }
  return err(createAppError('INVALID_INPUT', 'Double-click a line of selectable text. Scanned pages contain images.'));
}

export async function extractTextFromPdf(
  bytes: Uint8Array,
): Promise<Result<ReadonlyArray<string>>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    const pageTexts: string[] = [];

    for (let pageNum: number = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const line: string = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pageTexts.push(line.length > 0 ? line : `[Page ${pageNum}]`);
    }

    return ok(pageTexts);
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to extract text from PDF.'));
  } finally {
    await closePdf(task);
  }
}

export interface PdfOutlineItem {
  readonly id: string;
  readonly title: string;
  readonly pageNumber: number | null;
  readonly children: ReadonlyArray<PdfOutlineItem>;
}

async function resolveOutlineDestPage(
  pdf: pdfjsLib.PDFDocumentProxy,
  dest: unknown,
): Promise<number | null> {
  try {
    let resolved: unknown = dest;
    if (typeof resolved === 'string') {
      resolved = await pdf.getDestination(resolved);
    }
    if (Array.isArray(resolved) && resolved.length > 0 && resolved[0] != null) {
      const ref = resolved[0] as Parameters<pdfjsLib.PDFDocumentProxy['getPageIndex']>[0];
      const pageIndex: number = await pdf.getPageIndex(ref);
      return pageIndex + 1;
    }
  } catch {
    // Unresolvable outline destination
  }
  return null;
}

export async function extractPdfOutline(
  bytes: Uint8Array,
  password?: string,
): Promise<Result<ReadonlyArray<PdfOutlineItem>>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes, password);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    const rawOutline = await pdf.getOutline();
    if (!rawOutline || rawOutline.length === 0) {
      return ok([]);
    }

    let counter = 0;
    const convertItems = async (
      items: ReadonlyArray<{
        readonly title: string;
        readonly dest: unknown;
        readonly items?: ReadonlyArray<{ readonly title: string; readonly dest: unknown; readonly items?: unknown[] }>;
      }>,
    ): Promise<ReadonlyArray<PdfOutlineItem>> => {
      const out: PdfOutlineItem[] = [];
      for (const item of items) {
        counter += 1;
        const pageNumber: number | null = await resolveOutlineDestPage(pdf, item.dest);
        const children: ReadonlyArray<PdfOutlineItem> =
          Array.isArray(item.items) && item.items.length > 0
            ? await convertItems(
                item.items as ReadonlyArray<{
                  readonly title: string;
                  readonly dest: unknown;
                  readonly items?: ReadonlyArray<{ readonly title: string; readonly dest: unknown; readonly items?: unknown[] }>;
                }>,
              )
            : [];
        out.push({
          id: `outline-${counter}`,
          title: (item.title || 'Untitled').trim(),
          pageNumber,
          children,
        });
      }
      return out;
    };

    return ok(await convertItems(rawOutline));
  } catch (error: unknown) {
    return err(toAppError(error, 'PARSE_FAILED', 'Failed to extract PDF outline.'));
  } finally {
    await closePdf(task);
  }
}

export async function pdfToPngImages(
  bytes: Uint8Array,
  scale: number = 1.5,
): Promise<Result<ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>>> {
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    const outputs: Array<{ readonly name: string; readonly bytes: Uint8Array }> = [];

    for (let pageNum: number = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale });
      const canvas: HTMLCanvasElement = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
      if (!ctx) {
        return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context unavailable for PDF export.'));
      }
      await page.render({ canvasContext: ctx, viewport }).promise;

      const blob: Blob | null = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (!blob) {
        return err(createAppError('CONVERSION_FAILED', `Failed to encode page ${pageNum} as PNG.`));
      }
      const buffer: ArrayBuffer = await blob.arrayBuffer();
      outputs.push({
        name: `page-${pageNum}.png`,
        bytes: new Uint8Array(buffer),
      });
    }

    return ok(outputs);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to convert PDF pages to images.'));
  } finally {
    await closePdf(task);
  }
}

export interface PdfRenderedJpegPage {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly jpegBytes: Uint8Array;
}

export async function pdfToJpegPages(
  bytes: Uint8Array,
  scale: number,
  quality: number,
  onProgress?: (completed: number, total: number) => void,
): Promise<Result<ReadonlyArray<PdfRenderedJpegPage>>> {
  if (typeof document === 'undefined') {
    return err(createAppError('UNKNOWN_ERROR', 'Canvas rendering is unavailable in this environment.'));
  }
  let task: ReturnType<typeof loadPdf> | undefined;
  try {
    task = loadPdf(bytes);
    const pdf: pdfjsLib.PDFDocumentProxy = await task.promise;
    const outputs: PdfRenderedJpegPage[] = [];
    const safeQuality: number = Math.max(0.2, Math.min(0.95, quality));

    for (let pageNum: number = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale });
      const canvas: HTMLCanvasElement = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
      if (!ctx) {
        return err(createAppError('UNKNOWN_ERROR', 'Canvas 2D context unavailable for PDF compression.'));
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const blob: Blob | null = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', safeQuality),
      );
      if (!blob) {
        return err(createAppError('CONVERSION_FAILED', `Failed to compress page ${pageNum}.`));
      }
      const buffer: ArrayBuffer = await blob.arrayBuffer();
      outputs.push({
        pageNumber: pageNum,
        widthPt: baseViewport.width,
        heightPt: baseViewport.height,
        jpegBytes: new Uint8Array(buffer),
      });
      onProgress?.(pageNum, pdf.numPages);
    }

    return ok(outputs);
  } catch (error: unknown) {
    return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to rasterize PDF pages for compression.'));
  } finally {
    await closePdf(task);
  }
}
