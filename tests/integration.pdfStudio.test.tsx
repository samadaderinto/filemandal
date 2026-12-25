import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import * as pdfRenderEngine from '../src/engines/pdfRenderEngine';
import { PdfStudioWorkspace } from '../src/modules/pdf/PdfStudioWorkspace';

describe('Integration: PdfStudioWorkspace multi-page PDF loading', (): void => {
  it('loads a multi-page external PDF with a single page renderer session and a closable Pages sidebar', async (): Promise<void> => {
    const doc: PDFDocument = await PDFDocument.create();
    for (let i: number = 0; i < 5; i += 1) {
      doc.addPage([400, 500]);
    }
    const bytes: Uint8Array = await doc.save();

    const openPageRendererSpy = vi.spyOn(pdfRenderEngine, 'openPdfPageRenderer');

    const { container } = render(
      <PdfStudioWorkspace
        initialExternalFile={{
          path: '/tmp/sample-5-pages.pdf',
          name: 'sample-5-pages.pdf',
          bytes,
        }}
      />,
    );

    await waitFor((): void => {
      expect(screen.getByText('Pages (5)')).toBeInTheDocument();
    });

    expect(screen.getByText('Page 1 of 5 (Active)')).toBeInTheDocument();
    await waitFor((): void => { expect(openPageRendererSpy).toHaveBeenCalledTimes(1); });

    const thumbnailCanvases: NodeListOf<Element> = container.querySelectorAll('canvas[data-reader-thumbnail]');
    expect(thumbnailCanvases.length).toBe(5);

    fireEvent.click(screen.getByRole('button', { name: 'Close pages sidebar' }));
    expect(container.querySelector('canvas[data-reader-thumbnail]')).toBeNull();
    expect(openPageRendererSpy).toHaveBeenCalledTimes(1);
    const reopen: HTMLElement = screen.getByRole('button', { name: 'Toggle PDF thumbnails' });
    expect(reopen).toHaveTextContent('Pages / Outline');
    expect(reopen).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(reopen);
    expect(reopen).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelectorAll('canvas[data-reader-thumbnail]')).toHaveLength(5);
    openPageRendererSpy.mockRestore();
  });
});
