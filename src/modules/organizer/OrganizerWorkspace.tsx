import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FolderInput,
  FolderPlus,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { getFilemanApi } from '../../services/ipcClient';
import {
  type OrganizerConfig,
  type OrganizerPlannedMove,
  type OrganizerStatusSnapshot,
} from '../../shared/models';

export const OrganizerWorkspace: React.FC = () => {
  const [snapshot, setSnapshot] = useState<OrganizerStatusSnapshot | null>(null);
  const [plannedMoves, setPlannedMoves] = useState<ReadonlyArray<OrganizerPlannedMove>>([]);
  const [scanTarget, setScanTarget] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadStatus = useCallback(async (): Promise<void> => {
    const res = await getFilemanApi().organizerGetStatus();
    if (res.ok) {
      setSnapshot(res.value);
      if (!scanTarget && res.value.config.watchedFolders[0]) {
        setScanTarget(res.value.config.watchedFolders[0]);
      }
    } else {
      setNotice(res.error.message);
    }
  }, [scanTarget]);

  useEffect(() => {
    void loadStatus();
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 15_000);
    return (): void => window.clearInterval(timer);
  }, [loadStatus]);

  const updateConfig = async (updater: (prev: OrganizerConfig) => OrganizerConfig): Promise<void> => {
    if (!snapshot) return;
    const nextConfig = updater(snapshot.config);
    const res = await getFilemanApi().organizerUpdateConfig(nextConfig);
    if (res.ok) {
      setSnapshot(res.value);
    } else {
      setNotice(res.error.message);
    }
  };

  const handleScanFolder = async (folder: string, ignoreGrace: boolean): Promise<void> => {
    if (!folder) return;
    setBusy(true);
    setScanTarget(folder);
    const res = await getFilemanApi().organizerScanFolder(folder, ignoreGrace);
    setBusy(false);
    if (res.ok) {
      setPlannedMoves(res.value);
      setNotice(
        res.value.length === 0
          ? `No files ready to move in "${folder}".`
          : `Previewing ${res.value.length} file(s) ready to organize from "${folder}".`,
      );
    } else {
      setNotice(res.error.message);
    }
  };

  const handleApplyPlan = async (): Promise<void> => {
    if (plannedMoves.length === 0) return;
    setBusy(true);
    const res = await getFilemanApi().organizerApplyPlan(plannedMoves);
    setBusy(false);
    if (res.ok) {
      setNotice(`Organized ${res.value.length} file(s) cleanly.`);
      setPlannedMoves([]);
      await loadStatus();
    } else {
      setNotice(res.error.message);
    }
  };

  const handleUndoLast = async (): Promise<void> => {
    setBusy(true);
    const res = await getFilemanApi().organizerUndoLast();
    setBusy(false);
    if (res.ok) {
      setNotice(`Restored ${res.value} file(s) from the last batch.`);
      await loadStatus();
    } else {
      setNotice(res.error.message);
    }
  };

  const cfg: OrganizerConfig | undefined = snapshot?.config;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Auto-Organizer Daemon
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                cfg?.alwaysOn
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {cfg?.alwaysOn ? <CheckCircle2 className="h-3 w-3" /> : <PauseCircle className="h-3 w-3" />}
              {cfg?.alwaysOn ? 'Always On' : 'Paused'}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Keeps new downloads for {cfg?.downloadsGraceMinutes ?? 10} min, then routes videos, docs, code, and archives into clean folders while protecting projects.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void updateConfig((p) => ({ ...p, alwaysOn: !p.alwaysOn }))}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition ${
              cfg?.alwaysOn ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {cfg?.alwaysOn ? <PauseCircle className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {cfg?.alwaysOn ? 'Pause Daemon' : 'Start Always-On'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async (): Promise<void> => {
              const picked = await getFilemanApi().organizerPickFolder();
              if (picked.ok && picked.value) {
                await handleScanFolder(picked.value, true);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Tidy Any Folder…
          </button>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </header>

      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
          {notice}
        </div>
      )}

      {cfg && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Clock className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              Downloads Grace Period
            </div>
            <select
              aria-label="Downloads grace period"
              value={cfg.downloadsGraceMinutes}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                void updateConfig((p) => ({ ...p, downloadsGraceMinutes: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value={1}>1 minute</option>
              <option value={5}>5 minutes</option>
              <option value={10}>10 minutes (Default)</option>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
            </select>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Pending in Downloads: <strong>{snapshot?.pendingDownloadsCount ?? 0}</strong> file(s)
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Background & Login
            </div>
            <label className="flex items-center justify-between py-1 text-xs text-slate-700 dark:text-slate-300">
              <span>Keep running in Menu Bar</span>
              <input
                type="checkbox"
                checked={cfg.keepRunningInBackground}
                onChange={(e) =>
                  void updateConfig((p) => ({ ...p, keepRunningInBackground: e.target.checked }))
                }
              />
            </label>
            <label className="flex items-center justify-between py-1 text-xs text-slate-700 dark:text-slate-300">
              <span>Launch at macOS Login</span>
              <input
                type="checkbox"
                checked={cfg.launchAtLogin}
                onChange={(e) =>
                  void updateConfig((p) => ({ ...p, launchAtLogin: e.target.checked }))
                }
              />
            </label>
            <label className="flex items-center justify-between py-1 text-xs text-slate-700 dark:text-slate-300">
              <span>Group into Year-Month subfolders</span>
              <input
                type="checkbox"
                checked={cfg.groupByMonth ?? false}
                onChange={(e) =>
                  void updateConfig((p) => ({ ...p, groupByMonth: e.target.checked }))
                }
              />
            </label>
            <label className="flex items-center justify-between py-1 text-xs text-slate-700 dark:text-slate-300">
              <span>Arrange loose & project folders</span>
              <input
                type="checkbox"
                checked={cfg.organizeLooseFolders}
                onChange={(e) =>
                  void updateConfig((p) => ({ ...p, organizeLooseFolders: e.target.checked }))
                }
              />
            </label>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <FolderInput className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              Organized Destination Root
            </div>
            <div className="truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {cfg.organizedRoot}
            </div>
            <button
              type="button"
              onClick={async (): Promise<void> => {
                const picked = await getFilemanApi().organizerPickFolder();
                if (picked.ok && picked.value) {
                  await updateConfig((p) => ({ ...p, organizedRoot: picked.value! }));
                }
              }}
              className="mt-2 text-[11px] font-semibold text-blue-600 hover:underline dark:text-sky-400"
            >
              Change destination folder…
            </button>
          </div>
        </div>
      )}

      {cfg && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Watched Folders ({cfg.watchedFolders.length})
            </h2>
            <button
              type="button"
              onClick={async (): Promise<void> => {
                const picked = await getFilemanApi().organizerPickFolder();
                if (picked.ok && picked.value && !cfg.watchedFolders.includes(picked.value)) {
                  await updateConfig((p) => ({
                    ...p,
                    watchedFolders: [...p.watchedFolders, picked.value!],
                  }));
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Add Watched Folder
            </button>
          </div>
          <div className="space-y-2">
            {cfg.watchedFolders.map((folder) => (
              <div
                key={folder}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
              >
                <span className="font-mono text-slate-700 dark:text-slate-200">{folder}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleScanFolder(folder, false)}
                    className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Preview Ready
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleScanFolder(folder, true)}
                    className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                  >
                    Scan All Now
                  </button>
                  {cfg.watchedFolders.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${folder}`}
                      onClick={() =>
                        void updateConfig((p) => ({
                          ...p,
                          watchedFolders: p.watchedFolders.filter((f) => f !== folder),
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {plannedMoves.length > 0 && (
        <section className="rounded-xl border border-blue-200 bg-white p-5 dark:border-blue-900 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Organization Preview ({plannedMoves.length} files)
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlannedMoves([])}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyPlan()}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Apply Organization ({plannedMoves.length})
              </button>
            </div>
          </div>
          <div className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
            {plannedMoves.map((m) => (
              <div
                key={m.sourcePath}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-800"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">{m.fileName}</span>
                  <span className="ml-2 text-[11px] text-slate-400">→ {m.destinationPath}</span>
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {m.category}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {cfg && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
            Routing Rules ({cfg.rules.length})
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {cfg.rules.map((rule) => (
              <label
                key={rule.category}
                className="flex cursor-pointer flex-col justify-between rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {rule.category}
                  </span>
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) =>
                      void updateConfig((p) => ({
                        ...p,
                        rules: p.rules.map((r) =>
                          r.category === rule.category ? { ...r, enabled: e.target.checked } : r,
                        ),
                      }))
                    }
                  />
                </div>
                <div className="mt-1 truncate text-[10px] text-slate-400">
                  {rule.extensions.slice(0, 6).join(', ')}…
                </div>
              </label>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Recent Automatic & Manual Moves ({snapshot?.recentMoves.length ?? 0})
          </h2>
          {(snapshot?.recentMoves.length ?? 0) > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUndoLast()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Undo Last Batch
            </button>
          )}
        </div>
        {(snapshot?.recentMoves.length ?? 0) === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">
            No files moved yet. New downloads will be organized automatically after {cfg?.downloadsGraceMinutes ?? 10} minutes.
          </p>
        ) : (
          <div className="max-h-56 space-y-1.5 overflow-y-auto text-xs">
            {snapshot?.recentMoves.slice(0, 30).map((mv) => (
              <div
                key={mv.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-800"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{mv.fileName}</span>
                  <span className="ml-2 text-[11px] text-slate-400">→ {mv.toPath}</span>
                </div>
                <span className="ml-2 shrink-0 text-[10px] text-slate-400">
                  {new Date(mv.movedAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
