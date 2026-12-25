import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ReaderWorkspace } from '../src/modules/reader/ReaderWorkspace';
import { PdfStudioWorkspace } from '../src/modules/pdf/PdfStudioWorkspace';
import { ok } from '../src/shared/result';

describe('Integration: Standalone Reader & PDF Window Mode', (): void => {
  afterEach((): void => {
    window.history.replaceState({}, '', '/');
    delete window.filemanApi;
  });

  it('renders StandaloneReaderWindow when windowMode=reader is in URL and switches between Reader and PDF Studio', (): void => {
    window.history.replaceState({}, '', '/?windowMode=reader&section=reader');
    render(<App />);

    expect(screen.getByText('Reader Window')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open EPUB / PDF' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Home' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'PDF Studio' }));
    expect(screen.getByRole('button', { name: 'Open PDF' })).toBeInTheDocument();
  });

  it('triggers openReaderWindow with the loaded PDF path from PdfStudioWorkspace', async (): Promise<void> => {
    const doc: PDFDocument = await PDFDocument.create();
    doc.addPage([400, 500]);
    const bytes: Uint8Array = await doc.save();

    const openReaderWindowSpy = vi.fn().mockResolvedValue(ok(undefined));
    window.filemanApi = {
      ...(window.filemanApi as NonNullable<Window['filemanApi']>),
      openReaderWindow: openReaderWindowSpy,
    };

    render(
      <PdfStudioWorkspace
        initialExternalFile={{
          path: '/Users/test/Book.pdf',
          name: 'Book.pdf',
          bytes,
        }}
      />,
    );

    await waitFor((): void => {
      expect(screen.getByText('Pages (1)')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open PDF in new window' }));
    expect(openReaderWindowSpy).toHaveBeenCalledWith({
      section: 'pdf',
      filePath: null,
      externalPath: '/Users/test/Book.pdf',
      title: 'Book.pdf',
    });
  });

  it('keeps PDF page navigation separate from the view selector', async (): Promise<void> => {
    const doc: PDFDocument = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const bytes: Uint8Array = await doc.save();
    render(<ReaderWorkspace initialExternalFile={{ name: 'Keys.pdf', path: '/test/Keys.pdf', bytes }} />);
    await screen.findByText(/PDF · Page 1 of 2/);
    fireEvent.keyDown(screen.getByLabelText('PDF view mode'), { key: 'ArrowRight' });
    expect(screen.getByText(/PDF · Page 1 of 2/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText(/PDF · Page 2 of 2/)).toBeInTheDocument();
  });

  it('triggers openReaderWindow from ReaderWorkspace', (): void => {
    const openReaderWindowSpy = vi.fn().mockResolvedValue(ok(undefined));
    window.filemanApi = {
      ...(window.filemanApi as NonNullable<Window['filemanApi']>),
      openReaderWindow: openReaderWindowSpy,
    };

    render(<ReaderWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: 'Open in new window' }));
    expect(openReaderWindowSpy).toHaveBeenCalledWith({
      section: 'reader',
      filePath: null,
      externalPath: null,
      title: null,
    });
  });
});
