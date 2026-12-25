import { HomeThumbnail } from '../src/modules/home/HomeThumbnail';
import JSZip from 'jszip';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HomeView } from '../src/modules/home/HomeView';
import { getFilemanApi } from '../src/services/ipcClient';
import { type FilemanIpcApi } from '../src/shared/ipc';
import { type WorkspaceFileEntry } from '../src/shared/models';
import { ok, type Result } from '../src/shared/result';

afterEach((): void => { delete window.filemanApi; });

describe('Home thumbnails', (): void => {
  it('loads saved Sheet and Calendar content in grid and list views and opens the selected card', async (): Promise<void> => {
    const sheet: WorkspaceFileEntry = {
      id: 'sheet', name: 'sheet.fmsheet.json', path: 'sheet.fmsheet.json', kind: 'sheets', sizeBytes: 100, updatedAt: 20,
    };
    const calendar: WorkspaceFileEntry = {
      id: 'calendar', name: 'calendar.fmcal.json', path: 'calendar.fmcal.json', kind: 'calendar', sizeBytes: 100, updatedAt: 10,
    };
    const files: Map<string, string> = new Map([
      [sheet.path, JSON.stringify({ title: 'Cash Flow', cells: { A1: { raw: 'Revenue' }, A2: { raw: '20000' } } })],
      [calendar.path, JSON.stringify({ title: 'Work Calendar', events: [{ date: '2026-12-25', startTime: '09:30', title: 'Team Review' }] })],
    ]);
    const api: FilemanIpcApi = {
      ...getFilemanApi(),
      listWorkspaceFiles: async (): Promise<Result<readonly WorkspaceFileEntry[]>> => ok([sheet, calendar]),
      readWorkspaceTextFile: async (path: string): Promise<Result<string>> => ok(files.get(path) ?? ''),
    };
    window.filemanApi = api;
    const opened: WorkspaceFileEntry[] = [];
    const { container } = render(<HomeView onNavigate={(): void => {}} onOpenWorkspaceFile={(entry: WorkspaceFileEntry): void => { opened.push(entry); }} />);
    await waitFor((): void => {
      expect(container.querySelector('[data-preview-kind="sheet"]')).toHaveTextContent('Revenue');
      expect(container.querySelector('[data-preview-kind="calendar"]')).toHaveTextContent('Team Review');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open Cash Flow' }));
    expect(opened).toEqual([sheet]);
    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    expect(container.querySelector('[data-preview-kind="sheet"]')).toHaveTextContent('20000');
    expect(container.querySelector('[data-preview-kind="calendar"]')).toHaveTextContent('09:30');
  }, 15000);
});

it('exports a backup with original bytes from every file in the current workspace', async (): Promise<void> => {
  const files: readonly WorkspaceFileEntry[] = [
    { id: 'one', name: 'notes.md', path: 'notes.md', kind: 'image', sizeBytes: 3, updatedAt: 1 },
    { id: 'two', name: 'data.bin', path: 'data.bin', kind: 'image', sizeBytes: 3, updatedAt: 1 },
  ];
  const binary: Uint8Array = new Uint8Array([255, 0, 42]);
  let exported: Uint8Array | undefined;
  const api: FilemanIpcApi = {
    ...getFilemanApi(),
    listWorkspaceFiles: async (): Promise<Result<readonly WorkspaceFileEntry[]>> => ok(files),
    readWorkspaceBinaryFile: async (path: string): Promise<Result<Uint8Array>> =>
      ok(path === 'data.bin' ? binary : new TextEncoder().encode('abc')),
    saveExternalFileDialog: async (_name: string, _filters: Parameters<FilemanIpcApi['saveExternalFileDialog']>[1], bytes: Uint8Array): Promise<Result<string>> => {
      exported = bytes;
      return ok('/tmp/workspace.zip');
    },
  };
  window.filemanApi = api;
  render(<HomeView onNavigate={(): void => {}} onOpenWorkspaceFile={(): void => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Backup .zip' }));
  await waitFor((): void => expect(exported).toBeDefined());
  if (!exported) throw new Error('Workspace backup was not saved');
  const zip: JSZip = await JSZip.loadAsync(exported);
  expect(await zip.file('notes.md')?.async('string')).toBe('abc');
  expect(await zip.file('data.bin')?.async('uint8array')).toEqual(binary);
});

it('reuses an unchanged binary preview across listings and reloads an edited file', async (): Promise<void> => {
  const entry: WorkspaceFileEntry = { id: 'notes', path: 'notes.md', name: 'notes.md', kind: 'image', updatedAt: 1, sizeBytes: 4 };
  let reads: number = 0;
  window.filemanApi = { ...getFilemanApi(), readWorkspaceBinaryFile: async (): Promise<Result<Uint8Array>> => {
    reads++;
    return ok(new TextEncoder().encode('revision ' + reads));
  } };
  const { container, rerender } = render(<HomeThumbnail entry={entry} preview={undefined} />);
  await waitFor((): void => { expect(container).toHaveTextContent('revision 1'); });
  rerender(<HomeThumbnail entry={{ ...entry }} preview={undefined} />);
  expect(reads).toBe(1);
  rerender(<HomeThumbnail entry={{ ...entry, updatedAt: 2 }} preview={undefined} />);
  await waitFor((): void => { expect(container).toHaveTextContent('revision 2'); });
});

it('selects multiple files in HomeView and deletes them to Trash in one batch', async (): Promise<void> => {
  localStorage.clear();
  let currentFiles: WorkspaceFileEntry[] = [
    { id: 'a', name: 'alpha.md', path: 'alpha.md', kind: 'image', sizeBytes: 5, updatedAt: 3 },
    { id: 'b', name: 'beta.md', path: 'beta.md', kind: 'image', sizeBytes: 5, updatedAt: 2 },
    { id: 'c', name: 'gamma.md', path: 'gamma.md', kind: 'image', sizeBytes: 5, updatedAt: 1 },
  ];
  const deletedPaths: string[] = [];
  window.filemanApi = {
    ...getFilemanApi(),
    listWorkspaceFiles: async (): Promise<Result<readonly WorkspaceFileEntry[]>> => ok(currentFiles),
    readWorkspaceTextFile: async (p: string): Promise<Result<string>> => ok(`content of ${p}`),
    readWorkspaceBinaryFile: async (p: string): Promise<Result<Uint8Array>> =>
      ok(new TextEncoder().encode(`content of ${p}`)),
    deleteWorkspaceFile: async (p: string): Promise<Result<void>> => {
      deletedPaths.push(p);
      currentFiles = currentFiles.filter((f) => f.path !== p);
      return ok(undefined);
    },
  };

  render(<HomeView onNavigate={(): void => {}} onOpenWorkspaceFile={(): void => {}} />);
  await waitFor((): void => { expect(screen.getByText('Recent documents (3)')).toBeInTheDocument(); });

  fireEvent.click(screen.getByRole('button', { name: 'Select alpha.md' }));
  fireEvent.click(screen.getByRole('button', { name: 'Select beta.md' }));
  expect(screen.getByText('2 files selected')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Delete selected files' }));
  await waitFor((): void => { expect(screen.getByText('Recent documents (1)')).toBeInTheDocument(); });

  expect(deletedPaths).toEqual(['alpha.md', 'beta.md']);
  expect(screen.getByRole('button', { name: /Trash \(2\)/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Select alpha.md' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Select gamma.md' })).toBeInTheDocument();
});
