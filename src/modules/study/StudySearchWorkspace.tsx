import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Database,
  FileSearch,
  FolderOpen,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  formatStudyTimestamp,
  parseStudySnippet,
  type StudyIndexStats,
  type StudySearchResult,
  type StudySnippetSegment,
} from '../../engines/studySearchEngine';
import { getFilemanApi } from '../../services/ipcClient';
import { type AppError } from '../../shared/result';
import {
  type StudyIndexState,
  transitionStudyIndexState,
} from '../../shared/stateMachines';

export interface StudySearchWorkspaceProps {
  readonly onOpenExternalAtPage: (
    externalPath: string,
    pageNumber: number,
    target: 'reader' | 'pdf',
  ) => Promise<void>;
}

const STORAGE_BOOKS_DIR_KEY: string = 'filemandal_study_books_dir';

export const StudySearchWorkspace: React.FC<StudySearchWorkspaceProps> = ({
  onOpenExternalAtPage,
}) => {
  const [booksDir, setBooksDir] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_BOOKS_DIR_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [indexState, setIndexState] = useState<StudyIndexState>({
    status: 'idle',
    rootDir: '',
  });
  const [stats, setStats] = useState<StudyIndexStats | null>(null);
  const [query, setQuery] = useState<string>('');
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [results, setResults] = useState<ReadonlyArray<StudySearchResult>>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<AppError | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);

  const applyStats = useCallback((nextStats: StudyIndexStats): void => {
    setStats(nextStats);
    if (nextStats.rootDir) {
      setBooksDir((prev: string) => prev || nextStats.rootDir);
      try {
        localStorage.setItem(STORAGE_BOOKS_DIR_KEY, nextStats.rootDir);
      } catch {
        // ignore storage errors
      }
    }
    if (nextStats.indexedDocs > 0) {
      setIndexState((prev: StudyIndexState) => {
        const res = transitionStudyIndexState(prev, {
          type: 'INDEX_SUCCEEDED',
          rootDir: nextStats.rootDir,
          indexedDocs: nextStats.indexedDocs,
          totalPages: nextStats.totalPages,
        });
        return res.ok ? res.value : prev;
      });
    }
  }, []);

  useEffect(() => {
    let active: boolean = true;
    void getFilemanApi()
      .studySearchGetStats()
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          applyStats(res.value);
        }
      });
    return (): void => {
      active = false;
    };
  }, [applyStats]);

  const handlePickFolder = async (): Promise<void> => {
    const res = await getFilemanApi().studySearchPickFolder();
    if (!res.ok) {
      setSearchError(res.error);
      return;
    }
    if (!res.value) return;
    setBooksDir(res.value);
    try {
      localStorage.setItem(STORAGE_BOOKS_DIR_KEY, res.value);
    } catch {
      // ignore storage errors
    }
    await handleIndexFolder(res.value);
  };

  const handleIndexFolder = async (overrideDir?: string): Promise<void> => {
    const targetDir: string = (overrideDir ?? booksDir).trim();
    if (!targetDir) {
      setSearchError({
        code: 'INVALID_INPUT',
        message: 'Choose or enter a books/ folder path first.',
      });
      return;
    }

    setSearchError(null);
    setIndexState((prev: StudyIndexState) => {
      const next = transitionStudyIndexState(prev, {
        type: 'START_INDEX',
        rootDir: targetDir,
        timestamp: Date.now(),
      });
      return next.ok ? next.value : prev;
    });

    const res = await getFilemanApi().studySearchIndexFolder(targetDir);
    if (!res.ok) {
      setIndexState((prev: StudyIndexState) => {
        const next = transitionStudyIndexState(prev, {
          type: 'INDEX_FAILED',
          rootDir: targetDir,
          error: res.error,
        });
        return next.ok ? next.value : prev;
      });
      return;
    }

    applyStats(res.value);
  };

  const runSearch = useCallback(
    async (rawQuery: string, folderFilter: string): Promise<void> => {
      const trimmed: string = rawQuery.trim();
      if (!trimmed) {
        setResults([]);
        setSearchError(null);
        return;
      }
      setSearching(true);
      setSearchError(null);
      const res = await getFilemanApi().studySearchQuery(
        trimmed,
        folderFilter === 'ALL' ? undefined : folderFilter,
        40,
      );
      setSearching(false);
      if (!res.ok) {
        setSearchError(res.error);
        return;
      }
      setResults(res.value.results);
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch(query, selectedFolder);
    }, 180);
    return (): void => window.clearTimeout(timer);
  }, [query, selectedFolder, runSearch]);

  const handleOpenHit = async (
    hit: StudySearchResult,
    target: 'reader' | 'pdf',
  ): Promise<void> => {
    const key: string = `${target}:${hit.path}:${hit.pageNumber}`;
    setOpeningKey(key);
    try {
      await onOpenExternalAtPage(hit.path, hit.pageNumber, target);
    } finally {
      setOpeningKey(null);
    }
  };

  const folderTags: ReadonlyArray<string> = stats?.folderTags ?? [];

  return (
    <div className="flex h-full flex-col bg-slate-50 dark:bg-slate-950">
      <header className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2.5 md:flex-wrap md:gap-3 md:px-6 md:py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="rounded-lg bg-indigo-500/10 p-2 text-indigo-600 dark:text-indigo-400">
            <FileSearch className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 md:text-base dark:text-white">
              Study Search (Offline FTS5)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Instant SQLite FTS5 search across lecture slides, textbooks &amp; past questions
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <Database className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            {stats?.indexedDocs ?? 0} PDFs · {stats?.totalPages ?? 0} pages
          </span>
          {stats?.lastIndexedAt && (
            <span className="hidden text-[11px] text-slate-500 md:inline dark:text-slate-400">
              Updated {formatStudyTimestamp(stats.lastIndexedAt)}
            </span>
          )}
        </div>
      </header>

      <div className="border-b border-slate-200 bg-white px-3 py-3 md:px-6 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="mx-auto flex max-w-5xl flex-col gap-2.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950">
              <FolderOpen className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                type="text"
                aria-label="Books folder path"
                placeholder="Path to your organized books/ folder…"
                value={booksDir}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBooksDir(e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePickFolder()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Choose Folder
              </button>
              <button
                type="button"
                disabled={indexState.status === 'indexing'}
                onClick={() => void handleIndexFolder()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${indexState.status === 'indexing' ? 'animate-spin' : ''}`}
                />
                {indexState.status === 'indexing' ? 'Indexing…' : 'Index PDFs'}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Search indexed PDFs"
              placeholder='Search equations, definitions, or past questions (e.g. "Bernoulli", eigenval, "Question 3")…'
              value={query}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
              onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                if (e.key === 'Enter') {
                  void runSearch(query, selectedFolder);
                }
              }}
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {folderTags.length > 0 && (
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedFolder('ALL')}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  selectedFolder === 'ALL'
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                All Folders
              </button>
              {folderTags.map((tag: string) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedFolder(tag)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    selectedFolder === tag
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {indexState.status === 'error' && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 md:px-6 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {indexState.error.message}
        </div>
      )}

      {searchError && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 md:px-6 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {searchError.message}
        </div>
      )}

      <main className="flex-1 overflow-y-auto p-3 md:p-6">
        <div className="mx-auto max-w-5xl space-y-3">
          {searching && (
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Searching SQLite FTS5 index…
            </div>
          )}

          {!query.trim() ? (
            <div className="mx-auto mt-6 max-w-xl rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center md:mt-12 md:p-8 dark:border-slate-700 dark:bg-slate-900">
              <Sparkles className="mx-auto mb-3 h-7 w-7 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {stats && stats.indexedDocs > 0
                  ? `${stats.indexedDocs} PDFs indexed (${stats.totalPages} pages)`
                  : 'Index your organized books/ folder'}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Point Study Search at your lecture slides, textbooks, and past-question PDFs.
                Python + SQLite FTS5 indexes every page locally so you can jump straight to any
                matching page in Reader or PDF Studio.
              </p>
            </div>
          ) : results.length === 0 && !searching ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              No matching pages found for &ldquo;{query}&rdquo;.
              {(stats?.indexedDocs ?? 0) === 0 &&
                ' Choose a folder and click Index PDFs first.'}
            </div>
          ) : (
            results.map((hit: StudySearchResult, idx: number) => {
              const segments: ReadonlyArray<StudySnippetSegment> = parseStudySnippet(hit.snippet);
              const readerKey: string = `reader:${hit.path}:${hit.pageNumber}`;
              const pdfKey: string = `pdf:${hit.path}:${hit.pageNumber}`;
              return (
                <article
                  key={`${hit.path}:${hit.pageNumber}:${idx}`}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {hit.name}
                      </span>
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                        {hit.folderTag}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        Page {hit.pageNumber}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={openingKey === readerKey}
                        onClick={() => void handleOpenHit(hit, 'reader')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Open in Reader
                      </button>
                      <button
                        type="button"
                        disabled={openingKey === pdfKey}
                        onClick={() => void handleOpenHit(hit, 'pdf')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        PDF Studio
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {segments.map((seg: StudySnippetSegment, segIdx: number) =>
                      seg.highlighted ? (
                        <mark
                          key={segIdx}
                          className="rounded bg-amber-200/80 px-0.5 font-medium text-slate-950 dark:bg-amber-400/30 dark:text-amber-100"
                        >
                          {seg.text}
                        </mark>
                      ) : (
                        <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
                      ),
                    )}
                  </p>
                </article>
              );
            })
          )}
        </div>
      </main>
    </div>
  );
};
