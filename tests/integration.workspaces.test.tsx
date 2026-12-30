import JSZip from 'jszip';
import { CalendarWorkspace } from '../src/modules/calendar/CalendarWorkspace';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { DocsWorkspace } from '../src/modules/docs/DocsWorkspace';
import { ORGANIZER_STARTUP_DEFAULTS } from '../src/engines/organizerEngine';
import { OrganizerWorkspace } from '../src/modules/organizer/OrganizerWorkspace';
import { SheetsWorkspace } from '../src/modules/sheets/SheetsWorkspace';
import { WhiteboardWorkspace } from '../src/modules/whiteboard/WhiteboardWorkspace';

function installMockIpcBridge(): Map<string, string> {
  const store = new Map<string, string>();
  const api = {
    getWorkspaceDir: async () => ({ ok: true as const, value: '/tmp/filemandal-test' }),
    listWorkspaceFiles: async () => ({ ok: true as const, value: [] }),
    readWorkspaceTextFile: async (p: string) => {
      const val = store.get(p);
      return val !== undefined
        ? { ok: true as const, value: val }
        : { ok: false as const, error: { code: 'NOT_FOUND' as const, message: 'Not found' } };
    },
    writeWorkspaceTextFile: async (p: string, contents: string) => {
      store.set(p, contents);
      return { ok: true as const, value: p };
    },
    writeWorkspaceBinaryFile: async (p: string) => ({ ok: true as const, value: p }),
    renameWorkspaceFile: async (o: string, n: string) => ({ ok: true as const, value: n || o }),
    deleteWorkspaceFile: async () => ({ ok: true as const, value: undefined }),
    duplicateWorkspaceFile: async (p: string) => ({ ok: true as const, value: `${p}.copy` }),
    openExternalFileDialog: async () => ({ ok: true as const, value: [] }),
    saveExternalFileDialog: async (name: string) => ({ ok: true as const, value: name }),
    consumePendingOpenFiles: async () => ({ ok: true as const, value: [] }),
    onOpenExternalPath: () => (): void => {},
    convertLegacyDocToHtml: async () => ({ ok: false as const, error: { code: 'IPC_UNAVAILABLE' as const, message: 'mock' } }),
    organizerGetStatus: async () => ({
      ok: true as const,
      value: {
        config: {
          ...ORGANIZER_STARTUP_DEFAULTS,
          downloadsGraceMinutes: 10,
          watchedFolders: ['/tmp/Downloads'],
          organizedRoot: '/tmp/Organized',
          organizeLooseFolders: false,
          rules: [],
        },
        isRunning: false,
        lastScanAt: null,
        pendingDownloadsCount: 0,
        recentMoves: [],
      },
    }),
    organizerUpdateConfig: async (config: unknown) => ({
      ok: true as const,
      value: {
        config,
        isRunning: (config as { alwaysOn: boolean }).alwaysOn,
        lastScanAt: Date.now(),
        pendingDownloadsCount: 0,
        recentMoves: [],
      },
    }),
    organizerPickFolder: async () => ({ ok: true as const, value: null }),
    organizerScanFolder: async () => ({ ok: true as const, value: [] }),
    organizerApplyPlan: async () => ({ ok: true as const, value: [] }),
    organizerUndoLast: async () => ({ ok: true as const, value: 0 }),
  };
  (window as unknown as { filemanApi: typeof api }).filemanApi = api;
  return store;
}

describe('Integration: Multi-workspace flows and theme parity', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('toggles Light/Dark mode and persists Notes, Kanban, Diagrams, and Calendar workflows', async () => {
    const store = installMockIpcBridge();
    render(<App />);

    // 1. Toggle Dark Mode
    const themeBtn = screen.getByRole('button', { name: /Light Mode|Dark Mode/i });
    fireEvent.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // 2. Notes Vault: type in-place and auto-save
    fireEvent.click(screen.getByRole('button', { name: /^Notes$/i }));
    const noteEditor = await screen.findByPlaceholderText(/Write Markdown/i);
    fireEvent.change(noteEditor, { target: { value: '# Sprint\n- [ ] Ship tests #qa [[Roadmap]]' } });
    await waitFor(
      () => {
        const keys = Array.from(store.keys());
        expect(keys.some((k) => k.endsWith('.fmnote.json'))).toBe(true);
      },
      { timeout: 3000 },
    );

    // 3. Kanban: add card & subtask
    fireEvent.click(screen.getByRole('button', { name: /^Kanban$/i }));
    const addCardBtns = await screen.findAllByRole('button', { name: /Add Card/i });
    fireEvent.click(addCardBtns[0]!);
    const taskInput = await screen.findByPlaceholderText('Task title…');
    fireEvent.change(taskInput, { target: { value: 'Verify E2E pipeline' } });
    await waitFor(
      () => {
        const keys = Array.from(store.keys());
        expect(keys.some((k) => k.endsWith('.fmkanban.json'))).toBe(true);
      },
      { timeout: 3000 },
    );

    // 4. Diagrams Studio: switch to Mindmap and type DSL
    fireEvent.click(screen.getByRole('button', { name: /^Diagrams$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Mindmap$/i }));
    const dslInput = screen.getByPlaceholderText(/Project/i);
    fireEvent.change(dslInput, { target: { value: 'App\n  Tests\n    E2E' } });
    expect(document.body.innerHTML).toContain('E2E');

    // 5. Calendar: switch to Day view and add event
    fireEvent.click(screen.getByRole('button', { name: /^Calendar$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^day$/i }));
    expect(screen.getByText('09:00')).toBeInTheDocument();
  }, 30000);

  it('undoes and redoes a Kanban card in the active workspace and saves each change', async (): Promise<void> => {
    const store: Map<string, string> = installMockIpcBridge();
    render(<App />);
    const navigation = within(screen.getByRole('navigation', { name: 'Workspace Navigation' }));
    fireEvent.click(navigation.getByRole('button', { name: /^Kanban$/i }));
    const addCard: HTMLElement = (await screen.findAllByRole('button', { name: /Add Card/i }))[0]!;
    const savedBoard = (): string => Array.from(store.values()).find((entry: string): boolean => entry.includes('"columns"')) ?? '';
    fireEvent.click(addCard);
    expect(screen.getByPlaceholderText('Task title…')).toBeVisible();
    await waitFor((): void => { expect(savedBoard()).toContain('card-'); });
    fireEvent.click(navigation.getByRole('button', { name: /^Home$/i }));
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    fireEvent.click(navigation.getByRole('button', { name: /^Kanban$/i }));
    expect(screen.getByPlaceholderText('Task title…')).toBeVisible();

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(screen.queryByPlaceholderText('Task title…')).toBeNull();
    await waitFor((): void => { expect(savedBoard()).not.toContain('card-'); });
    fireEvent(window, new Event('fileman:redo'));
    expect(screen.getByPlaceholderText('Task title…')).toBeVisible();
    await waitFor((): void => { expect(savedBoard()).toContain('card-'); });
  }, 30000);

  it('collapses and expands main sidebar and opens resizable split view', async () => {
    installMockIpcBridge();
    render(<App />);
    const collapseBtn = screen.getByRole('button', { name: /Collapse sidebar/i });
    fireEvent.click(collapseBtn);
    expect(screen.queryByRole('navigation', { name: /Workspace Navigation/i })).toBeNull();
    const expandBtn = screen.getByRole('button', { name: /Expand sidebar/i });
    fireEvent.click(expandBtn);
    expect(screen.getByRole('navigation', { name: /Workspace Navigation/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Notes$/i }));
    const splitBtn = await screen.findByRole('button', { name: /Split View/i });
    fireEvent.click(splitBtn);
    expect(screen.getByRole('separator', { name: /Resize split view/i })).toBeInTheDocument();
  }, 30000);

  it('pans the whiteboard on both axes and respects zoom and Shift', async (): Promise<void> => {
    installMockIpcBridge();
    render(<WhiteboardWorkspace />);
    const canvas: HTMLElement = await screen.findByLabelText('Whiteboard canvas');
    fireEvent.wheel(canvas, { deltaX: 100, deltaY: -60 });
    expect(canvas.dataset.panX).toBe('-100');
    expect(canvas.dataset.panY).toBe('60');
    fireEvent.wheel(canvas, { ctrlKey: true, deltaY: -Math.log(2) / 0.002, clientX: 100, clientY: 20 });
    fireEvent.wheel(canvas, { shiftKey: true, deltaY: 40 });
    expect(Number(canvas.dataset.panX)).toBeCloseTo(-170);
    expect(Number(canvas.dataset.panY)).toBeCloseTo(50);
  });

  it('creates Whiteboard text in-place and auto-saves it', async () => {
    const store = installMockIpcBridge();
    render(<WhiteboardWorkspace />);
    const textToolBtn = await screen.findByRole('button', { name: /Text \(T\)/i }, { timeout: 4000 });
    fireEvent.click(textToolBtn);
    const canvas = document.querySelector('canvas');
    expect(canvas).toBeTruthy();
    if (canvas) {
      fireEvent(canvas, new MouseEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 150 }));
      const inlineBox = await screen.findByPlaceholderText(/Type text/i);
      fireEvent.change(inlineBox, { target: { value: 'Hello Whiteboard' } });
      fireEvent.keyDown(inlineBox, { key: 'Enter' });
      await waitFor(
        () => {
          const boardKey = Array.from(store.keys()).find((k) => k.endsWith('.fmboard.json'));
          expect(boardKey).toBeTruthy();
          expect(store.get(boardKey!)).toContain('Hello Whiteboard');
        },
        { timeout: 3000 },
      );
    }
  }, 30000);

  it('clears an m*n selected cell range in Sheets with Delete', async () => {
    installMockIpcBridge();
    render(<SheetsWorkspace />);
    const a1 = (await screen.findByLabelText('Cell A1')) as HTMLInputElement;
    const b1 = (await screen.findByLabelText('Cell B1')) as HTMLInputElement;
    fireEvent.change(a1, { target: { value: '10' } });
    fireEvent.change(b1, { target: { value: '20' } });
    fireEvent.mouseDown(a1);
    fireEvent.mouseDown(b1, { shiftKey: true });
    await waitFor(() => {
      expect(screen.getByText('A1:B1')).toBeInTheDocument();
    });
    fireEvent.keyDown(b1, { key: 'Delete' });
    expect(a1.value).toBe('');
    expect(b1.value).toBe('');
  }, 30000);
});

describe('Workspace productivity tools', (): void => {
  it('inserts a slash command in place and persists it alongside a directional flowchart', async (): Promise<void> => {
    const store: Map<string, string> = installMockIpcBridge();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    const editor: HTMLElement = screen.getByRole('textbox', { name: 'Note content' });
    fireEvent.change(editor, { target: { value: '/ta', selectionStart: 3, selectionEnd: 3 } });
    expect(within(screen.getByLabelText('Slash commands')).getByRole('button', { name: 'Task' })).toBeInTheDocument();
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(editor).toHaveValue('- [ ] ');
    await waitFor((): void => {
      expect([...store.values()].some((value: string): boolean => value.includes('"content": "- [ ] "'))).toBe(true);
    }, { timeout: 2200 });

    fireEvent.click(screen.getByRole('button', { name: 'Diagrams' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Flowchart direction' }), { target: { value: 'LR' } });
    await waitFor((): void => {
      expect([...store.values()].some((value: string): boolean => value.includes('flowchart LR'))).toBe(true);
    }, { timeout: 2200 });
  }, 30000);

  it('sorts cards in a single column and shows a recurring event the next day', async (): Promise<void> => {
    const store: Map<string, string> = installMockIpcBridge();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Kanban' }));
    const add: HTMLElement = screen.getAllByRole('button', { name: /Add Card/i })[0]!;
    fireEvent.click(add);
    fireEvent.change(screen.getByPlaceholderText('Task title…'), { target: { value: 'Zebra' } });
    fireEvent.click(add);
    const tasks: HTMLElement[] = screen.getAllByPlaceholderText('Task title…');
    fireEvent.change(tasks[1]!, { target: { value: 'Alpha' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort cards in To Do' }), { target: { value: 'title' } });
    expect(screen.getAllByPlaceholderText('Task title…')[0]).toHaveValue('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Event' }));
    fireEvent.change(screen.getByPlaceholderText('Event title…'), { target: { value: 'Standup' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Repeat' }), { target: { value: 'daily' } });
    fireEvent.click(screen.getByRole('button', { name: /^day$/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.getByPlaceholderText('Event title…')).toHaveValue('Standup');
    await waitFor((): void => {
      expect([...store.values()].some((value: string): boolean => value.includes('"recurrence": "daily"'))).toBe(true);
      const kanban: string | undefined = [...store.entries()].find(([name]: [string, string]): boolean => name.endsWith('.fmkanban.json'))?.[1];
      expect(kanban?.indexOf('Alpha')).toBeLessThan(kanban?.indexOf('Zebra') ?? 0);
    }, { timeout: 2200 });
  }, 30000);

  it('transforms pasted text locally using the Converter controls', (): void => {
    installMockIpcBridge();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Converter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Text Transform' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Source text' }), { target: { value: 'Élan\nCafe\nÉlan' } });
    expect(screen.getByRole('textbox', { name: 'Transformed text' })).toHaveValue('ÉLAN\nCAFE\nÉLAN');
    fireEvent.change(screen.getByRole('combobox', { name: 'Text operation' }), { target: { value: 'dedupe' } });
    expect(screen.getByRole('textbox', { name: 'Transformed text' })).toHaveValue('Élan\nCafe');
  });
});

it('inserts an editable page break, places the selection after it, and persists the semantic marker', async (): Promise<void> => {
  const store: Map<string, string> = installMockIpcBridge();
  const { container } = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Docs' }));
  const editor: HTMLElement | null = container.querySelector('.tiptap.ProseMirror');
  if (!editor) throw new Error('Docs editor did not mount');
  editor.focus();
  fireEvent.click(screen.getByRole('button', { name: 'Insert Page Break' }));
  const pageBreak: Element | null = editor.querySelector('hr[data-page-break="true"]');
  expect(pageBreak?.nextElementSibling?.tagName).toBe('P');
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  await waitFor((): void => {
    const file: string | undefined = [...store.entries()].find(([name]: [string, string]): boolean => name.endsWith('.fmdoc.json'))?.[1];
    expect(file).toContain('data-page-break=\\"true\\"');
  }, { timeout: 3000 });
}, 30000);

it('removes duplicate Sheet rows and preserves the data in the first matching row', (): void => {
  installMockIpcBridge();
  render(<SheetsWorkspace />);
  const cell = (reference: string): HTMLElement => screen.getByLabelText(`Cell ${reference}`);
  fireEvent.change(cell('A1'), { target: { value: 'Header' } });
  fireEvent.change(cell('A2'), { target: { value: 'Duplicate' } });
  fireEvent.change(cell('B2'), { target: { value: 'First' } });
  fireEvent.change(cell('A3'), { target: { value: 'Duplicate' } });
  fireEvent.change(cell('B3'), { target: { value: 'Second' } });
  fireEvent.change(cell('A4'), { target: { value: 'Unique' } });
  fireEvent.mouseDown(cell('A2'));
  fireEvent.click(screen.getByRole('button', { name: 'Remove duplicates' }));
  expect(cell('A3')).toHaveValue('Unique');
  expect(cell('B2')).toHaveValue('First');
  expect(cell('B3')).toHaveValue('');
}, 30000);

it('pastes a copied bold Sheet cell with its formatting', (): void => {
  installMockIpcBridge();
  render(<SheetsWorkspace />);
  const source: HTMLElement = screen.getByLabelText('Cell A1');
  const target: HTMLElement = screen.getByLabelText('Cell B1');
  fireEvent.change(source, { target: { value: 'Bold cell' } });
  fireEvent.mouseDown(source);
  fireEvent.click(screen.getByRole('button', { name: 'Bold cell' }));
  const data: Map<string, string> = new Map();
  const clipboardData: { setData: (key: string, value: string) => void; getData: (key: string) => string } = {
    setData: (key: string, value: string): void => { data.set(key, value); },
    getData: (key: string): string => data.get(key) ?? '',
  };
  fireEvent.copy(source, { clipboardData });
  fireEvent.paste(target, { clipboardData });
  expect(target).toHaveValue('Bold cell');
  expect(target).toHaveStyle({ fontWeight: '700' });
}, 30000);

it('changes the active slide when scrolling with the slide sidebar hidden', (): void => {
  installMockIpcBridge();
  const { container } = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Slides' }));
  fireEvent.click(screen.getByRole('button', { name: 'New Slide' }));
  fireEvent.click(screen.getByRole('button', { name: 'Toggle slides sidebar' }));
  const viewer: HTMLElement = screen.getByLabelText('Slide canvas');
  const slides: NodeListOf<HTMLElement> = container.querySelectorAll('[data-slide-index]');
  Object.defineProperty(viewer, 'clientHeight', { value: 500 });
  slides.forEach((slide: HTMLElement, index: number): void => {
    Object.defineProperty(slide, 'offsetTop', { value: index * 500 });
    Object.defineProperty(slide, 'offsetHeight', { value: 500 });
  });
  viewer.scrollTop = 0;
  fireEvent.scroll(viewer);
  expect(slides[0]).toHaveAttribute('aria-current', 'true');
  viewer.scrollTop = 500;
  fireEvent.scroll(viewer);
  expect(slides[1]).toHaveAttribute('aria-current', 'true');
}, 30000);

it('autosaves typography to only the active document and restores it on reopening', async (): Promise<void> => {
  const store: Map<string, string> = installMockIpcBridge();
  store.set('first.fmdoc.json', JSON.stringify({ id: 'first', title: 'First', htmlContent: '<p>First</p>', embeddedMedia: [], updatedAt: 1 }));
  store.set('second.fmdoc.json', JSON.stringify({ id: 'second', title: 'Second', htmlContent: '<p>Second</p>', embeddedMedia: [], updatedAt: 1 }));
  const { rerender } = render(<DocsWorkspace key="first" initialFilePath="first.fmdoc.json" />);
  await screen.findByDisplayValue('First');
  fireEvent.click(screen.getByRole('button', { name: 'Font family' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Georgia' })[0]!);
  fireEvent.click(screen.getByRole('button', { name: 'Increase font size' }));
  await waitFor((): void => {
    expect(JSON.parse(store.get('first.fmdoc.json') ?? '{}')).toMatchObject({ typography: { fontFamily: 'Georgia, serif', fontSizePx: 16 } });
  }, { timeout: 3000 });
  rerender(<DocsWorkspace key="second" initialFilePath="second.fmdoc.json" />);
  await screen.findByDisplayValue('Second');
  expect(screen.getByRole('button', { name: 'Font family' })).toHaveTextContent('Arial');
  expect(JSON.parse(store.get('second.fmdoc.json') ?? '{}')).not.toHaveProperty('typography');
  rerender(<DocsWorkspace key="first" initialFilePath="first.fmdoc.json" />);
  await screen.findByDisplayValue('First');
  expect(screen.getByRole('button', { name: 'Font family' })).toHaveTextContent('Georgia');
}, 30000);

it('keeps a blank bold cell attached to its row after sorting Sheets', (): void => {
  installMockIpcBridge();
  render(<SheetsWorkspace />);
  const cell = (reference: string): HTMLElement => screen.getByLabelText(`Cell ${reference}`);
  fireEvent.change(cell('A2'), { target: { value: 'Zulu' } });
  fireEvent.change(cell('A3'), { target: { value: 'Alpha' } });
  fireEvent.mouseDown(cell('B2'));
  fireEvent.click(screen.getByRole('button', { name: 'Bold cell' }));
  fireEvent.mouseDown(cell('A2'));
  fireEvent.click(screen.getByRole('button', { name: 'Freeze Row 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Sort A to Z' }));
  expect(cell('A2')).toHaveValue('Alpha');
  expect(cell('A3')).toHaveValue('Zulu');
  expect(cell('B3')).toHaveValue('');
  expect(cell('B3')).toHaveStyle({ fontWeight: '700' });
}, 30000);

it('shows the selected agenda event’s month and uses it for month navigation', async (): Promise<void> => {
  const store: Map<string, string> = installMockIpcBridge();
  store.set('test.fmcal.json', JSON.stringify({
    id: 'calendar', title: 'Planning', updatedAt: 1,
    events: [{ id: 'event', title: 'Future review', date: '2031-12-31', startTime: '10:00', endTime: '11:00', color: '#123456' }],
  }));
  render(<CalendarWorkspace initialFilePath="test.fmcal.json" />);
  fireEvent.click(screen.getByRole('button', { name: /^agenda$/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Close agenda' }));
  fireEvent.click(await screen.findByRole('button', { name: /Future review/i }));
  expect(screen.getByRole('heading', { name: 'December 2031' })).toBeInTheDocument();
  expect(screen.getByPlaceholderText('Event title…')).toHaveValue('Future review');
  fireEvent.click(screen.getByRole('button', { name: /^month$/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  expect(screen.getByRole('heading', { name: 'January 2032' })).toBeInTheDocument();
});

it('renders OrganizerWorkspace and toggles Always-On state', async (): Promise<void> => {
  installMockIpcBridge();
  render(<OrganizerWorkspace />);
  expect(await screen.findByText('Auto-Organizer Daemon')).toBeInTheDocument();
  const startBtn = await screen.findByRole('button', { name: /Start Always-On/i });
  expect(screen.getByRole('checkbox', { name: /Launch at macOS Login/i })).not.toBeChecked();
  fireEvent.click(startBtn);
  expect(await screen.findByRole('button', { name: /Pause Daemon/i })).toBeInTheDocument();
});

it('opens plain numbered Word paragraphs as editable list items', async (): Promise<void> => {
  installMockIpcBridge();
  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document xmlns:w="urn:test"><w:body><w:p><w:r><w:t>1 Measure extent</w:t></w:r></w:p><w:p><w:r><w:rPr><w:color w:val="1267AC"/></w:rPr><w:t>2 Identify</w:t><w:br/><w:t>tools</w:t></w:r></w:p></w:body></w:document>');
  const bytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
  const { container } = render(<DocsWorkspace initialExternalFile={{ bytes, name: 'Objectives.docx', path: '/tmp/Objectives.docx' }} />);
  await waitFor((): void => {
    expect(container.querySelector('.tiptap ol > li:nth-child(2) span')).toHaveStyle({ color: 'rgb(18, 103, 172)' });
    expect(container.querySelector('.tiptap ol > li:nth-child(2) br')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('.tiptap ol > li'), (li: Element): string | null => li.textContent)).toEqual(['Measure extent', 'Identifytools']);
  });
});

it('preserves the selected date and event draft when reopening the calendar agenda', (): void => {
  render(<CalendarWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: 'Event' }));
  fireEvent.change(screen.getByPlaceholderText('Event title…'), { target: { value: 'Review slides' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close agenda' }));
  expect(screen.queryByPlaceholderText('Event title…')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show agenda' }));
  expect(screen.getByPlaceholderText('Event title…')).toHaveValue('Review slides');
});
