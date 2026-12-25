import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { type Stats } from 'node:fs';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { type FileDialogFilter, type OpenFilePayload, type OpenReaderWindowRequest, type WorkspaceWriteMode } from '../src/shared/ipc';
import { type DocumentKind, type WorkspaceFileEntry } from '../src/shared/models';
import { createAppError, err, ok, type Result, toAppError } from '../src/shared/result';
import { initOrganizerDaemon, shouldKeepRunningInBackground } from './organizer';
import {
  getStudyDbPath,
  getStudyIndexStats,
  indexStudyFolder,
  pickStudyFolder,
  searchStudyIndex,
} from './studySearch';

let mainWindowRef: BrowserWindow | null = null;
const readerWindows: Set<BrowserWindow> = new Set();
let isQuitting = false;
const pendingOpenFiles: string[] = [];

function enqueueExternalOpenFile(filePath: string): void {
  const trimmed: string = filePath.trim();
  if (!trimmed || trimmed.startsWith('-')) return;
  if (mainWindowRef && !mainWindowRef.isDestroyed() && !mainWindowRef.webContents.isLoading()) {
    if (!mainWindowRef.isVisible()) mainWindowRef.show();
    mainWindowRef.focus();
    mainWindowRef.webContents.send('fileman:openExternalFile', trimmed);
    return;
  }
  if (!pendingOpenFiles.includes(trimmed)) {
    pendingOpenFiles.push(trimmed);
  }
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    if (!mainWindowRef.isVisible()) mainWindowRef.show();
    mainWindowRef.focus();
  }
}

app.on('open-file', (event: Electron.Event, filePath: string): void => {
  event.preventDefault();
  enqueueExternalOpenFile(filePath);
});

const WORKSPACE_FOLDER_NAME: string = 'FilemanDAL';

function bufferToUint8Array(buf: Buffer): Uint8Array {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function getWorkspaceRoot(): string {
  return path.join(app.getPath('home'), 'Documents', WORKSPACE_FOLDER_NAME);
}

function resolveSafeWorkspacePath(relativePath: string): Result<string> {
  const root: string = getWorkspaceRoot();
  const normalized: string = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath: string = path.resolve(root, normalized);
  if (fullPath !== root && !fullPath.startsWith(`${root}${path.sep}`)) {
    return err(createAppError('INVALID_INPUT', 'Path escapes the local workspace directory.'));
  }
  return ok(fullPath);
}

function inferDocumentKind(fileName: string): DocumentKind {
  const lower: string = fileName.toLowerCase();
  if (lower.endsWith('.fmdoc.json')) return 'doc';
  if (lower.endsWith('.fmslide.json')) return 'slides';
  if (lower.endsWith('.fmsheet.json')) return 'sheets';
  if (lower.endsWith('.fmboard.json')) return 'whiteboard';
  if (lower.endsWith('.fmnote.json')) return 'note';
  if (lower.endsWith('.fmkanban.json')) return 'kanban';
  if (lower.endsWith('.fmdiagram.json')) return 'diagram';
  if (lower.endsWith('.fmcal.json')) return 'calendar';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.docx')) return 'docx';
  return 'image';
}

async function ensureWorkspaceExists(): Promise<void> {
  const root: string = getWorkspaceRoot();
  await fs.mkdir(root, { recursive: true });
}

async function writeFileAtomically(targetPath: string, data: string | Uint8Array, mode: WorkspaceWriteMode = 'replace'): Promise<void> {
  const dir: string = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath: string = `${targetPath}.tmp-${randomUUID()}`;
  try {
    await fs.writeFile(tempPath, data, { flag: 'wx' });
    if (mode === 'create') await fs.link(tempPath, targetPath);
    else await fs.rename(tempPath, targetPath);
  } finally {
    await fs.rm(tempPath, { force: true }).catch((error: unknown): void => {
      console.error('Could not remove temporary workspace file.', error);
    });
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('fileman:decodeHeic', async (_event, bytes: Uint8Array): Promise<Result<Uint8Array>> => {
    let dir: string | undefined;
    try {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'filemandal-image-'));
      const input: string = path.join(dir, 'photo.heic');
      const output: string = path.join(dir, 'photo.png');
      await fs.writeFile(input, bytes);
      await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'png', input, '--out', output]);
      return ok(new Uint8Array(await fs.readFile(output)));
    } catch (error: unknown) {
      return err(toAppError(error, 'CONVERSION_FAILED', 'Could not decode this HEIC photo.'));
    } finally {
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
  });
  ipcMain.handle('fileman:recognizePdf', async (_event, bytes: Uint8Array): Promise<Result<Uint8Array>> => {
    let directory: string | undefined;
    try {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'filemandal-ocr-'));
      const input: string = path.join(directory, 'input.pdf');
      const output: string = path.join(directory, 'output.pdf');
      await fs.writeFile(input, bytes);
      await promisify(execFile)('ocrmypdf', ['--skip-text', input, output], {
        env: { ...process.env, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' },
      });
      return ok(new Uint8Array(await fs.readFile(output)));
    } catch (error: unknown) {
      return err(toAppError(error, 'CONVERSION_FAILED', 'OCR failed. Install OCRmyPDF with brew install ocrmypdf and retry.'));
    } finally {
      if (directory) await fs.rm(directory, { recursive: true, force: true });
    }
  });
  ipcMain.handle('fileman:getWorkspaceDir', async (): Promise<Result<string>> => {
    try {
      await ensureWorkspaceExists();
      return ok(getWorkspaceRoot());
    } catch (error: unknown) {
      return err(toAppError(error, 'FILE_READ_FAILED', 'Failed to initialize workspace directory.'));
    }
  });

  ipcMain.handle('fileman:listWorkspaceFiles', async (): Promise<Result<ReadonlyArray<WorkspaceFileEntry>>> => {
    try {
      await ensureWorkspaceExists();
      const root: string = getWorkspaceRoot();
      const entries = await fs.readdir(root, { withFileTypes: true });
      const results: WorkspaceFileEntry[] = [];

      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.') || entry.name.includes('.tmp-')) {
          continue;
        }
        const fullPath: string = path.join(root, entry.name);
        let stat: Stats;
        try {
          stat = await fs.lstat(fullPath);
        } catch (error: unknown) {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
          throw error;
        }
        if (!stat.isFile()) continue;
        results.push({
          id: entry.name,
          name: entry.name,
          path: entry.name,
          kind: inferDocumentKind(entry.name),
          sizeBytes: stat.size,
          updatedAt: stat.mtimeMs,
        });
      }

      results.sort((a: WorkspaceFileEntry, b: WorkspaceFileEntry): number => b.updatedAt - a.updatedAt);
      return ok(results);
    } catch (error: unknown) {
      return err(toAppError(error, 'FILE_READ_FAILED', 'Failed to list workspace files.'));
    }
  });

  ipcMain.handle(
    'fileman:readWorkspaceBinaryFile',
    async (_event: Electron.IpcMainInvokeEvent, relativePath: string): Promise<Result<Uint8Array>> => {
      const resolved: Result<string> = resolveSafeWorkspacePath(relativePath);
      if (!resolved.ok) return resolved;
      try {
        return ok(bufferToUint8Array(await fs.readFile(resolved.value)));
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_READ_FAILED', `Failed to read "${relativePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:readWorkspaceTextFile',
    async (_event: Electron.IpcMainInvokeEvent, relativePath: string): Promise<Result<string>> => {
      const resolved: Result<string> = resolveSafeWorkspacePath(relativePath);
      if (!resolved.ok) return resolved;

      try {
        const content: string = await fs.readFile(resolved.value, 'utf-8');
        return ok(content);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_READ_FAILED', `Failed to read "${relativePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:writeWorkspaceTextFile',
    async (_event: Electron.IpcMainInvokeEvent, relativePath: string, content: string, mode?: WorkspaceWriteMode): Promise<Result<string>> => {
      const resolved: Result<string> = resolveSafeWorkspacePath(relativePath);
      if (!resolved.ok) return resolved;

      try {
        await writeFileAtomically(resolved.value, content, mode);
        return ok(resolved.value);
      } catch (error: unknown) {
        if (mode === 'create' && error instanceof Error && 'code' in error && error.code === 'EEXIST') {
          return err(createAppError('FILE_WRITE_FAILED', `"${relativePath}" already exists. Rename the current file and try again.`));
        }
        return err(toAppError(error, 'FILE_WRITE_FAILED', `Failed to save "${relativePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:writeWorkspaceBinaryFile',
    async (_event: Electron.IpcMainInvokeEvent, relativePath: string, bytes: Uint8Array): Promise<Result<string>> => {
      const resolved: Result<string> = resolveSafeWorkspacePath(relativePath);
      if (!resolved.ok) return resolved;

      try {
        await writeFileAtomically(resolved.value, bytes);
        return ok(resolved.value);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_WRITE_FAILED', `Failed to save binary "${relativePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:deleteWorkspaceFile',
    async (_event: Electron.IpcMainInvokeEvent, relativePath: string): Promise<Result<void>> => {
      const resolved: Result<string> = resolveSafeWorkspacePath(relativePath);
      if (!resolved.ok) return resolved;

      try {
        await fs.unlink(resolved.value);
        return ok(undefined);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_WRITE_FAILED', `Failed to delete "${relativePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:openExternalFileDialog',
    async (
      _event: Electron.IpcMainInvokeEvent,
      filters: ReadonlyArray<FileDialogFilter>,
      allowMultiple: boolean,
    ): Promise<Result<ReadonlyArray<OpenFilePayload>>> => {
      try {
        const properties: Array<'openFile' | 'multiSelections'> = allowMultiple
          ? ['openFile', 'multiSelections']
          : ['openFile'];

        const dialogResult = await dialog.showOpenDialog({
          properties,
          filters: filters.map((f: FileDialogFilter) => ({
            name: f.name,
            extensions: [...f.extensions],
          })),
        });

        if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
          return ok([]);
        }

        const loaded: OpenFilePayload[] = [];
        for (const filePath of dialogResult.filePaths) {
          const buf: Buffer = await fs.readFile(filePath);
          loaded.push({
            path: filePath,
            name: path.basename(filePath),
            bytes: bufferToUint8Array(buf),
          });
        }
        return ok(loaded);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_READ_FAILED', 'Failed to open selected file(s).'));
      }
    },
  );

  ipcMain.handle(
    'fileman:saveExternalFileDialog',
    async (
      _event: Electron.IpcMainInvokeEvent,
      defaultFileName: string,
      filters: ReadonlyArray<FileDialogFilter>,
      bytes: Uint8Array,
    ): Promise<Result<string>> => {
      try {
        const dialogResult = await dialog.showSaveDialog({
          defaultPath: path.join(getWorkspaceRoot(), defaultFileName),
          filters: filters.map((f: FileDialogFilter) => ({
            name: f.name,
            extensions: [...f.extensions],
          })),
        });

        if (dialogResult.canceled || !dialogResult.filePath) {
          return err(createAppError('INVALID_INPUT', 'Save dialog was cancelled.'));
        }

        await writeFileAtomically(dialogResult.filePath, bytes);
        return ok(dialogResult.filePath);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to export file.'));
      }
    },
  );

  ipcMain.handle(
    'fileman:readAbsoluteFile',
    async (_event: Electron.IpcMainInvokeEvent, absolutePath: string): Promise<Result<OpenFilePayload>> => {
      try {
        const buf: Buffer = await fs.readFile(absolutePath);
        return ok({
          path: absolutePath,
          name: path.basename(absolutePath),
          bytes: bufferToUint8Array(buf),
        });
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_READ_FAILED', `Failed to read "${absolutePath}".`));
      }
    },
  );

  ipcMain.handle(
    'fileman:exportHtmlToPdf',
    async (
      _event: Electron.IpcMainInvokeEvent,
      html: string,
      pageSize: 'A4' | 'Letter',
    ): Promise<Result<Uint8Array>> => {
      const printWindow: BrowserWindow = new BrowserWindow({
        show: false,
        webPreferences: {
          sandbox: true,
        },
      });
      try {
        await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const pdfBuffer: Buffer = await printWindow.webContents.printToPDF({
          printBackground: true,
          pageSize,
          margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
        });
        return ok(bufferToUint8Array(pdfBuffer));
      } catch (error: unknown) {
        return err(toAppError(error, 'CONVERSION_FAILED', 'Failed to render pixel-perfect PDF.'));
      } finally {
        printWindow.destroy();
      }
    },
  );

  ipcMain.handle(
    'fileman:openReaderWindow',
    async (_event: Electron.IpcMainInvokeEvent, request: OpenReaderWindowRequest): Promise<Result<void>> => {
      try {
        createReaderWindow(request);
        return ok(undefined);
      } catch (error: unknown) {
        return err(toAppError(error, 'UNKNOWN_ERROR', 'Failed to open reader window.'));
      }
    },
  );
}

function loadAppWindow(win: BrowserWindow, query?: Record<string, string>): void {
  const devUrl: string | undefined = process.env['VITE_DEV_SERVER_URL'];
  const baseDevUrl: string | undefined =
    devUrl ?? (!app.isPackaged && process.env['NODE_ENV'] === 'development' ? 'http://localhost:5173' : undefined);
  if (baseDevUrl) {
    const url: URL = new URL(baseDevUrl);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        url.searchParams.set(key, value);
      }
    }
    void win.loadURL(url.toString());
  } else {
    const indexHtml: string = path.join(__dirname, '../../dist/index.html');
    void win.loadFile(indexHtml, query ? { query } : undefined);
  }
}

function createReaderWindow(request: OpenReaderWindowRequest): BrowserWindow {
  const iconPath: string = path.join(__dirname, '../../assets/icon.png');
  const defaultTitle: string = request.section === 'reader' ? 'filemanDAL Reader' : 'filemanDAL PDF Studio';
  const win: BrowserWindow = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 680,
    minHeight: 520,
    title: request.title ? `${request.title} — ${defaultTitle}` : defaultTitle,
    icon: iconPath,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  readerWindows.add(win);
  win.on('closed', (): void => {
    readerWindows.delete(win);
  });

  const query: Record<string, string> = {
    windowMode: 'reader',
    section: request.section,
  };
  if (request.filePath) query['filePath'] = request.filePath;
  if (request.externalPath) query['externalPath'] = request.externalPath;
  if (request.title) query['title'] = request.title;
  loadAppWindow(win, query);
  return win;
}

function createMainWindow(showOnCreate = true): void {
  const iconPath: string = path.join(__dirname, '../../assets/icon.png');
  const mainWindow: BrowserWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 700,
    show: showOnCreate,
    title: 'filemanDAL',
    icon: iconPath,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindowRef = mainWindow;
  mainWindow.on('close', (e: Electron.Event): void => {
    if (!isQuitting && shouldKeepRunningInBackground()) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', (): void => {
    if (mainWindowRef === mainWindow) {
      mainWindowRef = null;
    }
  });

  loadAppWindow(mainWindow);
}

function buildApplicationMenu(): void {
  const dispatchUndoRedo = async (action: 'undo' | 'redo', target: unknown): Promise<void> => {
    const win: BrowserWindow | null = target instanceof BrowserWindow ? target : BrowserWindow.getFocusedWindow();
    if (!win) return;
    const isNativeEditable: unknown = await win.webContents.executeJavaScript(`
      (() => {
        const el = document.activeElement;
        if (!el || el.closest('[data-fileman-editor]')) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable === true;
      })()
    `);
    if (isNativeEditable === true) {
      if (action === 'undo') win.webContents.undo();
      else win.webContents.redo();
    } else {
      await win.webContents.executeJavaScript(
        `window.dispatchEvent(new CustomEvent('fileman:${action}'))`,
      );
    }
  };

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [{ label: app.name, submenu: [{ role: 'about' as const }, { type: 'separator' as const }, { role: 'hide' as const }, { role: 'quit' as const }] }]
      : []),
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: (_item, target): void => {
            void dispatchUndoRedo('undo', target).catch((error: unknown): void => {
              console.error('Could not undo an edit.', error);
            });
          },
        },
        {
          label: 'Redo',
          accelerator: 'Shift+CmdOrCtrl+Z',
          click: (_item, target): void => {
            void dispatchUndoRedo('redo', target).catch((error: unknown): void => {
              console.error('Could not redo an edit.', error);
            });
          },
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        {
          label: 'New Reader Window',
          accelerator: 'Shift+CmdOrCtrl+R',
          click: (): void => {
            createReaderWindow({ section: 'reader' });
          },
        },
        {
          label: 'New PDF Window',
          accelerator: 'Shift+CmdOrCtrl+P',
          click: (): void => {
            createReaderWindow({ section: 'pdf' });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

void app.whenReady().then((): void => {
  app.setName('filemanDAL');
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setIcon(path.join(__dirname, '../../assets/icon.png'));
  }
  buildApplicationMenu();
  registerIpcHandlers();
  ipcMain.handle('fileman:consumePendingOpenFiles', async (): Promise<Result<ReadonlyArray<string>>> => {
    const drained: string[] = pendingOpenFiles.splice(0, pendingOpenFiles.length);
    return ok(drained);
  });
  ipcMain.handle('fileman:studySearchPickFolder', async () => pickStudyFolder(mainWindowRef));
  ipcMain.handle('fileman:studySearchIndexFolder', async (_event, folderPath: string) =>
    indexStudyFolder(folderPath, getStudyDbPath(getWorkspaceRoot())),
  );
  ipcMain.handle(
    'fileman:studySearchQuery',
    async (_event, query: string, folderTag?: string, limit?: number) =>
      searchStudyIndex(getStudyDbPath(getWorkspaceRoot()), query, folderTag, limit),
  );
  ipcMain.handle('fileman:studySearchGetStats', async () =>
    getStudyIndexStats(getStudyDbPath(getWorkspaceRoot())),
  );
  ipcMain.handle(
    'fileman:convertLegacyDocToHtml',
    async (_event, bytes: Uint8Array, ext: 'doc' | 'rtf'): Promise<Result<string>> => {
      if (process.platform !== 'darwin') {
        return err(createAppError('UNSUPPORTED_FORMAT', 'Legacy .doc/.rtf conversion via textutil requires macOS.'));
      }
      const tmpPath = path.join(os.tmpdir(), `fileman-legacy-${randomUUID()}.${ext}`);
      try {
        await fs.writeFile(tmpPath, bytes);
        const execFileAsync = promisify(execFile);
        const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'html', '-stdout', tmpPath], {
          maxBuffer: 16 * 1024 * 1024,
        });
        const bodyMatch = stdout.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        return ok(bodyMatch ? (bodyMatch[1] ?? stdout) : stdout);
      } catch (error: unknown) {
        return err(toAppError(error, 'CONVERSION_FAILED', `Failed to convert .${ext} file.`));
      } finally {
        await fs.rm(tmpPath, { force: true }).catch(() => {});
      }
    },
  );
  for (const arg of process.argv.slice(1)) {
    if (!arg.startsWith('-') && /\.[a-z0-9]{1,8}$/i.test(arg)) {
      enqueueExternalOpenFile(arg);
    }
  }
  const openedAsHidden: boolean =
    process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAsHidden && pendingOpenFiles.length === 0;
  createMainWindow(!openedAsHidden);
  void initOrganizerDaemon(
    () => {
      if (mainWindowRef) {
        mainWindowRef.show();
        mainWindowRef.focus();
      } else {
        createMainWindow();
      }
    },
    () => {
      isQuitting = true;
      app.quit();
    },
  );

  app.on('before-quit', (): void => {
    isQuitting = true;
  });

  app.on('activate', (): void => {
    if (mainWindowRef) {
      mainWindowRef.show();
      mainWindowRef.focus();
    } else if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', (): void => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
