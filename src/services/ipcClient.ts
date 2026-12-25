import { ORGANIZER_STARTUP_DEFAULTS } from '../engines/organizerEngine';
import { type StudyIndexStats, type StudySearchResponse } from '../engines/studySearchEngine';
import { htmlToSimplePdf } from '../engines/pdfEngine';
import { type FileDialogFilter, type FilemanIpcApi, type OpenFilePayload, type OpenReaderWindowRequest, type WorkspaceWriteMode } from '../shared/ipc';
import {
  type DocumentKind,
  type OrganizerConfig,
  type OrganizerMoveRecord,
  type OrganizerPlannedMove,
  type OrganizerStatusSnapshot,
  type WorkspaceFileEntry,
} from '../shared/models';
import { createAppError, err, ok, toAppError, type Result } from '../shared/result';

declare global {
  interface Window {
    filemanApi?: FilemanIpcApi;
  }
}

const STORAGE_PREFIX: string = 'filemandal_ws:';

function inferKind(name: string): DocumentKind {
  const lower: string = name.toLowerCase();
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

function createBrowserFallbackApi(): FilemanIpcApi {
  return {
    getWorkspaceDir: async (): Promise<Result<string>> => ok('browser-local://FilemanDAL'),

    listWorkspaceFiles: async (): Promise<Result<ReadonlyArray<WorkspaceFileEntry>>> => {
      const items: WorkspaceFileEntry[] = [];
      for (let i: number = 0; i < localStorage.length; i += 1) {
        const key: string | null = localStorage.key(i);
        if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
        const name: string = key.slice(STORAGE_PREFIX.length);
        const value: string = localStorage.getItem(key) ?? '';
        items.push({
          id: name,
          name,
          path: name,
          kind: inferKind(name),
          sizeBytes: value.length,
          updatedAt: Date.now(),
        });
      }
      return ok(items);
    },

    readWorkspaceBinaryFile: async (relativePath: string): Promise<Result<Uint8Array>> => {
      const value: string | null = localStorage.getItem(`${STORAGE_PREFIX}${relativePath}`);
      if (value === null) return err(createAppError('FILE_NOT_FOUND', `File "${relativePath}" not found.`));
      if (/\.(?:json|md|txt|svg|csv|ics|html|tsv)$/i.test(relativePath) && !value.startsWith('\u0000base64:')) {
        return ok(new TextEncoder().encode(value));
      }
      try {
        return ok(Uint8Array.from(atob(value.startsWith('\u0000base64:') ? value.slice(8) : value), (character: string): number => character.charCodeAt(0)));
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_READ_FAILED', `Could not read "${relativePath}".`));
      }
    },

    readWorkspaceTextFile: async (relativePath: string): Promise<Result<string>> => {
      const value: string | null = localStorage.getItem(`${STORAGE_PREFIX}${relativePath}`);
      if (value === null) {
        return err(createAppError('FILE_NOT_FOUND', `File "${relativePath}" not found.`));
      }
      return ok(value);
    },

    writeWorkspaceTextFile: async (relativePath: string, content: string, mode?: WorkspaceWriteMode): Promise<Result<string>> => {
      const key: string = `${STORAGE_PREFIX}${relativePath}`;
      try {
        if (mode === 'create' && localStorage.getItem(key) !== null) {
          return err(createAppError('FILE_WRITE_FAILED', `"${relativePath}" already exists. Rename the current file and try again.`));
        }
        localStorage.setItem(key, content);
        return ok(relativePath);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_WRITE_FAILED', 'Could not save workspace file.'));
      }
    },

    writeWorkspaceBinaryFile: async (relativePath: string, bytes: Uint8Array): Promise<Result<string>> => {
      try {
        const chunks: string[] = [];
        for (let offset: number = 0; offset < bytes.length; offset += 8192) {
          chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
        }
        localStorage.setItem(`${STORAGE_PREFIX}${relativePath}`, '\u0000base64:' + btoa(chunks.join('')));
        return ok(relativePath);
      } catch (error: unknown) {
        return err(toAppError(error, 'FILE_WRITE_FAILED', 'Could not save workspace file.'));
      }
    },

    deleteWorkspaceFile: async (relativePath: string): Promise<Result<void>> => {
      localStorage.removeItem(`${STORAGE_PREFIX}${relativePath}`);
      return ok(undefined);
    },

    openExternalFileDialog: async (
      filters: ReadonlyArray<FileDialogFilter>,
      allowMultiple: boolean,
    ): Promise<Result<ReadonlyArray<OpenFilePayload>>> => {
      return new Promise<Result<ReadonlyArray<OpenFilePayload>>>((resolve) => {
        const input: HTMLInputElement = document.createElement('input');
        input.type = 'file';
        input.multiple = allowMultiple;
        const acceptExts: string = filters
          .flatMap((f: FileDialogFilter) => f.extensions.map((ext: string) => `.${ext}`))
          .join(',');
        if (acceptExts.length > 0) {
          input.accept = acceptExts;
        }
        input.onchange = async (): Promise<void> => {
          const files: FileList | null = input.files;
          if (!files || files.length === 0) {
            resolve(ok([]));
            return;
          }
          const payloads: OpenFilePayload[] = [];
          for (let i: number = 0; i < files.length; i += 1) {
            const file: File | undefined = files.item(i) ?? undefined;
            if (!file) continue;
            const buffer: ArrayBuffer = await file.arrayBuffer();
            payloads.push({
              path: file.name,
              name: file.name,
              bytes: new Uint8Array(buffer),
            });
          }
          resolve(ok(payloads));
        };
        input.click();
      });
    },

    saveExternalFileDialog: async (
      defaultFileName: string,
      _filters: ReadonlyArray<FileDialogFilter>,
      bytes: Uint8Array,
    ): Promise<Result<string>> => {
      const iosBridge = (window as unknown as {
        readonly webkit?: {
          readonly messageHandlers?: {
            readonly filemanIos?: { readonly postMessage: (msg: unknown) => void };
          };
        };
      }).webkit?.messageHandlers?.filemanIos;
      if (iosBridge) {
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        iosBridge.postMessage({ action: 'shareFile', name: defaultFileName, base64: btoa(binary) });
        return ok(defaultFileName);
      }
      const blob: Blob = new Blob([bytes.slice()]);
      const url: string = URL.createObjectURL(blob);
      const anchor: HTMLAnchorElement = document.createElement('a');
      anchor.href = url;
      anchor.download = defaultFileName;
      anchor.click();
      URL.revokeObjectURL(url);
      return ok(defaultFileName);
    },

    readAbsoluteFile: async (absolutePath: string): Promise<Result<OpenFilePayload>> => {
      return err(
        createAppError('IPC_UNAVAILABLE', `Cannot read absolute path "${absolutePath}" outside Electron.`),
      );
    },

    exportHtmlToPdf: async (html: string): Promise<Result<Uint8Array>> => {
      return htmlToSimplePdf('Document', html);
    },

    organizerGetStatus: async (): Promise<Result<OrganizerStatusSnapshot>> =>
      ok({
        config: {
          ...ORGANIZER_STARTUP_DEFAULTS,
          downloadsGraceMinutes: 10,
          watchedFolders: [],
          organizedRoot: '~/Documents/FilemanDAL-Organized',
          organizeLooseFolders: false,
          rules: [],
        },
        isRunning: false,
        lastScanAt: null,
        pendingDownloadsCount: 0,
        recentMoves: [],
      }),

    organizerUpdateConfig: async (config: OrganizerConfig): Promise<Result<OrganizerStatusSnapshot>> =>
      ok({
        config,
        isRunning: config.alwaysOn,
        lastScanAt: Date.now(),
        pendingDownloadsCount: 0,
        recentMoves: [],
      }),

    organizerPickFolder: async (): Promise<Result<string | null>> => ok(null),

    organizerScanFolder: async (): Promise<Result<ReadonlyArray<OrganizerPlannedMove>>> => ok([]),

    organizerApplyPlan: async (): Promise<Result<ReadonlyArray<OrganizerMoveRecord>>> => ok([]),

    organizerUndoLast: async (): Promise<Result<number>> => ok(0),

    consumePendingOpenFiles: async (): Promise<Result<ReadonlyArray<string>>> => ok([]),

    onOpenExternalPath: (): (() => void) => (): void => {},

    decodeHeic: async (bytes: Uint8Array): Promise<Result<Uint8Array>> => {
      const url: string = URL.createObjectURL(new Blob([bytes.slice()], { type: 'image/heic' }));
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas: HTMLCanvasElement = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) return err(createAppError('CONVERSION_FAILED', 'Image decoding unavailable.'));
        context.drawImage(img, 0, 0);
        const blob = await new Promise<Blob | null>((resolve): void => canvas.toBlob(resolve, 'image/png'));
        return blob ? ok(new Uint8Array(await blob.arrayBuffer())) : err(createAppError('CONVERSION_FAILED', 'PNG conversion failed.'));
      } catch (error: unknown) {
        return err(toAppError(error, 'CONVERSION_FAILED', 'This device could not decode the HEIC photo.'));
      } finally { URL.revokeObjectURL(url); }
    },
    recognizePdf: async (): Promise<Result<Uint8Array>> => err(createAppError('CONVERSION_FAILED', 'OCR requires the desktop app.')),
    convertLegacyDocToHtml: async (): Promise<Result<string>> =>
      err(createAppError('IPC_UNAVAILABLE', 'Legacy .doc conversion requires the desktop app.')),

    openReaderWindow: async (request: OpenReaderWindowRequest): Promise<Result<void>> => {
      if (typeof window === 'undefined' || typeof window.open !== 'function') {
        return err(createAppError('IPC_UNAVAILABLE', 'Opening a separate window requires the desktop app.'));
      }
      const params: URLSearchParams = new URLSearchParams({
        windowMode: 'reader',
        section: request.section,
      });
      if (request.filePath) params.set('filePath', request.filePath);
      if (request.externalPath) params.set('externalPath', request.externalPath);
      if (request.title) params.set('title', request.title);
      window.open(`${window.location.pathname}?${params.toString()}`, '_blank', 'noopener,noreferrer');
      return ok(undefined);
    },

    studySearchPickFolder: async (): Promise<Result<string | null>> => ok(null),

    studySearchIndexFolder: async (): Promise<Result<StudyIndexStats>> =>
      err(createAppError('IPC_UNAVAILABLE', 'Python + SQLite FTS5 indexing requires the desktop app.')),

    studySearchQuery: async (query: string): Promise<Result<StudySearchResponse>> =>
      ok({ query, results: [] }),

    studySearchGetStats: async (): Promise<Result<StudyIndexStats>> =>
      ok({
        indexedDocs: 0,
        totalPages: 0,
        folderTags: [],
        dbPath: '',
        rootDir: '',
        lastIndexedAt: null,
      }),
  };
}

const fallbackApi: FilemanIpcApi = createBrowserFallbackApi();

export function getFilemanApi(): FilemanIpcApi {
  return window.filemanApi ?? fallbackApi;
}
