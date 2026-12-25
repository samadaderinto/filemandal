import { type StudyIndexStats, type StudySearchResponse } from '../src/engines/studySearchEngine';
import { type WorkspaceWriteMode } from '../src/shared/ipc';
import { contextBridge, ipcRenderer } from 'electron';
import { type FileDialogFilter, type FilemanIpcApi, type OpenFilePayload, type OpenReaderWindowRequest } from '../src/shared/ipc';
import {
  type OrganizerConfig,
  type OrganizerMoveRecord,
  type OrganizerPlannedMove,
  type OrganizerStatusSnapshot,
  type WorkspaceFileEntry,
} from '../src/shared/models';
import { type Result } from '../src/shared/result';

const api: FilemanIpcApi = {
  getWorkspaceDir: (): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:getWorkspaceDir'),

  listWorkspaceFiles: (): Promise<Result<ReadonlyArray<WorkspaceFileEntry>>> =>
    ipcRenderer.invoke('fileman:listWorkspaceFiles'),

  readWorkspaceBinaryFile: (relativePath: string): Promise<Result<Uint8Array>> =>
    ipcRenderer.invoke('fileman:readWorkspaceBinaryFile', relativePath),

  readWorkspaceTextFile: (relativePath: string): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:readWorkspaceTextFile', relativePath),

  writeWorkspaceTextFile: (relativePath: string, content: string, mode?: WorkspaceWriteMode): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:writeWorkspaceTextFile', relativePath, content, mode),

  writeWorkspaceBinaryFile: (relativePath: string, bytes: Uint8Array): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:writeWorkspaceBinaryFile', relativePath, bytes),

  deleteWorkspaceFile: (relativePath: string): Promise<Result<void>> =>
    ipcRenderer.invoke('fileman:deleteWorkspaceFile', relativePath),

  openExternalFileDialog: (
    filters: ReadonlyArray<FileDialogFilter>,
    allowMultiple: boolean,
  ): Promise<Result<ReadonlyArray<OpenFilePayload>>> =>
    ipcRenderer.invoke('fileman:openExternalFileDialog', filters, allowMultiple),

  saveExternalFileDialog: (
    defaultFileName: string,
    filters: ReadonlyArray<FileDialogFilter>,
    bytes: Uint8Array,
  ): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:saveExternalFileDialog', defaultFileName, filters, bytes),

  readAbsoluteFile: (absolutePath: string): Promise<Result<OpenFilePayload>> =>
    ipcRenderer.invoke('fileman:readAbsoluteFile', absolutePath),

  exportHtmlToPdf: (html: string, pageSize: 'A4' | 'Letter'): Promise<Result<Uint8Array>> =>
    ipcRenderer.invoke('fileman:exportHtmlToPdf', html, pageSize),

  organizerGetStatus: (): Promise<Result<OrganizerStatusSnapshot>> =>
    ipcRenderer.invoke('fileman:organizerGetStatus'),

  organizerUpdateConfig: (config: OrganizerConfig): Promise<Result<OrganizerStatusSnapshot>> =>
    ipcRenderer.invoke('fileman:organizerUpdateConfig', config),

  organizerPickFolder: (): Promise<Result<string | null>> =>
    ipcRenderer.invoke('fileman:organizerPickFolder'),

  organizerScanFolder: (
    folderPath: string,
    ignoreGracePeriod = false,
  ): Promise<Result<ReadonlyArray<OrganizerPlannedMove>>> =>
    ipcRenderer.invoke('fileman:organizerScanFolder', folderPath, ignoreGracePeriod),

  organizerApplyPlan: (
    moves: ReadonlyArray<OrganizerPlannedMove>,
  ): Promise<Result<ReadonlyArray<OrganizerMoveRecord>>> =>
    ipcRenderer.invoke('fileman:organizerApplyPlan', moves),

  organizerUndoLast: (): Promise<Result<number>> =>
    ipcRenderer.invoke('fileman:organizerUndoLast'),

  consumePendingOpenFiles: (): Promise<Result<ReadonlyArray<string>>> =>
    ipcRenderer.invoke('fileman:consumePendingOpenFiles'),

  onOpenExternalPath: (listener: (filePath: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, filePath: string): void => {
      listener(filePath);
    };
    ipcRenderer.on('fileman:openExternalFile', handler);
    return (): void => {
      ipcRenderer.removeListener('fileman:openExternalFile', handler);
    };
  },

  decodeHeic: (bytes: Uint8Array): Promise<Result<Uint8Array>> => ipcRenderer.invoke('fileman:decodeHeic', bytes),
  recognizePdf: (bytes: Uint8Array): Promise<Result<Uint8Array>> => ipcRenderer.invoke('fileman:recognizePdf', bytes),
  convertLegacyDocToHtml: (bytes: Uint8Array, ext: 'doc' | 'rtf'): Promise<Result<string>> =>
    ipcRenderer.invoke('fileman:convertLegacyDocToHtml', bytes, ext),

  openReaderWindow: (request: OpenReaderWindowRequest): Promise<Result<void>> =>
    ipcRenderer.invoke('fileman:openReaderWindow', request),

  studySearchPickFolder: (): Promise<Result<string | null>> =>
    ipcRenderer.invoke('fileman:studySearchPickFolder'),

  studySearchIndexFolder: (folderPath: string): Promise<Result<StudyIndexStats>> =>
    ipcRenderer.invoke('fileman:studySearchIndexFolder', folderPath),

  studySearchQuery: (
    query: string,
    folderTag?: string,
    limit?: number,
  ): Promise<Result<StudySearchResponse>> =>
    ipcRenderer.invoke('fileman:studySearchQuery', query, folderTag, limit),

  studySearchGetStats: (): Promise<Result<StudyIndexStats>> =>
    ipcRenderer.invoke('fileman:studySearchGetStats'),
};

contextBridge.exposeInMainWorld('filemanApi', api);
