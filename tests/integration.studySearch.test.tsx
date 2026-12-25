// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudySearchWorkspace } from '../src/modules/study/StudySearchWorkspace';
import { type FilemanIpcApi } from '../src/shared/ipc';
import { ok } from '../src/shared/result';

function installMockApi(overrides: Partial<FilemanIpcApi>): void {
  const base = window.filemanApi;
  window.filemanApi = {
    ...(base as FilemanIpcApi),
    studySearchGetStats: async () =>
      ok({
        indexedDocs: 0,
        totalPages: 0,
        folderTags: [],
        dbPath: '/tmp/study.sqlite',
        rootDir: '',
        lastIndexedAt: null,
      }),
    studySearchPickFolder: async () => ok('/Users/test/Books'),
    studySearchIndexFolder: async (folderPath: string) =>
      ok({
        indexedDocs: 2,
        totalPages: 18,
        folderTags: ['Physics', 'Calculus'],
        dbPath: '/tmp/study.sqlite',
        rootDir: folderPath,
        lastIndexedAt: 1700000000000,
      }),
    studySearchQuery: async (query: string) =>
      ok({
        query,
        results: [
          {
            path: '/Users/test/Books/Physics/WaveMechanics.pdf',
            name: 'WaveMechanics.pdf',
            folderTag: 'Physics',
            pageNumber: 7,
            snippet: 'Derive the [[MATCH]]Schrodinger[[/MATCH]] wave equation.',
            score: -1.5,
          },
        ],
      }),
    ...overrides,
  };
}

describe('StudySearchWorkspace integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    delete (window as { filemanApi?: FilemanIpcApi }).filemanApi;
  });

  it('indexes a books folder, searches FTS5 results, and opens at the exact page', async () => {
    const onOpenExternalAtPage = vi.fn<
      (externalPath: string, pageNumber: number, target: 'reader' | 'pdf') => Promise<void>
    >(async () => {});

    installMockApi({});
    render(<StudySearchWorkspace onOpenExternalAtPage={onOpenExternalAtPage} />);

    const folderInput = screen.getByLabelText('Books folder path');
    fireEvent.change(folderInput, { target: { value: '/Users/test/Books' } });
    fireEvent.click(screen.getByRole('button', { name: /Index PDFs/i }));

    await waitFor(() => {
      expect(screen.getByText('2 PDFs · 18 pages')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Physics' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Calculus' })).toBeInTheDocument();

    const searchInput = screen.getByLabelText('Search indexed PDFs');
    fireEvent.change(searchInput, { target: { value: 'Schrodinger' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('WaveMechanics.pdf')).toBeInTheDocument();
    });

    expect(screen.getByText('Page 7')).toBeInTheDocument();
    const mark = screen.getByText('Schrodinger');
    expect(mark.tagName).toBe('MARK');

    fireEvent.click(screen.getByRole('button', { name: /Open in Reader/i }));
    await waitFor(() => {
      expect(onOpenExternalAtPage).toHaveBeenCalledWith(
        '/Users/test/Books/Physics/WaveMechanics.pdf',
        7,
        'reader',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /PDF Studio/i }));
    await waitFor(() => {
      expect(onOpenExternalAtPage).toHaveBeenCalledWith(
        '/Users/test/Books/Physics/WaveMechanics.pdf',
        7,
        'pdf',
      );
    });
  });
});
