import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Tray } from 'electron';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildOrganizationPlan,
  DEFAULT_ORGANIZER_RULES,
  type ScannedFileCandidate,
} from '../src/engines/organizerEngine';
import {
  type OrganizerConfig,
  type OrganizerMoveRecord,
  type OrganizerPlannedMove,
  type OrganizerStatusSnapshot,
} from '../src/shared/models';
import { createAppError, err, ok, type Result, toAppError } from '../src/shared/result';

interface PersistedOrganizerState {
  readonly config: OrganizerConfig;
  readonly recentMoves: ReadonlyArray<OrganizerMoveRecord>;
  readonly lastScanAt: number | null;
}

const PROJECT_MARKERS: ReadonlyArray<string> = [
  '.git',
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
];

function createDefaultConfig(): OrganizerConfig {
  const home = os.homedir();
  return {
    alwaysOn: true,
    keepRunningInBackground: true,
    launchAtLogin: true,
    downloadsGraceMinutes: 10,
    watchedFolders: [
      path.join(home, 'Downloads'),
      path.join(home, 'Desktop'),
      path.join(home, 'Documents'),
      path.join(home, 'Pictures'),
      path.join(home, 'Movies'),
      path.join(home, 'Music'),
    ],
    organizedRoot: path.join(home, 'Documents', 'FilemanDAL-Organized'),
    organizeLooseFolders: true,
    rules: DEFAULT_ORGANIZER_RULES,
  };
}

let state: PersistedOrganizerState = {
  config: createDefaultConfig(),
  recentMoves: [],
  lastScanAt: null,
};

let pendingDownloadsCount = 0;
let daemonTimer: NodeJS.Timeout | null = null;
let tray: Tray | null = null;
let isScanning = false;

function getStateFilePath(): string {
  return path.join(app.getPath('userData'), 'organizer-state.json');
}

async function loadState(): Promise<void> {
  try {
    const raw: string = await fs.readFile(getStateFilePath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'config' in parsed) {
      const p = parsed as Partial<PersistedOrganizerState>;
      state = {
        config: { ...createDefaultConfig(), ...(p.config ?? {}) },
        recentMoves: Array.isArray(p.recentMoves) ? p.recentMoves.slice(0, 200) : [],
        lastScanAt: typeof p.lastScanAt === 'number' ? p.lastScanAt : null,
      };
    }
  } catch {
    // First run: keep default config
  }
}

async function saveState(): Promise<void> {
  try {
    await fs.mkdir(path.dirname(getStateFilePath()), { recursive: true });
    await fs.writeFile(getStateFilePath(), JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Ignore persistence errors in non-writable environments
  }
}

async function isCodeProjectDirectory(dirPath: string): Promise<boolean> {
  for (const marker of PROJECT_MARKERS) {
    try {
      await fs.access(path.join(dirPath, marker));
      return true;
    } catch {
      // marker not present
    }
  }
  return false;
}

async function moveFileSafely(fromPath: string, toPath: string): Promise<void> {
  await fs.mkdir(path.dirname(toPath), { recursive: true });
  try {
    await fs.rename(fromPath, toPath);
  } catch (error: unknown) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'EXDEV') {
      const st = await fs.lstat(fromPath);
      if (st.isDirectory()) {
        await fs.cp(fromPath, toPath, { recursive: true });
        await fs.rm(fromPath, { recursive: true, force: true });
      } else {
        await fs.copyFile(fromPath, toPath);
        await fs.unlink(fromPath);
      }
    } else {
      throw error;
    }
  }
}

async function collectExistingPathsInRoot(rootDir: string, depth = 0): Promise<Set<string>> {
  const existing = new Set<string>();
  if (depth > 4) return existing;
  try {
    const entries = await fs.readdir(rootDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(rootDir, entry.name);
      existing.add(fullPath);
      if (entry.isDirectory()) {
        const nested = await collectExistingPathsInRoot(fullPath, depth + 1);
        for (const p of nested) {
          existing.add(p);
        }
      }
    }
  } catch {
    // organizedRoot may not exist yet
  }
  return existing;
}

export async function scanFolder(
  folderPath: string,
  ignoreGracePeriod = false,
): Promise<Result<ReadonlyArray<OrganizerPlannedMove>>> {
  try {
    const resolved = path.resolve(folderPath);
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    const isDownloads = path.basename(resolved).toLowerCase() === 'downloads';
    const candidates: ScannedFileCandidate[] = [];
    let pendingDl = 0;
    const now = Date.now();
    const graceMs = Math.max(0, state.config.downloadsGraceMinutes) * 60_000;

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(resolved, entry.name);
      try {
        const st = await fs.lstat(fullPath);
        if (st.isSymbolicLink()) continue;
        const isDir = entry.isDirectory();
        const isCodeProj = isDir ? await isCodeProjectDirectory(fullPath) : false;
        if (isDownloads && !isDir && now - st.mtimeMs < graceMs) {
          pendingDl += 1;
        }
        candidates.push({
          sourcePath: fullPath,
          fileName: entry.name,
          isDirectory: isDir,
          isCodeProjectDir: isCodeProj,
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          isDownloadsFolder: isDownloads,
        });
      } catch {
        // Skip unreadable entries
      }
    }

    if (isDownloads) {
      pendingDownloadsCount = pendingDl;
    }

    const existingDest = await collectExistingPathsInRoot(state.config.organizedRoot);
    const plan = buildOrganizationPlan(candidates, state.config, now, existingDest, ignoreGracePeriod);
    return ok(plan);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_READ_FAILED', `Failed to scan folder "${folderPath}".`));
  }
}

export async function applyPlannedMoves(
  moves: ReadonlyArray<OrganizerPlannedMove>,
): Promise<Result<ReadonlyArray<OrganizerMoveRecord>>> {
  try {
    const batchId = `batch-${Date.now()}`;
    const movedRecords: OrganizerMoveRecord[] = [];
    for (const m of moves) {
      try {
        await moveFileSafely(m.sourcePath, m.destinationPath);
        movedRecords.push({
          id: `mv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          batchId,
          fileName: m.fileName,
          fromPath: m.sourcePath,
          toPath: m.destinationPath,
          category: m.category,
          movedAt: Date.now(),
        });
      } catch {
        // Continue moving remaining files if one is locked
      }
    }
    if (movedRecords.length > 0) {
      state = {
        ...state,
        recentMoves: [...movedRecords, ...state.recentMoves].slice(0, 200),
      };
      await saveState();
    }
    return ok(movedRecords);
  } catch (error: unknown) {
    return err(toAppError(error, 'FILE_WRITE_FAILED', 'Failed to apply organization moves.'));
  }
}

async function runBackgroundCycle(ignoreGrace = false): Promise<void> {
  if (isScanning) return;
  isScanning = true;
  try {
    for (const folder of state.config.watchedFolders) {
      const planRes = await scanFolder(folder, ignoreGrace);
      if (planRes.ok && planRes.value.length > 0) {
        await applyPlannedMoves(planRes.value);
      }
    }
    state = { ...state, lastScanAt: Date.now() };
    await saveState();
  } finally {
    isScanning = false;
  }
}

function getSnapshot(): OrganizerStatusSnapshot {
  return {
    config: state.config,
    isRunning: state.config.alwaysOn,
    lastScanAt: state.lastScanAt,
    pendingDownloadsCount,
    recentMoves: state.recentMoves,
  };
}

function updateTrayMenu(onShowWindow: () => void, onQuit: () => void): void {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Open filemanDAL', click: onShowWindow },
    { type: 'separator' },
    {
      label: state.config.alwaysOn ? 'Auto-Organizer: Always On ✓' : 'Auto-Organizer: Paused',
      click: () => {
        state = {
          ...state,
          config: { ...state.config, alwaysOn: !state.config.alwaysOn },
        };
        void saveState();
        updateTrayMenu(onShowWindow, onQuit);
      },
    },
    {
      label: 'Organize Downloads Now',
      click: () => {
        void runBackgroundCycle(true);
      },
    },
    { type: 'separator' },
    { label: 'Quit filemanDAL', click: onQuit },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(
    state.config.alwaysOn
      ? 'filemanDAL Auto-Organizer (Always On)'
      : 'filemanDAL Auto-Organizer (Paused)',
  );
}

export function shouldKeepRunningInBackground(): boolean {
  return state.config.alwaysOn && state.config.keepRunningInBackground;
}

export async function initOrganizerDaemon(
  onShowWindow: () => void,
  onQuit: () => void,
): Promise<void> {
  await loadState();
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({
        openAtLogin: state.config.launchAtLogin,
        openAsHidden: true,
      });
    } catch {
      // Ignore on unsupported environments
    }
  }

  const iconPath = path.join(__dirname, '../../assets/icon.png');
  try {
    const img = nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.on('click', onShowWindow);
    updateTrayMenu(onShowWindow, onQuit);
  } catch {
    // Tray creation optional in headless test runs
  }

  const disableDaemon: boolean = process.env['FILEMAN_DISABLE_ORGANIZER_DAEMON'] === '1';
  if (!disableDaemon) {
    if (daemonTimer) clearInterval(daemonTimer);
    daemonTimer = setInterval(() => {
      if (state.config.alwaysOn) {
        void runBackgroundCycle(false);
      }
    }, 30_000);

    if (state.config.alwaysOn) {
      void runBackgroundCycle(false);
    }
  }

  ipcMain.handle('fileman:organizerGetStatus', async (): Promise<Result<OrganizerStatusSnapshot>> => {
    return ok(getSnapshot());
  });

  ipcMain.handle(
    'fileman:organizerUpdateConfig',
    async (_event, nextConfig: OrganizerConfig): Promise<Result<OrganizerStatusSnapshot>> => {
      state = { ...state, config: nextConfig };
      if (app.isPackaged) {
        try {
          app.setLoginItemSettings({
            openAtLogin: nextConfig.launchAtLogin,
            openAsHidden: true,
          });
        } catch {
          // Ignore on unsupported dev environments
        }
      }
      await saveState();
      updateTrayMenu(onShowWindow, onQuit);
      return ok(getSnapshot());
    },
  );

  ipcMain.handle('fileman:organizerPickFolder', async (): Promise<Result<string | null>> => {
    const win = BrowserWindow.getFocusedWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return ok(null);
    return ok(res.filePaths[0] ?? null);
  });

  ipcMain.handle(
    'fileman:organizerScanFolder',
    async (_event, folderPath: string, ignoreGrace = false): Promise<Result<ReadonlyArray<OrganizerPlannedMove>>> => {
      return scanFolder(folderPath, ignoreGrace);
    },
  );

  ipcMain.handle(
    'fileman:organizerApplyPlan',
    async (_event, moves: ReadonlyArray<OrganizerPlannedMove>): Promise<Result<ReadonlyArray<OrganizerMoveRecord>>> => {
      return applyPlannedMoves(moves);
    },
  );

  ipcMain.handle('fileman:organizerUndoLast', async (): Promise<Result<number>> => {
    const latest = state.recentMoves[0];
    if (!latest) return ok(0);
    const targetBatch = latest.batchId;
    const batchItems = state.recentMoves.filter((m) => m.batchId === targetBatch);
    let restored = 0;
    for (const item of batchItems) {
      try {
        await moveFileSafely(item.toPath, item.fromPath);
        restored += 1;
      } catch {
        // Skip if file already moved/deleted by user
      }
    }
    state = {
      ...state,
      recentMoves: state.recentMoves.filter((m) => m.batchId !== targetBatch),
    };
    await saveState();
    return restored > 0
      ? ok(restored)
      : err(createAppError('FILE_WRITE_FAILED', 'Could not restore files from last batch.'));
  });
}
