import { app, dialog, type BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  type StudyIndexStats,
  type StudySearchResponse,
  type StudySearchResult,
} from '../src/engines/studySearchEngine';
import { createAppError, err, ok, toAppError, type Result } from '../src/shared/result';

interface DiffFileEntry {
  readonly path: string;
  readonly name: string;
  readonly folderTag: string;
  readonly mtimeMs: number;
  readonly size: number;
}

interface DiffResponse {
  readonly ok: boolean;
  readonly rootDir: string;
  readonly changed: ReadonlyArray<DiffFileEntry>;
  readonly removed: ReadonlyArray<string>;
  readonly unchangedCount: number;
}

interface ExtractedPage {
  readonly pageNumber: number;
  readonly text: string;
}

export function getStudyDbPath(workspaceDir: string): string {
  return path.join(workspaceDir, '.filemandal_study_index.sqlite');
}

function resolvePythonExecutable(): string {
  const candidates: ReadonlyArray<string> = [
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    '/usr/bin/python3',
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return 'python3';
}

function resolveStudyScriptPath(): string {
  const appPath: string = app.getAppPath();
  const unpackedFromAppPath: string = appPath.includes(`${path.sep}app.asar`)
    ? path.join(appPath.replace(`${path.sep}app.asar`, `${path.sep}app.asar.unpacked`), 'python', 'study_indexer.py')
    : path.join(appPath, 'python', 'study_indexer.py');

  const candidates: ReadonlyArray<string> = [
    path.join(process.resourcesPath, 'app.asar.unpacked', 'python', 'study_indexer.py'),
    path.join(process.resourcesPath, 'python', 'study_indexer.py'),
    unpackedFromAppPath,
    path.join(__dirname, '..', '..', 'python', 'study_indexer.py'),
  ];
  for (const candidate of candidates) {
    if (!candidate.includes(`${path.sep}app.asar${path.sep}`) && existsSync(candidate)) {
      return candidate;
    }
  }
  return unpackedFromAppPath;
}

function runPythonStudyCommand<T>(
  args: ReadonlyArray<string>,
  stdinPayload?: unknown,
): Promise<Result<T>> {
  return new Promise((resolve) => {
    const scriptPath: string = resolveStudyScriptPath();
    if (!existsSync(scriptPath)) {
      resolve(
        err(
          createAppError(
            'FILE_NOT_FOUND',
            `Python indexer script not found at ${scriptPath}.`,
          ),
        ),
      );
      return;
    }

    const child = spawn(resolvePythonExecutable(), [scriptPath, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (error: Error) => {
      resolve(
        err(
          toAppError(
            error,
            'CONVERSION_FAILED',
            'Failed to start python3 for Study Search indexing.',
          ),
        ),
      );
    });

    child.on('close', (code: number | null) => {
      const stdoutStr: string = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderrStr: string = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (!stdoutStr) {
        resolve(
          err(
            createAppError(
              'CONVERSION_FAILED',
              stderrStr || `Python indexer exited with code ${String(code)}.`,
            ),
          ),
        );
        return;
      }
      try {
        const parsed: unknown = JSON.parse(stdoutStr);
        if (
          typeof parsed === 'object' &&
          parsed !== null &&
          'ok' in parsed &&
          (parsed as { ok?: unknown }).ok === false
        ) {
          const msg: unknown = (parsed as { error?: unknown }).error;
          resolve(
            err(
              createAppError(
                'CONVERSION_FAILED',
                typeof msg === 'string' ? msg : 'Study Search indexer error.',
              ),
            ),
          );
          return;
        }
        resolve(ok(parsed as T));
      } catch (parseErr: unknown) {
        resolve(
          err(
            toAppError(
              parseErr,
              'CONVERSION_FAILED',
              stderrStr || `Invalid JSON from Python indexer: ${stdoutStr.slice(0, 200)}`,
            ),
          ),
        );
      }
    });

    if (stdinPayload !== undefined) {
      child.stdin.write(JSON.stringify(stdinPayload));
    }
    child.stdin.end();
  });
}

async function extractPdfPagesWithPdfJs(pdfPath: string): Promise<ReadonlyArray<ExtractedPage>> {
  try {
    const fileBuf: Buffer = await fs.readFile(pdfPath);
    const bytes: Uint8Array = new Uint8Array(
      fileBuf.buffer,
      fileBuf.byteOffset,
      fileBuf.byteLength,
    );
    const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as {
      getDocument: (src: Record<string, unknown>) => {
        promise: Promise<{
          numPages: number;
          getPage: (n: number) => Promise<{
            getTextContent: () => Promise<{ items: ReadonlyArray<{ str?: string }> }>;
          }>;
          destroy: () => Promise<void>;
        }>;
      };
    };
    const loadingTask = pdfjs.getDocument({
      data: bytes,
      disableWorker: true,
      verbosity: 0,
    });
    const doc = await loadingTask.promise;
    const pages: ExtractedPage[] = [];
    for (let pageNum: number = 1; pageNum <= doc.numPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const text: string = content.items
        .map((item) => (typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pages.push({ pageNumber: pageNum, text });
    }
    await doc.destroy();
    return pages.length > 0 ? pages : [{ pageNumber: 1, text: '' }];
  } catch {
    return [];
  }
}

export async function pickStudyFolder(
  ownerWindow: BrowserWindow | null,
): Promise<Result<string | null>> {
  try {
    const options: Electron.OpenDialogOptions = {
      title: 'Select Books / Study Folder',
      properties: ['openDirectory', 'createDirectory'],
    };
    const result: Electron.OpenDialogReturnValue = ownerWindow
      ? await dialog.showOpenDialog(ownerWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return ok(null);
    }
    return ok(result.filePaths[0] ?? null);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_READ_FAILED', 'Could not select folder.'));
  }
}

export async function indexStudyFolder(
  rootDir: string,
  dbPath: string,
): Promise<Result<StudyIndexStats>> {
  const trimmedRoot: string = rootDir.trim();
  if (!trimmedRoot) {
    return err(createAppError('INVALID_INPUT', 'Please select a books folder to index.'));
  }

  const diffRes: Result<DiffResponse> = await runPythonStudyCommand<DiffResponse>([
    'diff',
    '--db',
    dbPath,
    '--root',
    trimmedRoot,
  ]);
  if (!diffRes.ok) {
    return diffRes;
  }

  const changedFiles: Array<DiffFileEntry & { readonly pages: ReadonlyArray<ExtractedPage> }> = [];
  const fallbackFiles: string[] = [];

  for (const item of diffRes.value.changed) {
    const pages: ReadonlyArray<ExtractedPage> = await extractPdfPagesWithPdfJs(item.path);
    if (pages.length > 0) {
      changedFiles.push({ ...item, pages });
    } else {
      fallbackFiles.push(item.path);
    }
  }

  // Upsert all pdfjs-extracted pages into Python SQLite FTS5
  const upsertRes: Result<StudyIndexStats> = await runPythonStudyCommand<StudyIndexStats>(
    ['upsert-pages', '--db', dbPath],
    {
      rootDir: diffRes.value.rootDir,
      files: changedFiles,
      removed: diffRes.value.removed,
    },
  );
  if (!upsertRes.ok) {
    return upsertRes;
  }

  // If any PDFs failed pdfjs extraction, let Python's standalone extractor attempt them
  if (fallbackFiles.length > 0) {
    const pyRes: Result<StudyIndexStats> = await runPythonStudyCommand<StudyIndexStats>([
      'index',
      '--db',
      dbPath,
      '--root',
      trimmedRoot,
    ]);
    if (pyRes.ok) {
      return ok({
        ...pyRes.value,
        unchangedDocs: diffRes.value.unchangedCount,
      });
    }
  }

  return ok({
    ...upsertRes.value,
    unchangedDocs: diffRes.value.unchangedCount,
  });
}

export async function searchStudyIndex(
  dbPath: string,
  query: string,
  folderTag?: string,
  limit = 40,
): Promise<Result<StudySearchResponse>> {
  const args: string[] = [
    'search',
    '--db',
    dbPath,
    '--query',
    query,
    '--limit',
    String(limit),
  ];
  if (folderTag && folderTag !== 'ALL') {
    args.push('--folder', folderTag);
  }
  const res = await runPythonStudyCommand<{
    readonly ok: boolean;
    readonly query: string;
    readonly results: ReadonlyArray<StudySearchResult>;
  }>(args);
  if (!res.ok) {
    return res;
  }
  return ok({
    query: res.value.query,
    results: res.value.results,
  });
}

export async function getStudyIndexStats(dbPath: string): Promise<Result<StudyIndexStats>> {
  return runPythonStudyCommand<StudyIndexStats>(['stats', '--db', dbPath]);
}
