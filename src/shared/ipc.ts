export type WorkspaceWriteMode = 'replace' | 'create';

import {
  type StudyIndexStats,
  type StudySearchResponse,
} from '../engines/studySearchEngine';
import {
  type OrganizerConfig,
  type OrganizerMoveRecord,
  type OrganizerPlannedMove,
  type OrganizerStatusSnapshot,
  type WorkspaceFileEntry,
} from './models';
import { type Result } from './result';

export interface FileDialogFilter {
  readonly name: string;
  readonly extensions: ReadonlyArray<string>;
}

export interface OpenFilePayload {
  readonly path: string;
  readonly name: string;
  readonly readerPage?: number;
  readonly bytes: Uint8Array;
}

export interface OpenReaderWindowRequest {
  readonly section: 'reader' | 'pdf';
  readonly filePath?: string | null;
  readonly externalPath?: string | null;
  readonly title?: string | null;
}

export interface SaveFilePayload {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface FilemanIpcApi {
  readonly getWorkspaceDir: () => Promise<Result<string>>;
  readonly listWorkspaceFiles: () => Promise<Result<ReadonlyArray<WorkspaceFileEntry>>>;
  readonly readWorkspaceBinaryFile: (relativePath: string) => Promise<Result<Uint8Array>>;
  readonly readWorkspaceTextFile: (relativePath: string) => Promise<Result<string>>;
  readonly writeWorkspaceTextFile: (relativePath: string, content: string, mode?: WorkspaceWriteMode) => Promise<Result<string>>;
  readonly writeWorkspaceBinaryFile: (relativePath: string, bytes: Uint8Array) => Promise<Result<string>>;
  readonly deleteWorkspaceFile: (relativePath: string) => Promise<Result<void>>;
  readonly openExternalFileDialog: (
    filters: ReadonlyArray<FileDialogFilter>,
    allowMultiple: boolean,
  ) => Promise<Result<ReadonlyArray<OpenFilePayload>>>;
  readonly saveExternalFileDialog: (
    defaultFileName: string,
    filters: ReadonlyArray<FileDialogFilter>,
    bytes: Uint8Array,
  ) => Promise<Result<string>>;
  readonly readAbsoluteFile: (absolutePath: string) => Promise<Result<OpenFilePayload>>;
  readonly exportHtmlToPdf: (
    html: string,
    pageSize: 'A4' | 'Letter',
  ) => Promise<Result<Uint8Array>>;
  readonly organizerGetStatus: () => Promise<Result<OrganizerStatusSnapshot>>;
  readonly organizerUpdateConfig: (config: OrganizerConfig) => Promise<Result<OrganizerStatusSnapshot>>;
  readonly organizerPickFolder: () => Promise<Result<string | null>>;
  readonly organizerScanFolder: (
    folderPath: string,
    ignoreGracePeriod?: boolean,
  ) => Promise<Result<ReadonlyArray<OrganizerPlannedMove>>>;
  readonly organizerApplyPlan: (
    moves: ReadonlyArray<OrganizerPlannedMove>,
  ) => Promise<Result<ReadonlyArray<OrganizerMoveRecord>>>;
  readonly organizerUndoLast: () => Promise<Result<number>>;
  readonly consumePendingOpenFiles: () => Promise<Result<ReadonlyArray<string>>>;
  readonly onOpenExternalPath: (listener: (filePath: string) => void) => () => void;
  readonly decodeHeic: (bytes: Uint8Array) => Promise<Result<Uint8Array>>;
  readonly recognizePdf: (bytes: Uint8Array) => Promise<Result<Uint8Array>>;
  readonly convertLegacyDocToHtml: (bytes: Uint8Array, ext: 'doc' | 'rtf') => Promise<Result<string>>;
  readonly openReaderWindow: (request: OpenReaderWindowRequest) => Promise<Result<void>>;
  readonly studySearchPickFolder: () => Promise<Result<string | null>>;
  readonly studySearchIndexFolder: (folderPath: string) => Promise<Result<StudyIndexStats>>;
  readonly studySearchQuery: (
    query: string,
    folderTag?: string,
    limit?: number,
  ) => Promise<Result<StudySearchResponse>>;
  readonly studySearchGetStats: () => Promise<Result<StudyIndexStats>>;
}
