import { readerStorageKey } from '../src/modules/reader/readerStorage';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { buildEpubFromChapters } from '../src/engines/epubEngine';
import { getFilemanApi } from '../src/services/ipcClient';
import { type FilemanIpcApi, type OpenFilePayload } from '../src/shared/ipc';
import { ok, type Result } from '../src/shared/result';

afterEach((): void => { delete window.filemanApi; });

describe('App navigation and theme', () => {
  it('renders FilemanDAL shell and navigates across workspaces', () => {
    render(<App />);
    expect(screen.getByText('Welcome to FilemanDAL')).toBeInTheDocument();
    const navigation: HTMLElement = screen.getByRole('navigation', { name: 'Workspace Navigation' });
    const navigate = (name: string): void => { fireEvent.click(within(navigation).getByRole('button', { name })); };

    navigate('Converter');
    expect(screen.getByText('Local Format Converter & Image Studio')).toBeInTheDocument();

    navigate('Reader');
    expect(screen.getByRole('button', { name: 'Open EPUB / PDF' })).toBeInTheDocument();

    navigate('PDF Studio');
    expect(screen.getByRole('button', { name: 'Open PDF' })).toBeInTheDocument();

    navigate('Sheets');
    expect(screen.getByLabelText('Formula Bar')).toBeInTheDocument();

    navigate('Whiteboard');
    expect(screen.getByLabelText('Whiteboard Title')).toBeInTheDocument();
  }, 45000);

  it('toggles between Light Mode and Dark Mode', () => {
    render(<App />);
    const toggleBtn = screen.getByRole('button', { name: /Light Mode|Dark Mode/i });
    const initialText: string = toggleBtn.textContent ?? '';
    fireEvent.click(toggleBtn);
    expect(toggleBtn.textContent).not.toBe(initialText);
  });
});

it('selects the neighboring tab when closing the active tab', (): void => {
  render(<App />);
  const nav: HTMLElement = screen.getByRole('navigation', { name: 'Workspace Navigation' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Converter' }));
  fireEvent.click(within(nav).getByRole('button', { name: 'Reader' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close tab Reader' }));
  expect(screen.getByText('Local Format Converter & Image Studio')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close tab Converter' }));
  expect(screen.getByText('Welcome to FilemanDAL')).toBeInTheDocument();
});

it('keeps an open EPUB on its chapter when the Reader tab is hidden', async (): Promise<void> => {
  localStorage.removeItem('filemandal:reader:pos:session-test.epub');
  localStorage.removeItem(readerStorageKey('pos', '/tmp/session-test.epub'));
  const built: Awaited<ReturnType<typeof buildEpubFromChapters>> = await buildEpubFromChapters('Session Test', 'Author', [
    { id: 'one', title: 'First Chapter', htmlContent: '<p>First body</p>' },
    { id: 'two', title: 'Second Chapter', htmlContent: '<p>Second body</p>' },
  ]);
  if (!built.ok) throw new Error(built.error.message);
  const bytes: Uint8Array = built.value;
  let opened: number = 0;
  const api: FilemanIpcApi = {
    ...getFilemanApi(),
    openExternalFileDialog: async (): Promise<Result<readonly OpenFilePayload[]>> => {
      opened += 1;
      return ok([{ name: 'session-test.epub', path: '/tmp/session-test.epub', bytes }]);
    },
  };
  window.filemanApi = api;
  render(<App />);
  const nav: HTMLElement = screen.getByRole('navigation', { name: 'Workspace Navigation' });
  const readerButton: HTMLElement = within(nav).getByRole('button', { name: 'Reader' });
  fireEvent.click(readerButton);
  fireEvent.click(screen.getByRole('button', { name: 'Open EPUB / PDF' }));
  await screen.findByText(/Chapter 1 of 2/);
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  const second: HTMLElement = await screen.findByText(/Chapter 2 of 2/);
  fireEvent.click(within(nav).getByRole('button', { name: 'Home' }));
  expect(second).not.toBeVisible();
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  fireEvent.click(readerButton);
  expect(second).toBeVisible();
  expect(opened).toBe(1);
}, 30000);

it('preserves a draft, cell state, and hidden-tab shortcuts across workspace switches', (): void => {
  render(<App />);
  const nav: HTMLElement = screen.getByRole('navigation', { name: 'Workspace Navigation' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Docs' }));
  const title: HTMLElement = screen.getByRole('textbox', { name: 'Document Title' });
  fireEvent.change(title, { target: { value: 'Kept draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close document sidebar' }));
  expect(screen.queryByText('Document tabs')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Toggle Outline' }));
  expect(screen.getByText('Document tabs')).toBeVisible();
  expect(title).toHaveValue('Kept draft');
  fireEvent.click(within(nav).getByRole('button', { name: 'Sheets' }));
  const cell: HTMLElement = screen.getByLabelText('Cell A1');
  fireEvent.change(cell, { target: { value: 'Kept cell' } });
  fireEvent.click(within(nav).getByRole('button', { name: 'Docs' }));
  window.dispatchEvent(new Event('fileman:undo'));
  expect(screen.getByRole('textbox', { name: 'Document Title' })).toBe(title);
  expect(title).toHaveValue('Kept draft');
  expect(cell).not.toBeVisible();
  fireEvent.click(within(nav).getByRole('button', { name: 'Sheets' }));
  expect(screen.getByRole('textbox', { name: 'Cell A1' })).toBe(cell);
  expect(cell).toHaveValue('Kept cell');
}, 30000);

it('restores separate EPUB positions when books share a filename', async (): Promise<void> => {
  const built: Awaited<ReturnType<typeof buildEpubFromChapters>> = await buildEpubFromChapters('Shared Filename', 'Author', [
    { id: 'one', title: 'First Chapter', htmlContent: '<p>First body</p>' },
    { id: 'two', title: 'Second Chapter', htmlContent: '<p>Second body</p>' },
  ]);
  if (!built.ok) throw new Error(built.error.message);
  const bytes: Uint8Array = built.value;
  const paths: string[] = ['/first/position-test.epub', '/second/position-test.epub', '/first/position-test.epub'];
  window.filemanApi = {
    ...getFilemanApi(),
    openExternalFileDialog: async (): Promise<Result<readonly OpenFilePayload[]>> => {
      const path: string | undefined = paths.shift();
      return ok(path ? [{ name: 'position-test.epub', path, bytes }] : []);
    },
  };
  render(<App />);
  const nav: HTMLElement = screen.getByRole('navigation', { name: 'Workspace Navigation' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Reader' }));
  const open: HTMLElement = screen.getByRole('button', { name: 'Open EPUB / PDF' });
  fireEvent.click(open);
  await screen.findByText(/Chapter 1 of 2/);
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  await screen.findByText(/Chapter 2 of 2/);
  fireEvent.click(open);
  await screen.findByText(/Chapter 1 of 2/);
  fireEvent.click(open);
  await screen.findByText(/Chapter 2 of 2/);
});
