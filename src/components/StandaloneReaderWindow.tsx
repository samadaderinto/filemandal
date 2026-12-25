import React, { useEffect, useState } from 'react';
import { BookOpen, Moon, Scissors, Sun } from 'lucide-react';
import { ErrorBoundary } from './ErrorBoundary';
import { Logo } from './Logo';
import { WorkspaceActivity } from './WorkspaceActivity';
import { PdfStudioWorkspace } from '../modules/pdf/PdfStudioWorkspace';
import { ReaderWorkspace } from '../modules/reader/ReaderWorkspace';
import { getFilemanApi } from '../services/ipcClient';
import { type OpenFilePayload } from '../shared/ipc';
import { type ThemeMode } from '../shared/models';

export interface StandaloneReaderWindowProps {
  readonly initialSection: 'reader' | 'pdf';
  readonly initialFilePath?: string | null;
  readonly initialExternalPath?: string | null;
}

function readInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved: string | null = window.localStorage.getItem('filemandal:theme');
  return saved === 'dark' ? 'dark' : 'light';
}

export const StandaloneReaderWindow: React.FC<StandaloneReaderWindowProps> = ({
  initialSection,
  initialFilePath = null,
  initialExternalPath = null,
}) => {
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [mode, setMode] = useState<'reader' | 'pdf'>(initialSection);
  const [workspacePath, setWorkspacePath] = useState<string | null>(initialFilePath);
  const [externalFile, setExternalFile] = useState<OpenFilePayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect((): (() => void) | undefined => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('filemandal:theme', theme);
    const onStorage = (event: StorageEvent): void => {
      if (event.key === 'filemandal:theme' && (event.newValue === 'light' || event.newValue === 'dark')) {
        setTheme(event.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return (): void => window.removeEventListener('storage', onStorage);
  }, [theme]);

  useEffect((): (() => void) | undefined => {
    if (!initialExternalPath) return undefined;
    let active: boolean = true;
    void getFilemanApi().readAbsoluteFile(initialExternalPath).then((res): void => {
      if (!active) return;
      if (!res.ok) {
        setLoadError(res.error.message);
        return;
      }
      setLoadError(null);
      setExternalFile(res.value);
    });
    return (): void => {
      active = false;
    };
  }, [initialExternalPath]);

  const handleDropFile = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault();
    const file: File | undefined = event.dataTransfer.files?.[0];
    if (!file) return;
    const lower: string = file.name.toLowerCase();
    if (!lower.endsWith('.epub') && !lower.endsWith('.pdf')) return;
    const bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    setWorkspacePath(null);
    setLoadError(null);
    setExternalFile({ path: file.name, name: file.name, bytes });
    if (lower.endsWith('.epub')) setMode('reader');
  };

  return (
    <div
      onDragOver={(event: React.DragEvent<HTMLDivElement>): void => event.preventDefault()}
      onDrop={(event: React.DragEvent<HTMLDivElement>): void => { void handleDropFile(event); }}
      className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-2 pl-20 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <Logo size={24} />
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            Reader Window
          </span>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
            <button
              type="button"
              onClick={(): void => setMode('reader')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'reader'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Reader
            </button>
            <button
              type="button"
              onClick={(): void => setMode('pdf')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'pdf'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              PDF Studio
            </button>
          </div>
        </div>
        <button
          type="button"
          aria-label="Toggle theme"
          onClick={(): void => setTheme((prev: ThemeMode): ThemeMode => (prev === 'light' ? 'dark' : 'light'))}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          {theme === 'light' ? 'Dark' : 'Light'}
        </button>
      </header>
      {loadError && (
        <div className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
          {loadError}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <WorkspaceActivity.Provider value>
          {mode === 'reader' ? (
            <ErrorBoundary sectionName="Reader">
              <ReaderWorkspace initialFilePath={workspacePath} initialExternalFile={externalFile} />
            </ErrorBoundary>
          ) : (
            <ErrorBoundary sectionName="PDF Studio">
              <PdfStudioWorkspace initialFilePath={workspacePath} initialExternalFile={externalFile} />
            </ErrorBoundary>
          )}
        </WorkspaceActivity.Provider>
      </div>
    </div>
  );
};
