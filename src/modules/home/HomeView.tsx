import { useWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  ArrowLeftRight,
  BookOpen,
  Calendar,
  Check,
  Copy,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderSync,
  GitBranch,
  Kanban,
  LayoutGrid,
  List,
  MoreVertical,
  Pencil,
  PenTool,
  Presentation,
  RefreshCw,
  Scissors,
  Search,
  Star,
  StickyNote,
  Table2,
  Trash2,
} from 'lucide-react';
import { isNativePreviewKind, parseHomePreview, type FilePreviewInfo } from '../../engines/homePreview';
import { HomeThumbnail } from './HomeThumbnail';
import { getFilemanApi } from '../../services/ipcClient';
import { type DocumentKind, type WorkspaceFileEntry } from '../../shared/models';
import { type Result } from '../../shared/result';
import { type WorkspaceSection } from '../../shared/stateMachines';

export interface HomeViewProps {
  readonly active?: boolean;
  readonly onNavigate: (section: WorkspaceSection) => void;
  readonly onOpenWorkspaceFile: (entry: WorkspaceFileEntry) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getWorkspaceSuffix(name: string): string {
  const suffixes = [
    '.fmdoc.json',
    '.fmsheet.json',
    '.fmslide.json',
    '.fmboard.json',
    '.fmnote.json',
    '.fmkanban.json',
    '.fmdiagram.json',
    '.fmcal.json',
  ];
  for (const s of suffixes) {
    if (name.toLowerCase().endsWith(s)) return s;
  }
  const dotIdx: number = name.lastIndexOf('.');
  return dotIdx >= 0 ? name.slice(dotIdx) : '';
}

interface TrashItem {
  readonly name: string;
  readonly path: string;
  readonly content: string;
  readonly deletedAt: number;
}

function isTrashItem(value: unknown): value is TrashItem {
  return typeof value === 'object' && value !== null &&
    'name' in value && typeof value.name === 'string' &&
    'path' in value && typeof value.path === 'string' &&
    'content' in value && typeof value.content === 'string' &&
    'deletedAt' in value && typeof value.deletedAt === 'number';
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigate, onOpenWorkspaceFile, active = true }) => {
  const [workspaceDir, setWorkspaceDir] = useState<string>('~/Documents/FilemanDAL');
  const [files, setFiles] = useState<ReadonlyArray<WorkspaceFileEntry>>([]);
  const [previewsByPath, setPreviewsByPath] = useState<Readonly<Record<string, FilePreviewInfo>>>({});
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<'all' | DocumentKind>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'size'>('recent');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [starredOnly, setStarredOnly] = useState<boolean>(false);
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [showTrashModal, setShowTrashModal] = useState<boolean>(false);
  const [trashItems, setTrashItems] = useState<readonly TrashItem[]>((): readonly TrashItem[] => {
    try {
      const raw: string | null = localStorage.getItem('filemandal:trash');
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(isTrashItem) : [];
    } catch (error: unknown) {
      console.error('Could not read workspace trash.', error);
      return [];
    }
  });
  const trashRef = useRef<readonly TrashItem[]>(trashItems);
  const deletedThisSession = useRef<WeakSet<TrashItem>>(new WeakSet<TrashItem>());
  const trashOperation = useRef<'idle' | 'deleting' | 'restoring'>('idle');
  const [trashError, setTrashError] = useState<string | null>(null);

  const saveTrash = (items: readonly TrashItem[]): boolean => {
    try {
      localStorage.setItem('filemandal:trash', JSON.stringify(items));
      trashRef.current = items;
      setTrashItems(items);
      return true;
    } catch (error: unknown) {
      const message: string = error instanceof Error ? error.message : String(error);
      setTrashError(`Could not update Trash. ${message}`);
      setErrorMessage(`Could not update Trash. ${message}`);
      return false;
    }
  };

  const [pinnedPaths, setPinnedPaths] = useState<ReadonlyArray<string>>(() => {
    try {
      const raw = localStorage.getItem('filemandal:starred');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const toggleStar = (filePath: string): void => {
    setPinnedPaths((prev) => {
      const next = prev.includes(filePath)
        ? prev.filter((p) => p !== filePath)
        : [...prev, filePath];
      localStorage.setItem('filemandal:starred', JSON.stringify(next));
      return next;
    });
  };

  const handleBackupWorkspaceZip = async (): Promise<void> => {
    const api: ReturnType<typeof getFilemanApi> = getFilemanApi();
    try {
      const listed: Result<readonly WorkspaceFileEntry[]> = await api.listWorkspaceFiles();
      if (!listed.ok) {
        setErrorMessage(listed.error.message);
        return;
      }
      const zip: JSZip = new JSZip();
      for (const file of listed.value) {
        const result: Result<Uint8Array> = await api.readWorkspaceBinaryFile(file.path);
        if (!result.ok) {
          setErrorMessage(`Backup could not read "${file.name}". ${result.error.message}`);
          return;
        }
        zip.file(file.name, result.value);
      }
      const bytes: Uint8Array = await zip.generateAsync({ type: 'uint8array' });
      const dateSlug: string = new Date().toISOString().slice(0, 10);
      const saved: Result<string> = await api.saveExternalFileDialog(
        `filemandal-backup-${dateSlug}.zip`,
        [{ name: 'ZIP Archive', extensions: ['zip'] }],
        bytes,
      );
      if (!saved.ok) setErrorMessage(saved.error.message);
      else setErrorMessage(null);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not create the workspace backup.');
    }
  };

  const loadSequence = useRef<number>(0);
  const loadFiles = async (): Promise<void> => {
    const sequence: number = ++loadSequence.current;
    const api: ReturnType<typeof getFilemanApi> = getFilemanApi();
    const [dirResult, listResult] = await Promise.all([api.getWorkspaceDir(), api.listWorkspaceFiles()]);
    if (loadSequence.current !== sequence) return;
    if (dirResult.ok) setWorkspaceDir(dirResult.value);
    if (!listResult.ok) {
      setErrorMessage(listResult.error.message);
      return;
    }
    setFiles(listResult.value);
    setErrorMessage(null);
    const native: readonly WorkspaceFileEntry[] = listResult.value.filter((entry: WorkspaceFileEntry): boolean => isNativePreviewKind(entry.kind));
    const nextPreviews: Record<string, FilePreviewInfo> = {};
    for (let position: number = 0; position < native.length; position += 8) {
      await Promise.all(native.slice(position, position + 8).map(async (entry: WorkspaceFileEntry): Promise<void> => {
        const read: Result<string> = await api.readWorkspaceTextFile(entry.path);
        if (!read.ok) return;
        const parsed: Result<FilePreviewInfo> = parseHomePreview(entry.kind, read.value, entry.name);
        if (parsed.ok) nextPreviews[entry.path] = parsed.value;
      }));
      if (loadSequence.current !== sequence) return;
      setPreviewsByPath({ ...nextPreviews });
    }
    if (native.length === 0) setPreviewsByPath({});
  };

  useEffect((): (() => void) | undefined => {
    if (!active) return undefined;
    const refresh = (): void => { void loadFiles(); };
    refresh();
    window.addEventListener('fileman:workspace-saved', refresh);
    return (): void => {
      loadSequence.current += 1;
      window.removeEventListener('fileman:workspace-saved', refresh);
    };
  }, [active]);

  const deleteWorkspaceEntry = async (entry: WorkspaceFileEntry): Promise<boolean> => {
    const api: ReturnType<typeof getFilemanApi> = getFilemanApi();
    const previousTrash: readonly TrashItem[] = trashRef.current;
    let trashed: TrashItem | undefined;
    if (/\.(json|md|txt)$/i.test(entry.path)) {
      const backup: Result<string> = await api.readWorkspaceTextFile(entry.path);
      if (!backup.ok) {
        setErrorMessage(backup.error.message);
        return false;
      }
      trashed = { name: entry.name, path: entry.path, content: backup.value, deletedAt: Date.now() };
      if (!saveTrash([trashed, ...previousTrash])) return false;
    }
    const deleted: Result<void> = await api.deleteWorkspaceFile(entry.path);
    if (!deleted.ok) {
      if (trashed) saveTrash(previousTrash);
      setErrorMessage(deleted.error.message);
      return false;
    }
    if (trashed) deletedThisSession.current.add(trashed);
    return true;
  };

  const handleDelete = async (entry: WorkspaceFileEntry): Promise<void> => {
    setOpenMenuId(null);
    if (trashOperation.current !== 'idle') return;
    trashOperation.current = 'deleting';
    setTrashError(null);
    try {
      const okDel: boolean = await deleteWorkspaceEntry(entry);
      if (!okDel) return;
      setSelectedPaths((prev: ReadonlySet<string>) => {
        if (!prev.has(entry.path)) return prev;
        const next = new Set(prev);
        next.delete(entry.path);
        return next;
      });
    } finally {
      trashOperation.current = 'idle';
    }
    await loadFiles();
  };

  const handleDeleteSelected = async (): Promise<void> => {
    if (trashOperation.current !== 'idle' || selectedPaths.size === 0) return;
    const targets: ReadonlyArray<WorkspaceFileEntry> = files.filter((f: WorkspaceFileEntry) =>
      selectedPaths.has(f.path),
    );
    if (targets.length === 0) {
      setSelectedPaths(new Set());
      return;
    }
    trashOperation.current = 'deleting';
    setTrashError(null);
    setErrorMessage(null);
    const deletedPaths = new Set<string>();
    try {
      for (const entry of targets) {
        const okDel: boolean = await deleteWorkspaceEntry(entry);
        if (okDel) deletedPaths.add(entry.path);
      }
      setSelectedPaths((prev: ReadonlySet<string>) => {
        const next = new Set(prev);
        for (const p of deletedPaths) next.delete(p);
        return next;
      });
    } finally {
      trashOperation.current = 'idle';
    }
    await loadFiles();
  };

  const toggleSelectPath = (filePath: string): void => {
    setSelectedPaths((prev: ReadonlySet<string>) => {
      const next = new Set(prev);
      if (next.has(filePath)) {
        next.delete(filePath);
      } else {
        next.add(filePath);
      }
      return next;
    });
  };

  const handleRestore = async (item: TrashItem): Promise<void> => {
    if (trashOperation.current !== 'idle') return;
    trashOperation.current = 'restoring';
    setTrashError(null);
    setErrorMessage(null);
    let removedFromTrash: boolean;
    try {
      const restored: Result<string> = await getFilemanApi().writeWorkspaceTextFile(item.path, item.content, 'create');
      if (!restored.ok) {
        setTrashError(restored.error.message);
        setErrorMessage(restored.error.message);
        return;
      }
      removedFromTrash = saveTrash(trashRef.current.filter((candidate: TrashItem): boolean => candidate !== item));
    } finally {
      trashOperation.current = 'idle';
    }
    await loadFiles();
    if (!removedFromTrash) setErrorMessage('The file was restored. Its Trash entry could not be removed.');
  };

  useWorkspaceUndo((): void => {
    const item: TrashItem | undefined = trashRef.current.find((candidate: TrashItem): boolean => deletedThisSession.current.has(candidate));
    if (item) void handleRestore(item);
  }, undefined, active);

  const handleStartRename = (entry: WorkspaceFileEntry): void => {
    setOpenMenuId(null);
    const suffix: string = getWorkspaceSuffix(entry.name);
    const base: string = suffix ? entry.name.slice(0, -suffix.length) : entry.name;
    setRenamingId(entry.id);
    setRenameValue(previewsByPath[entry.path]?.title ?? base);
  };

  const handleCommitRename = async (entry: WorkspaceFileEntry): Promise<void> => {
    const nextTitle: string = renameValue.trim();
    setRenamingId(null);
    if (!nextTitle) return;
    const api = getFilemanApi();
    const readRes = await api.readWorkspaceTextFile(entry.path);
    if (!readRes.ok) {
      setErrorMessage(readRes.error.message);
      return;
    }
    const suffix: string = getWorkspaceSuffix(entry.name);
    const slug: string = nextTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const nextPath: string = `${slug || 'untitled'}${suffix}`;
    let nextContent: string = readRes.value;
    try {
      const parsed = JSON.parse(readRes.value) as Record<string, unknown>;
      nextContent = JSON.stringify({ ...parsed, title: nextTitle, updatedAt: Date.now() }, null, 2);
    } catch {
      // keep raw text
    }
    const writeRes = await api.writeWorkspaceTextFile(nextPath, nextContent, nextPath === entry.path ? 'replace' : 'create');
    if (!writeRes.ok) {
      setErrorMessage(writeRes.error.message);
      return;
    }
    if (nextPath !== entry.path) {
      const removed: Result<void> = await api.deleteWorkspaceFile(entry.path);
      if (!removed.ok) {
        await loadFiles();
        setErrorMessage(removed.error.message);
        return;
      }
    }
    await loadFiles();
  };

  const handleDuplicate = async (entry: WorkspaceFileEntry): Promise<void> => {
    setOpenMenuId(null);
    const api = getFilemanApi();
    const readRes = await api.readWorkspaceTextFile(entry.path);
    if (!readRes.ok) {
      setErrorMessage(readRes.error.message);
      return;
    }
    const suffix: string = getWorkspaceSuffix(entry.name);
    const base: string = suffix ? entry.name.slice(0, -suffix.length) : entry.name;
    const copyPath: string = `${base}-copy-${crypto.randomUUID().slice(0, 8)}${suffix}`;
    let nextContent: string = readRes.value;
    try {
      const parsed = JSON.parse(readRes.value) as Record<string, unknown>;
      const origTitle: string = typeof parsed['title'] === 'string' ? parsed['title'] : base;
      nextContent = JSON.stringify(
        { ...parsed, title: `${origTitle} (Copy)`, updatedAt: Date.now() },
        null,
        2,
      );
    } catch {
      // keep raw text
    }
    const writeRes = await api.writeWorkspaceTextFile(copyPath, nextContent, 'create');
    if (writeRes.ok) {
      await loadFiles();
    } else {
      setErrorMessage(writeRes.error.message);
    }
  };

  const filteredFiles: ReadonlyArray<WorkspaceFileEntry> = useMemo(() => {
    const q: string = searchQuery.trim().toLowerCase();
    const list = files.filter((f: WorkspaceFileEntry) => {
      if (starredOnly && !pinnedPaths.includes(f.path)) return false;
      const matchesKind: boolean = kindFilter === 'all' || f.kind === kindFilter;
      const previewTitle: string = previewsByPath[f.path]?.title ?? '';
      const matchesQuery: boolean =
        q.length === 0 ||
        f.name.toLowerCase().includes(q) ||
        previewTitle.toLowerCase().includes(q);
      return matchesKind && matchesQuery;
    });
    return [...list].sort((a: WorkspaceFileEntry, b: WorkspaceFileEntry) => {
      const aPin = pinnedPaths.includes(a.path) ? 1 : 0;
      const bPin = pinnedPaths.includes(b.path) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'size') return b.sizeBytes - a.sizeBytes;
      return b.updatedAt - a.updatedAt;
    });
  }, [files, previewsByPath, searchQuery, kindFilter, sortBy, starredOnly, pinnedPaths]);

  const quickActions: ReadonlyArray<{
    readonly title: string;
    readonly subtitle: string;
    readonly section: WorkspaceSection;
    readonly icon: React.ReactNode;
    readonly accent: string;
  }> = [
    {
      title: 'Docs',
      subtitle: 'Write, crop/resize images & export DOCX/PDF',
      section: 'docs',
      icon: <FilePlus2 className="h-5 w-5" />,
      accent: 'bg-blue-500/10 text-blue-600 dark:text-sky-400',
    },
    {
      title: 'Sheets',
      subtitle: 'Spreadsheets with formulas, CSV & PDF export',
      section: 'sheets',
      icon: <Table2 className="h-5 w-5" />,
      accent: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
    },
    {
      title: 'Slides',
      subtitle: 'Build presentations, present & export PDF/PNG',
      section: 'slides',
      icon: <Presentation className="h-5 w-5" />,
      accent: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    {
      title: 'Whiteboard',
      subtitle: 'Excalidraw-style sketching, diagrams & SVG/PDF',
      section: 'whiteboard',
      icon: <PenTool className="h-5 w-5" />,
      accent: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
    },
    {
      title: 'Notes Vault',
      subtitle: 'Markdown notes, [[wiki-links]], #tags & backlinks',
      section: 'notes',
      icon: <StickyNote className="h-5 w-5" />,
      accent: 'bg-lime-500/10 text-lime-600 dark:text-lime-400',
    },
    {
      title: 'Kanban',
      subtitle: 'Drag-and-drop boards, priorities & CSV export',
      section: 'kanban',
      icon: <Kanban className="h-5 w-5" />,
      accent: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    },
    {
      title: 'Diagrams',
      subtitle: 'Flowchart, sequence & ERD DSL to live SVG',
      section: 'diagrams',
      icon: <GitBranch className="h-5 w-5" />,
      accent: 'bg-fuchsia-500/10 text-fuchsia-600 dark:text-fuchsia-400',
    },
    {
      title: 'Calendar',
      subtitle: 'Month grid, time-blocking & .ics import/export',
      section: 'calendar',
      icon: <Calendar className="h-5 w-5" />,
      accent: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    },
    {
      title: 'PDF Studio',
      subtitle: 'Read, sign, draw, crop, merge & slice PDFs',
      section: 'pdf',
      icon: <Scissors className="h-5 w-5" />,
      accent: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    },
    {
      title: 'Reader',
      subtitle: 'EPUB & PDF reader with bookmarks & search',
      section: 'reader',
      icon: <BookOpen className="h-5 w-5" />,
      accent: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      title: 'Converter',
      subtitle: 'Batch images, PDF ↔ EPUB/DOCX & more',
      section: 'converter',
      icon: <ArrowLeftRight className="h-5 w-5" />,
      accent: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    },
    {
      title: 'Auto-Organizer',
      subtitle: 'Always-on 10m Downloads tidy & folder sorter',
      section: 'organizer',
      icon: <FolderSync className="h-5 w-5" />,
      accent: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 md:space-y-8 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Welcome to FilemanDAL
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            100% local workspace stored at{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs dark:bg-slate-800">
              {workspaceDir}
            </code>
          </p>
        </div>
        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
          <button
            type="button"
            onClick={() => setStarredOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              starredOnly
                ? 'border-amber-400 bg-amber-50 text-amber-700 dark:border-amber-600 dark:bg-amber-950/40 dark:text-amber-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Star className="h-3.5 w-3.5" />
            Starred ({pinnedPaths.length})
          </button>
          <button
            type="button"
            onClick={() => setShowTrashModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Trash ({trashItems.length})
          </button>
          <button
            type="button"
            onClick={() => void handleBackupWorkspaceZip()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Archive className="h-3.5 w-3.5" />
            Backup .zip
          </button>
          <button
            type="button"
            onClick={() => void loadFiles()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Library
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2 md:gap-4 lg:grid-cols-3">
        {quickActions.map((action) => (
          <button
            key={action.section}
            type="button"
            onClick={() => onNavigate(action.section)}
            className="flex flex-col items-start gap-2 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-blue-400 hover:shadow-sm sm:flex-row sm:gap-3.5 md:p-4 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-sky-500"
          >
            <div className={`rounded-lg p-2 md:p-2.5 ${action.accent}`}>{action.icon}</div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 md:text-base dark:text-white">{action.title}</div>
              <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 sm:line-clamp-none sm:text-xs dark:text-slate-400">
                {action.subtitle}
              </div>
            </div>
          </button>
        ))}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
            <FolderOpen className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent documents ({filteredFiles.length})
            </h2>
            {filteredFiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const allVisibleSelected: boolean = filteredFiles.every((f: WorkspaceFileEntry) =>
                    selectedPaths.has(f.path),
                  );
                  if (allVisibleSelected) {
                    setSelectedPaths(new Set());
                  } else {
                    setSelectedPaths(new Set(filteredFiles.map((f: WorkspaceFileEntry) => f.path)));
                  }
                }}
                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {filteredFiles.every((f: WorkspaceFileEntry) => selectedPaths.has(f.path))
                  ? 'Deselect All'
                  : 'Select All'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Filter files…"
                value={searchQuery}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                className="rounded-lg border border-slate-200 py-1 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            {(['all', 'doc', 'sheets', 'slides', 'whiteboard', 'note', 'kanban', 'diagram', 'calendar', 'pdf', 'epub'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium uppercase ${
                  kindFilter === k
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {k}
              </button>
            ))}
            <select
              aria-label="Sort files"
              value={sortBy}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                setSortBy(e.target.value as 'recent' | 'name' | 'size')
              }
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="recent">Last modified</option>
              <option value="name">Title A–Z</option>
              <option value="size">File size</option>
            </select>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => setViewMode('grid')}
                className={`rounded p-1 ${
                  viewMode === 'grid'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="List view"
                onClick={() => setViewMode('list')}
                className={`rounded p-1 ${
                  viewMode === 'list'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {selectedPaths.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50/80 px-5 py-2 text-xs dark:border-sky-900 dark:bg-sky-950/40">
            <span className="font-semibold text-blue-800 dark:text-sky-200">
              {selectedPaths.size} file{selectedPaths.size === 1 ? '' : 's'} selected
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedPaths(new Set())}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Clear
              </button>
              <button
                type="button"
                aria-label="Delete selected files"
                onClick={() => void handleDeleteSelected()}
                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Selected ({selectedPaths.size})
              </button>
            </div>
          </div>
        )}

        {filteredFiles.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No matching files in your local library yet. Open <strong>Docs</strong>,{' '}
            <strong>Sheets</strong>, or <strong>Slides</strong> to start creating!
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {filteredFiles.map((entry: WorkspaceFileEntry) => {
              const displayTitle: string = previewsByPath[entry.path]?.title ?? entry.name;
              const isRenaming: boolean = renamingId === entry.id;
              const isSelected: boolean = selectedPaths.has(entry.path);
              return (
                <div
                  key={entry.id}
                  className={`group relative flex flex-col overflow-visible rounded-xl border bg-white transition hover:border-blue-400 hover:shadow-md dark:bg-slate-900 dark:hover:border-sky-500 ${
                    isSelected
                      ? 'border-blue-500 ring-2 ring-blue-500 dark:border-sky-400 dark:ring-sky-400'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`Select ${displayTitle}`}
                    aria-pressed={isSelected}
                    onClick={() => toggleSelectPath(entry.path)}
                    className={`absolute left-2 top-2 z-10 flex h-5 w-5 items-center justify-center rounded border transition ${
                      isSelected
                        ? 'border-blue-600 bg-blue-600 text-white opacity-100 dark:border-sky-500 dark:bg-sky-500'
                        : selectedPaths.size > 0
                          ? 'border-slate-300 bg-white/95 text-transparent opacity-100 dark:border-slate-600 dark:bg-slate-900/95'
                          : 'border-slate-300 bg-white/90 text-transparent opacity-80 md:opacity-0 md:group-hover:opacity-100 dark:border-slate-600 dark:bg-slate-900/90'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={pinnedPaths.includes(entry.path) ? 'Unstar file' : 'Star file'}
                    onClick={() => toggleStar(entry.path)}
                    className={`absolute right-2 top-2 z-10 rounded-full p-1 transition ${
                      pinnedPaths.includes(entry.path)
                        ? 'bg-amber-100 text-amber-500 dark:bg-amber-950/70'
                        : 'bg-white/80 text-slate-400 opacity-0 group-hover:opacity-100 dark:bg-slate-900/80'
                    }`}
                  >
                    <Star className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenWorkspaceFile(entry)}
                    aria-label={`Open ${displayTitle}`}
                    className="block w-full overflow-hidden rounded-t-xl border-b border-slate-100 text-left dark:border-slate-800"
                  >
                    <HomeThumbnail entry={entry} preview={previewsByPath[entry.path]} />
                  </button>
                  <div className="flex items-start justify-between gap-2 p-3">
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameValue}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setRenameValue(e.target.value)
                          }
                          onBlur={() => void handleCommitRename(entry)}
                          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                            if (e.key === 'Enter') void handleCommitRename(entry);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full rounded border border-blue-500 px-1.5 py-0.5 text-xs font-medium dark:bg-slate-800 dark:text-white"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenWorkspaceFile(entry)}
                          className="block w-full truncate text-left text-xs font-semibold text-slate-900 dark:text-white"
                        >
                          {displayTitle}
                        </button>
                      )}
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <FileText className="h-3 w-3 text-blue-500" />
                        <span>{entry.kind.toUpperCase()}</span>
                        <span>·</span>
                        <span>{formatDate(entry.updatedAt) || formatBytes(entry.sizeBytes)}</span>
                      </div>
                    </div>
                    <div className="relative">
                      <button
                        type="button"
                        aria-label={`More actions for ${entry.name}`}
                        onClick={() =>
                          setOpenMenuId((cur: string | null) => (cur === entry.id ? null : entry.id))
                        }
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                      {openMenuId === entry.id && (
                        <div className="absolute right-0 top-full z-30 mt-1 w-36 rounded-lg border border-slate-200 bg-white py-1 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900">
                          <button
                            type="button"
                            onClick={() => handleStartRename(entry)}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDuplicate(entry)}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(entry)}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredFiles.map((entry: WorkspaceFileEntry) => {
              const displayTitle: string = previewsByPath[entry.path]?.title ?? entry.name;
              const isRenaming: boolean = renamingId === entry.id;
              const isSelected: boolean = selectedPaths.has(entry.path);
              return (
                <li
                  key={entry.id}
                  className={`flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                    isSelected ? 'bg-blue-50/60 dark:bg-sky-950/30' : ''
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <button
                      type="button"
                      aria-label={`Select ${displayTitle}`}
                      aria-pressed={isSelected}
                      onClick={() => toggleSelectPath(entry.path)}
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition ${
                        isSelected
                          ? 'border-blue-600 bg-blue-600 text-white dark:border-sky-500 dark:bg-sky-500'
                          : 'border-slate-300 bg-white text-transparent hover:border-blue-400 dark:border-slate-600 dark:bg-slate-900'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <HomeThumbnail entry={entry} preview={previewsByPath[entry.path]} compact />
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameValue}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setRenameValue(e.target.value)
                          }
                          onBlur={() => void handleCommitRename(entry)}
                          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                            if (e.key === 'Enter') void handleCommitRename(entry);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-64 rounded border border-blue-500 px-2 py-0.5 text-sm font-medium dark:bg-slate-800 dark:text-white"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenWorkspaceFile(entry)}
                          className="block truncate text-left text-sm font-medium text-slate-900 dark:text-white"
                        >
                          {displayTitle}
                        </button>
                      )}
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {entry.kind.toUpperCase()} · {formatBytes(entry.sizeBytes)} ·{' '}
                        {formatDate(entry.updatedAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Rename ${entry.name}`}
                      onClick={() => handleStartRename(entry)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Duplicate ${entry.name}`}
                      onClick={() => void handleDuplicate(entry)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${entry.name}`}
                      onClick={() => void handleDelete(entry)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {showTrashModal && (
        <div
          role="dialog"
          aria-label="Trash Recovery"
          onClick={() => setShowTrashModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-6 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Recently Deleted ({trashItems.length})
              </h3>
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0">
                {trashItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (trashOperation.current === 'idle' && saveTrash([])) setTrashError(null);
                    }}
                    className="text-xs font-medium text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Empty Trash
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTrashModal(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Close
                </button>
              </div>
            </div>
            {trashError && <p role="alert" className="mb-3 text-xs text-rose-700 dark:text-rose-300">{trashError}</p>}
            {trashItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">Trash is empty.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {trashItems.map((item) => (
                  <div
                    key={`${item.path}-${item.deletedAt}`}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Deleted {new Date(item.deletedAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(): void => { void handleRestore(item); }}
                      className="ml-3 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
