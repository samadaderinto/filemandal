// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import { ConverterWorkspace } from '../src/modules/converter/ConverterWorkspace';
import { type FilemanIpcApi } from '../src/shared/ipc';
import { ok } from '../src/shared/result';
import { getFilemanApi } from '../src/services/ipcClient';

describe('ConverterWorkspace Compress PDF integration', () => {
  afterEach(() => {
    cleanup();
    delete (window as { filemanApi?: FilemanIpcApi }).filemanApi;
  });

  it('compresses a selected PDF with the chosen preset and saves output bytes', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([600, 800]);
    p1.drawText('Lecture Slide 1', { x: 40, y: 720, size: 18, font });
    const rawPdf = await doc.save({ useObjectStreams: false });

    let savedName: string | null = null;
    let savedBytes: Uint8Array | null = null;

    window.filemanApi = {
      ...getFilemanApi(),
      openExternalFileDialog: async () =>
        ok([{ path: '/tmp/sample.pdf', name: 'sample.pdf', bytes: rawPdf }]),
      saveExternalFileDialog: async (defaultName, _filters, bytes) => {
        savedName = defaultName;
        savedBytes = bytes;
        return ok(`/tmp/${defaultName}`);
      },
    };

    render(<ConverterWorkspace />);

    const presetSelect = screen.getByLabelText('PDF compression preset');
    fireEvent.change(presetSelect, { target: { value: 'strong' } });

    fireEvent.click(screen.getByRole('button', { name: /Compress PDF/i }));

    await waitFor(() => {
      expect(savedName).toBe('sample-compressed.pdf');
    });
    expect(savedBytes).not.toBeNull();
    if (!savedBytes) return;
    expect((savedBytes as Uint8Array).byteLength).toBeLessThanOrEqual(rawPdf.byteLength);
    expect(screen.getByText(/Completed/i)).toBeInTheDocument();
  });
});
