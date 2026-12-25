import { useEffect, type RefObject } from 'react';
import { openPdfThumbnailRenderer, type PdfRenderedPage, type PdfThumbnailRenderer } from '../../engines/pdfRenderEngine';
import { type Result } from '../../shared/result';

export function useReaderThumbnails(
  rootRef: RefObject<HTMLElement | null>,
  bytes: Uint8Array | undefined,
  enabled: boolean,
  password?: string,
  pageCount?: number,
): void {
  useEffect((): (() => void) | undefined => {
    const root: HTMLElement | null = rootRef.current;
    if (!root || !bytes || !enabled) return undefined;
    const controller: AbortController = new AbortController();
    const session: Promise<Result<PdfThumbnailRenderer>> = openPdfThumbnailRenderer(bytes, password);
    const pending: Promise<void> = (async (): Promise<void> => {
      const opened: Result<PdfThumbnailRenderer> = await session;
      if (!opened.ok) {
        if (!controller.signal.aborted) console.warn('Could not open PDF thumbnails.', opened.error);
        return;
      }
      try {
        for (const canvas of root.querySelectorAll<HTMLCanvasElement>('canvas[data-reader-thumbnail]')) {
          if (controller.signal.aborted) break;
          const rendered: Result<PdfRenderedPage> = await opened.value.render(Number(canvas.dataset['readerThumbnail']), canvas, controller.signal);
          if (!rendered.ok && !controller.signal.aborted) console.warn('Could not render PDF thumbnail.', rendered.error);
        }
      } finally {
        await opened.value.close();
      }
    })();
    void pending;
    return (): void => controller.abort();
  }, [bytes, enabled, password, pageCount, rootRef]);
}
