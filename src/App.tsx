import { HeicPreview } from './components/HeicPreview';
import { isHeic } from './services/heic';
import { WorkspaceActivity } from './components/WorkspaceActivity';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Calendar,
  Columns2,
  ExternalLink,
  FileSearch,
  FileText,
  FolderSync,
  GitBranch,
  Home,
  Kanban,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Pin,
  Presentation,
  Scissors,
  Search,
  StickyNote,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Logo } from './components/Logo';
import { StandaloneReaderWindow } from './components/StandaloneReaderWindow';
import { CalendarWorkspace } from './modules/calendar/CalendarWorkspace';
import { ConverterWorkspace } from './modules/converter/ConverterWorkspace';
import { DiagramsWorkspace } from './modules/diagrams/DiagramsWorkspace';
import { DocsWorkspace } from './modules/docs/DocsWorkspace';
import { PdfLibrarySearch } from './modules/home/PdfLibrarySearch';
import { HomeView } from './modules/home/HomeView';
import { KanbanWorkspace } from './modules/kanban/KanbanWorkspace';
import { NotesWorkspace } from './modules/notes/NotesWorkspace';
import { OrganizerWorkspace } from './modules/organizer/OrganizerWorkspace';
import { PdfStudioWorkspace } from './modules/pdf/PdfStudioWorkspace';
import { ReaderWorkspace } from './modules/reader/ReaderWorkspace';
import { SheetsWorkspace } from './modules/sheets/SheetsWorkspace';
import { SlidesWorkspace } from './modules/slides/SlidesWorkspace';
import { StudySearchWorkspace } from './modules/study/StudySearchWorkspace';
import { WhiteboardWorkspace } from './modules/whiteboard/WhiteboardWorkspace';
import { getFilemanApi } from './services/ipcClient';
import { type OpenFilePayload } from './shared/ipc';
import { type ThemeMode, type WorkspaceFileEntry } from './shared/models';
import { type WorkspaceSection } from './shared/stateMachines';

interface OpenTab {
  readonly id: string;
  readonly label: string;
  readonly section: WorkspaceSection;
  readonly path?: string;
  readonly externalFile?: OpenFilePayload;
  readonly pinned?: boolean;
}

type AccentColor = 'blue' | 'indigo' | 'emerald' | 'rose' | 'amber';
const ACCENT_BG: Readonly<Record<AccentColor, string>> = {
  blue: 'bg-blue-600',
  indigo: 'bg-indigo-600',
  emerald: 'bg-emerald-600',
  rose: 'bg-rose-600',
  amber: 'bg-amber-600',
};

interface NavItem {
  readonly id: WorkspaceSection;
  readonly label: string;
  readonly icon: React.ReactNode;
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  { id: 'home', label: 'Home', icon: <Home className="h-4 w-4" /> },
  { id: 'docs', label: 'Docs', icon: <FileText className="h-4 w-4" /> },
  { id: 'sheets', label: 'Sheets', icon: <Table2 className="h-4 w-4" /> },
  { id: 'slides', label: 'Slides', icon: <Presentation className="h-4 w-4" /> },
  { id: 'whiteboard', label: 'Whiteboard', icon: <PenTool className="h-4 w-4" /> },
  { id: 'notes', label: 'Notes', icon: <StickyNote className="h-4 w-4" /> },
  { id: 'kanban', label: 'Kanban', icon: <Kanban className="h-4 w-4" /> },
  { id: 'diagrams', label: 'Diagrams', icon: <GitBranch className="h-4 w-4" /> },
  { id: 'calendar', label: 'Calendar', icon: <Calendar className="h-4 w-4" /> },
  { id: 'pdf', label: 'PDF Studio', icon: <Scissors className="h-4 w-4" /> },
  { id: 'reader', label: 'Reader', icon: <BookOpen className="h-4 w-4" /> },
  { id: 'study', label: 'Study Search', icon: <FileSearch className="h-4 w-4" /> },
  { id: 'converter', label: 'Converter', icon: <ArrowLeftRight className="h-4 w-4" /> },
  { id: 'organizer', label: 'Organizer', icon: <FolderSync className="h-4 w-4" /> },
];

interface StandaloneWindowParams {
  readonly section: 'reader' | 'pdf';
  readonly filePath: string | null;
  readonly externalPath: string | null;
}

function parseStandaloneWindowParams(): StandaloneWindowParams | null {
  if (typeof window === 'undefined') return null;
  const params: URLSearchParams = new URLSearchParams(window.location.search);
  if (params.get('windowMode') !== 'reader') return null;
  const rawSection: string | null = params.get('section');
  const section: 'reader' | 'pdf' = rawSection === 'pdf' ? 'pdf' : 'reader';
  return {
    section,
    filePath: params.get('filePath'),
    externalPath: params.get('externalPath'),
  };
}

export const App: React.FC = () => {
  const standalone: StandaloneWindowParams | null = parseStandaloneWindowParams();
  if (standalone) {
    return (
      <StandaloneReaderWindow
        initialSection={standalone.section}
        initialFilePath={standalone.filePath}
        initialExternalPath={standalone.externalPath}
      />
    );
  }
  return <MainWorkspaceApp />;
};

const MainWorkspaceApp: React.FC = () => {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved: string | null = localStorage.getItem('filemandal:theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState<boolean>(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [globalSearchResults, setGlobalSearchResults] = useState<
    ReadonlyArray<{ readonly entry: WorkspaceFileEntry; readonly snippet: string }>
  >([]);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [saveToast, setSaveToast] = useState<boolean>(false);
  const [openTabs, setOpenTabs] = useState<ReadonlyArray<OpenTab>>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const activeFileTab: OpenTab | undefined = openTabs.find((tab: OpenTab): boolean => tab.id === activeTabId);
  const section: WorkspaceSection = activeFileTab?.section ?? 'home';
  const lastWorkspaceTab = useRef<Partial<Record<WorkspaceSection, string>>>({});
  const [keyboardPane, setKeyboardPane] = useState<'primary' | 'split'>('primary');
  const [splitSection, setSplitSection] = useState<WorkspaceSection | null>(null);
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    const raw = Number(localStorage.getItem('filemandal:splitRatio'));
    return raw >= 25 && raw <= 75 ? raw : 50;
  });
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    localStorage.setItem('filemandal:splitRatio', String(splitRatio));
  }, [splitRatio]);

  const startSplitResize = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const onMove = (ev: MouseEvent): void => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(Math.max(25, Math.min(75, Math.round(pct))));
    };
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const [accent, setAccent] = useState<AccentColor>(() => {
    const saved = localStorage.getItem('filemandal:accent');
    return saved === 'indigo' || saved === 'emerald' || saved === 'rose' || saved === 'amber'
      ? saved
      : 'blue';
  });
  const [compactDensity, setCompactDensity] = useState<boolean>(
    () => localStorage.getItem('filemandal:density') === 'compact',
  );
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    const saved: string | null = localStorage.getItem('filemandal:sidebarOpen');
    if (saved !== null) return saved !== 'false';
    return typeof window !== 'undefined' ? window.innerWidth >= 768 : true;
  });
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [dragOverApp, setDragOverApp] = useState<boolean>(false);

  useEffect(() => {
    localStorage.setItem('filemandal:sidebarOpen', String(sidebarOpen));
  }, [sidebarOpen]);

  useEffect(() => {
    localStorage.setItem('filemandal:accent', accent);
  }, [accent]);

  useEffect(() => {
    localStorage.setItem('filemandal:density', compactDensity ? 'compact' : 'cozy');
  }, [compactDensity]);

  useEffect(() => {
    if (!globalSearchOpen) return;
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) {
      setGlobalSearchResults([]);
      return;
    }
    let cancelled = false;
    void (async (): Promise<void> => {
      const api = getFilemanApi();
      const listRes = await api.listWorkspaceFiles();
      if (!listRes.ok || cancelled) return;
      const matches: Array<{ readonly entry: WorkspaceFileEntry; readonly snippet: string }> = [];
      for (const entry of listRes.value) {
        if (entry.name.toLowerCase().includes(q)) {
          matches.push({ entry, snippet: 'Filename match' });
          continue;
        }
        if (entry.path.endsWith('.json') || entry.path.endsWith('.md') || entry.path.endsWith('.txt')) {
          const textRes = await api.readWorkspaceTextFile(entry.path);
          if (textRes.ok) {
            const idx = textRes.value.toLowerCase().indexOf(q);
            if (idx >= 0) {
              const start = Math.max(0, idx - 30);
              matches.push({ entry, snippet: textRes.value.slice(start, start + 100).replace(/\s+/g, ' ') });
            }
          }
        }
      }
      if (!cancelled) setGlobalSearchResults(matches.slice(0, 20));
    })();
    return (): void => {
      cancelled = true;
    };
  }, [globalSearchOpen, globalSearchQuery]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen((v: boolean) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setGlobalSearchOpen((v: boolean) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v: boolean) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        setSaveToast(true);
        window.setTimeout(() => setSaveToast(false), 1800);
      } else if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen((v: boolean) => !v);
      } else if (e.key === 'Escape' && shortcutsOpen) {
        setShortcutsOpen(false);
      } else if (e.key === 'Escape' && globalSearchOpen) {
        setGlobalSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsOpen, globalSearchOpen]);

  useEffect(() => {
    const root: HTMLElement = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('filemandal:theme', theme);
  }, [theme]);

  const openOrFocusTab = (tab: OpenTab): void => {
    lastWorkspaceTab.current[tab.section] = tab.id;
    setKeyboardPane('primary');
    setOpenTabs((prev: ReadonlyArray<OpenTab>) => {
      const existingIdx: number = prev.findIndex((t: OpenTab) => t.id === tab.id);
      if (existingIdx !== -1) {
        if (tab.externalFile?.readerPage !== undefined) {
          return prev.map((t: OpenTab, idx: number) => (idx === existingIdx ? tab : t));
        }
        return prev;
      }
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
  };

  const activateTab = (tab: OpenTab): void => {
    lastWorkspaceTab.current[tab.section] = tab.id;
    setKeyboardPane('primary');
    setActiveTabId(tab.id);

  };

  const handleSelectSection = (nextSection: WorkspaceSection): void => {
    if (nextSection === 'home') {
      setActiveTabId(null);
      setKeyboardPane('primary');
      return;
    }
    const previous: OpenTab | undefined = openTabs.find(
      (tab: OpenTab): boolean => tab.id === lastWorkspaceTab.current[nextSection],
    ) ?? openTabs.filter((tab: OpenTab): boolean => tab.section === nextSection).at(-1);
    if (previous) {
      activateTab(previous);
      return;
    }
    const nav: NavItem | undefined = NAV_ITEMS.find((item: NavItem): boolean => item.id === nextSection);
    openOrFocusTab({ id: `section:${nextSection}`, label: nav?.label ?? nextSection, section: nextSection });
  };

  const openExternalFileRef = useRef<(externalPath: string) => Promise<void>>(async () => {});
  openExternalFileRef.current = async (externalPath: string): Promise<void> => {
    const res = await getFilemanApi().readAbsoluteFile(externalPath);
    if (!res.ok) return;
    const payload = res.value;
    const lower: string = payload.name.toLowerCase();
    const nativeExtMap: ReadonlyArray<readonly [string, WorkspaceSection]> = [
      ['.fmdoc.json', 'docs'],
      ['.fmsheet.json', 'sheets'],
      ['.fmslide.json', 'slides'],
      ['.fmboard.json', 'whiteboard'],
      ['.fmnote.json', 'notes'],
      ['.fmkanban.json', 'kanban'],
      ['.fmdiagram.json', 'diagrams'],
      ['.fmcal.json', 'calendar'],
    ];
    const nativeMatch = nativeExtMap.find(([ext]) => lower.endsWith(ext));
    if (nativeMatch) {
      const txt: string = new TextDecoder().decode(payload.bytes);
      await getFilemanApi().writeWorkspaceTextFile(payload.name, txt);
      openOrFocusTab({ id: `file:${payload.name}`, label: payload.name, section: nativeMatch[1], path: payload.name });
      return;
    }
    if (isHeic(lower)) {
      openOrFocusTab({ id: `ext:${externalPath}`, label: payload.name, section: 'converter', externalFile: payload });
    } else if (lower.endsWith('.pdf')) {
      openOrFocusTab({ id: `ext:${externalPath}`, label: payload.name, section: 'pdf', externalFile: payload });
    } else if (lower.endsWith('.epub')) {
      openOrFocusTab({ id: `ext:${externalPath}`, label: payload.name, section: 'reader', externalFile: payload });
    } else if (lower.endsWith('.docx') || lower.endsWith('.doc') || lower.endsWith('.md') || lower.endsWith('.txt') || lower.endsWith('.rtf')) {
      openOrFocusTab({ id: `ext:${externalPath}`, label: payload.name, section: 'docs', externalFile: payload });
    } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv') || lower.endsWith('.tsv')) {
      openOrFocusTab({ id: `ext:${externalPath}`, label: payload.name, section: 'sheets', externalFile: payload });
    } else if (lower.endsWith('.ics')) {
      handleSelectSection('calendar');
    } else {
      handleSelectSection('converter');
    }
  };

  useEffect(() => {
    const onIosOpen = (e: Event): void => {
      const detail = (e as CustomEvent<{ readonly name?: string; readonly base64?: string }>).detail;
      if (!detail?.name || !detail.base64) return;
      const bin = atob(detail.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const payload: OpenFilePayload = { path: detail.name, name: detail.name, bytes };
      const lower: string = detail.name.toLowerCase();
      if (isHeic(lower)) {
        openOrFocusTab({ id: `ios:${detail.name}`, label: detail.name, section: 'converter', externalFile: payload });
      } else if (lower.endsWith('.pdf')) {
        openOrFocusTab({ id: `ios:${detail.name}`, label: detail.name, section: 'pdf', externalFile: payload });
      } else if (lower.endsWith('.epub')) {
        openOrFocusTab({ id: `ios:${detail.name}`, label: detail.name, section: 'reader', externalFile: payload });
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        openOrFocusTab({ id: `ios:${detail.name}`, label: detail.name, section: 'sheets', externalFile: payload });
      } else if (lower.endsWith('.docx') || lower.endsWith('.doc') || lower.endsWith('.md') || lower.endsWith('.txt') || lower.endsWith('.rtf')) {
        openOrFocusTab({ id: `ios:${detail.name}`, label: detail.name, section: 'docs', externalFile: payload });
      } else {
        handleSelectSection('converter');
      }
    };
    window.addEventListener('fileman:ios-open-file', onIosOpen);
    return (): void => window.removeEventListener('fileman:ios-open-file', onIosOpen);
  }, []);

  useEffect(() => {
    const api = getFilemanApi();
    if (typeof api.consumePendingOpenFiles === 'function') {
      void api.consumePendingOpenFiles().then((res) => {
        if (res.ok) {
          for (const p of res.value) {
            void openExternalFileRef.current(p);
          }
        }
      });
    }
    if (typeof api.onOpenExternalPath === 'function') {
      return api.onOpenExternalPath((p: string): void => {
        void openExternalFileRef.current(p);
      });
    }
    return undefined;
  }, []);

  const handleOpenWorkspaceFile = (entry: WorkspaceFileEntry): void => {
    if (isHeic(entry.name)) {
      void getFilemanApi().readWorkspaceBinaryFile(entry.path).then((result): void => {
        if (result.ok) openOrFocusTab({ id: 'file:' + entry.path, label: entry.name, section: 'converter', externalFile: { path: entry.path, name: entry.name, bytes: result.value } });
      });
    } else if (entry.kind === 'doc') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'docs', path: entry.path });
    } else if (entry.kind === 'sheets') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'sheets', path: entry.path });
    } else if (entry.kind === 'slides') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'slides', path: entry.path });
    } else if (entry.kind === 'whiteboard') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'whiteboard', path: entry.path });
    } else if (entry.kind === 'note') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'notes', path: entry.path });
    } else if (entry.kind === 'kanban') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'kanban', path: entry.path });
    } else if (entry.kind === 'diagram') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'diagrams', path: entry.path });
    } else if (entry.kind === 'calendar') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'calendar', path: entry.path });
    } else if (entry.kind === 'pdf') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'pdf', path: entry.path });
    } else if (entry.kind === 'epub') {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'reader', path: entry.path });
    } else {
      openOrFocusTab({ id: `file:${entry.path}`, label: entry.name, section: 'converter', path: entry.path });
    }
  };

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>): Promise<void> => {
    e.preventDefault();
    setDragOverApp(false);
    const file: File | undefined = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower: string = file.name.toLowerCase();
    if (isHeic(lower)) {
      openOrFocusTab({ id: 'drop:' + file.name + ':' + file.lastModified, label: file.name, section: 'converter', externalFile: { path: file.name, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } });
    } else if (lower.endsWith('.fmdoc.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'docs', path: file.name });
    } else if (lower.endsWith('.fmsheet.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'sheets', path: file.name });
    } else if (lower.endsWith('.fmslide.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'slides', path: file.name });
    } else if (lower.endsWith('.fmboard.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'whiteboard', path: file.name });
    } else if (lower.endsWith('.fmnote.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'notes', path: file.name });
    } else if (lower.endsWith('.fmkanban.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'kanban', path: file.name });
    } else if (lower.endsWith('.fmdiagram.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'diagrams', path: file.name });
    } else if (lower.endsWith('.fmcal.json')) {
      const txt: string = await file.text();
      await getFilemanApi().writeWorkspaceTextFile(file.name, txt);
      openOrFocusTab({ id: `file:${file.name}`, label: file.name, section: 'calendar', path: file.name });
    } else if (lower.endsWith('.ics')) {
      handleSelectSection('calendar');
    } else if (lower.endsWith('.pdf')) {
      handleSelectSection('pdf');
    } else if (lower.endsWith('.epub')) {
      handleSelectSection('reader');
    } else if (lower.endsWith('.csv') || lower.endsWith('.xlsx')) {
      handleSelectSection('sheets');
    } else if (lower.endsWith('.docx') || lower.endsWith('.md') || lower.endsWith('.txt')) {
      handleSelectSection('docs');
    } else {
      handleSelectSection('converter');
    }
  };

  const handleOpenStudyResult = async (
    externalPath: string,
    pageNumber: number,
    target: 'reader' | 'pdf',
  ): Promise<void> => {
    const res = await getFilemanApi().readAbsoluteFile(externalPath);
    if (!res.ok) return;
    const payload: OpenFilePayload = { ...res.value, readerPage: pageNumber };
    openOrFocusTab({
      id: `ext:${target}:${externalPath}`,
      label: `${payload.name} (p.${pageNumber})`,
      section: target,
      externalFile: payload,
    });
  };

  const renderSection = (
    target: WorkspaceSection,
    filePath: string | null = null,
    externalFile: OpenFilePayload | null = null,
  ): React.ReactNode => {
    switch (target) {
      case 'home':
        return (
          <ErrorBoundary sectionName="Home">
            <PdfLibrarySearch onOpen={(file: OpenFilePayload): void => {
              const id: string = 'search:' + file.path;
              setOpenTabs((tabs: readonly OpenTab[]): readonly OpenTab[] => tabs.map((tab: OpenTab): OpenTab => tab.id === id ? { ...tab, externalFile: file } : tab));
              openOrFocusTab({ id, label: file.name, section: 'reader', externalFile: file });
            }} />
            <HomeView
              onNavigate={handleSelectSection}
              active={section === 'home'}
              onOpenWorkspaceFile={handleOpenWorkspaceFile}
            />
          </ErrorBoundary>
        );
      case 'docs':
        return (
          <ErrorBoundary sectionName="Docs">
            <DocsWorkspace initialFilePath={filePath} initialExternalFile={externalFile} />
          </ErrorBoundary>
        );
      case 'slides':
        return (
          <ErrorBoundary sectionName="Slides">
            <SlidesWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'sheets':
        return (
          <ErrorBoundary sectionName="Sheets">
            <SheetsWorkspace initialFilePath={filePath} initialExternalFile={externalFile} />
          </ErrorBoundary>
        );
      case 'whiteboard':
        return (
          <ErrorBoundary sectionName="Whiteboard">
            <WhiteboardWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'notes':
        return (
          <ErrorBoundary sectionName="Notes Vault">
            <NotesWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'kanban':
        return (
          <ErrorBoundary sectionName="Kanban">
            <KanbanWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'diagrams':
        return (
          <ErrorBoundary sectionName="Diagrams Studio">
            <DiagramsWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'calendar':
        return (
          <ErrorBoundary sectionName="Calendar">
            <CalendarWorkspace initialFilePath={filePath} />
          </ErrorBoundary>
        );
      case 'pdf':
        return (
          <ErrorBoundary sectionName="PDF Studio">
            <PdfStudioWorkspace initialFilePath={filePath} initialExternalFile={externalFile} />
          </ErrorBoundary>
        );
      case 'reader':
        return (
          <ErrorBoundary sectionName="Reader">
            <ReaderWorkspace initialFilePath={filePath} initialExternalFile={externalFile} />
          </ErrorBoundary>
        );
      case 'converter':
        return (
          <ErrorBoundary sectionName="Converter">
            {externalFile && isHeic(externalFile.name) ? <HeicPreview file={externalFile} /> : <ConverterWorkspace />}
          </ErrorBoundary>
        );
      case 'organizer':
        return (
          <ErrorBoundary sectionName="Auto-Organizer">
            <OrganizerWorkspace />
          </ErrorBoundary>
        );
      case 'study':
        return (
          <ErrorBoundary sectionName="Study Search">
            <StudySearchWorkspace onOpenExternalAtPage={handleOpenStudyResult} />
          </ErrorBoundary>
        );
    }
  };

  return (
    <div
      onDragOver={(e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragOverApp(true);
      }}
      onDragLeave={() => setDragOverApp(false)}
      onDrop={(e: React.DragEvent<HTMLDivElement>) => void handleDropFiles(e)}
      className="relative flex h-dvh w-screen flex-col overflow-hidden bg-slate-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-slate-900 md:flex-row dark:bg-slate-950 dark:text-slate-100"
    >
      {dragOverApp && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-blue-600/20 backdrop-blur-[1px]">
          <div className="rounded-2xl border-2 border-dashed border-blue-500 bg-white px-8 py-5 text-sm font-semibold text-blue-700 shadow-xl dark:bg-slate-900 dark:text-sky-300">
            Drop file to open in FilemanDAL
          </div>
        </div>
      )}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col justify-between bg-white p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl dark:bg-slate-900">
            <div className="space-y-4 overflow-y-auto">
              <div className="flex items-center justify-between">
                <Logo />
                <button
                  type="button"
                  aria-label="Close mobile menu"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="grid grid-cols-2 gap-1.5" aria-label="Mobile Workspace Navigation">
                {NAV_ITEMS.map((item: NavItem) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      handleSelectSection(item.id);
                      setMobileDrawerOpen(false);
                    }}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                      section === item.id
                        ? `${ACCENT_BG[accent]} text-white shadow-sm`
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
            <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  setGlobalSearchOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <Search className="h-3.5 w-3.5" />
                Find in Files
              </button>
              <button
                type="button"
                onClick={() => setTheme((t: ThemeMode) => (t === 'light' ? 'dark' : 'light'))}
                className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <span>{theme === 'light' ? 'Light Mode' : 'Dark Mode'}</span>
                {theme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </aside>
        </div>
      )}
      {sidebarOpen ? (
      <aside className="hidden w-56 shrink-0 flex-col justify-between border-r border-slate-200 bg-white p-4 md:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="space-y-6">
          <div className="flex items-center justify-between pt-2">
            <Logo />
            <button
              type="button"
              title="Collapse sidebar (⌘\)"
              aria-label="Collapse sidebar"
              onClick={() => setSidebarOpen(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          <nav className="space-y-1" aria-label="Workspace Navigation">
            {NAV_ITEMS.map((item: NavItem) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectSection(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 ${
                  compactDensity ? 'py-1.5 text-xs' : 'py-2 text-sm'
                } font-medium transition ${
                  section === item.id
                    ? `${ACCENT_BG[accent]} text-white shadow-sm`
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1">
              {(['blue', 'indigo', 'emerald', 'rose', 'amber'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Accent ${c}`}
                  onClick={() => setAccent(c)}
                  className={`h-3.5 w-3.5 rounded-full ${ACCENT_BG[c]} ${
                    accent === c ? 'ring-2 ring-slate-400 ring-offset-1 dark:ring-offset-slate-900' : 'opacity-70'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setCompactDensity((d) => !d)}
              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              {compactDensity ? 'Compact' : 'Cozy'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setGlobalSearchOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              Find in Files
            </span>
            <kbd className="rounded bg-slate-100 px-1 text-[10px] dark:bg-slate-800">⌘⇧F</kbd>
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              Quick Jump
            </span>
            <kbd className="rounded bg-slate-100 px-1 text-[10px] dark:bg-slate-800">⌘K</kbd>
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>Shortcuts</span>
            <kbd className="rounded bg-slate-100 px-1 text-[10px] dark:bg-slate-800">⌘/</kbd>
          </button>
          <button
            type="button"
            onClick={() => setTheme((t: ThemeMode) => (t === 'light' ? 'dark' : 'light'))}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span>{theme === 'light' ? 'Light Mode' : 'Dark Mode'}</span>
            {theme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </aside>
      ) : (
      <aside className="hidden w-12 shrink-0 flex-col items-center justify-between border-r border-slate-200 bg-white py-3 md:flex dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            title="Expand sidebar (⌘\)"
            aria-label="Expand sidebar"
            onClick={() => setSidebarOpen(true)}
            className="mb-2 rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
          {NAV_ITEMS.map((item: NavItem) => (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              onClick={() => handleSelectSection(item.id)}
              className={`rounded-lg p-2 transition ${
                section === item.id
                  ? `${ACCENT_BG[accent]} text-white shadow-xs`
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {item.icon}
            </button>
          ))}
        </div>
        <button
          type="button"
          title={theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
          aria-label="Toggle theme"
          onClick={() => setTheme((t: ThemeMode) => (t === 'light' ? 'dark' : 'light'))}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {theme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2 md:hidden dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            aria-label="Open apps menu"
            onClick={() => setMobileDrawerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
          >
            <PanelLeftOpen className="h-3.5 w-3.5" />
            <span>Apps</span>
          </button>
          <div className="flex min-w-0 items-center gap-1.5 px-2">
            <Logo size={22} showWordmark={false} />
            <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
              {NAV_ITEMS.find((i) => i.id === section)?.label ?? 'filemanDAL'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Search files"
              onClick={() => setGlobalSearchOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label="Toggle theme"
              onClick={() => setTheme((t: ThemeMode) => (t === 'light' ? 'dark' : 'light'))}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {theme === 'light' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {openTabs.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-100 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900">
            {openTabs.map((tab: OpenTab) => {
              const isActive: boolean = activeTabId === tab.id && section === tab.section;
              return (
                <div
                  key={tab.id}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                    isActive
                      ? 'border-blue-400 bg-white text-blue-700 shadow-xs dark:border-sky-500 dark:bg-slate-800 dark:text-sky-300'
                      : 'border-transparent text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      activateTab(tab);
                    }}
                    className="max-w-[140px] truncate"
                  >
                    {tab.label}
                  </button>
                  {(tab.section === 'reader' || tab.section === 'pdf') && (
                    <button
                      type="button"
                      aria-label={`Open ${tab.label} in new window`}
                      title="Open in separate window"
                      onClick={() => {
                        void getFilemanApi().openReaderWindow({
                          section: tab.section === 'reader' ? 'reader' : 'pdf',
                          filePath: tab.path ?? null,
                          externalPath: tab.externalFile?.path ?? null,
                          title: tab.label,
                        });
                      }}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Pin tab ${tab.label}`}
                    onClick={() =>
                      setOpenTabs((prev) =>
                        prev.map((t) => (t.id === tab.id ? { ...t, pinned: !t.pinned } : t)),
                      )
                    }
                    className={`rounded p-0.5 ${
                      tab.pinned ? 'text-amber-500' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <Pin className="h-3 w-3" />
                  </button>
                  {!tab.pinned && (
                  <button
                    type="button"
                    aria-label={`Close tab ${tab.label}`}
                    onClick={() => {
                      setOpenTabs((prev: ReadonlyArray<OpenTab>) =>
                        prev.filter((t: OpenTab) => t.id !== tab.id),
                      );
                      if (activeTabId === tab.id) {
                        const index: number = openTabs.findIndex((item: OpenTab): boolean => item.id === tab.id);
                        const next: OpenTab | undefined = openTabs[index + 1] ?? openTabs[index - 1];
                        if (next) activateTab(next);
                        else handleSelectSection('home');
                      }
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setSplitSection((s) => (s ? null : section === 'notes' ? 'docs' : 'notes'))}
              className={`ml-auto hidden items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium md:inline-flex ${
                splitSection
                  ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                  : 'border-slate-200 text-slate-600 hover:bg-white dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              {splitSection ? 'Close Split' : 'Split View'}
            </button>
          </div>
        )}
        <div ref={splitContainerRef} className="flex min-w-0 flex-1 overflow-hidden">
          <div
            style={splitSection ? { width: `${splitRatio}%` } : undefined}
            className={splitSection ? 'min-w-0 shrink-0 overflow-auto' : 'min-w-0 flex-1 overflow-auto'}
          >
            <div hidden={section !== 'home'} data-workspace-tab="home" className="h-full overflow-auto">
              {renderSection('home')}
            </div>
            {openTabs.map((tab: OpenTab): React.JSX.Element => {
              const visible: boolean = activeTabId === tab.id;
              return (
                <div key={tab.id} hidden={!visible} data-workspace-tab={tab.id}
                  className="h-full overflow-auto"
                  onFocusCapture={(): void => setKeyboardPane('primary')}
                  onPointerDownCapture={(): void => setKeyboardPane('primary')}>
                  <WorkspaceActivity.Provider value={visible && (!splitSection || keyboardPane === 'primary')}>
                    {renderSection(tab.section, tab.path ?? null, tab.externalFile ?? null)}
                  </WorkspaceActivity.Provider>
                </div>
              );
            })}
          </div>
          {splitSection && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize split view"
                title="Drag to resize · Double-click to reset 50/50"
                onMouseDown={startSplitResize}
                onDoubleClick={() => setSplitRatio(50)}
                className="flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-slate-200 transition-colors hover:bg-blue-500 active:bg-blue-600 dark:bg-slate-800 dark:hover:bg-sky-500"
              >
                <div className="h-8 w-0.5 rounded-full bg-slate-400/70 dark:bg-slate-600" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <select
                    aria-label="Split pane workspace"
                    value={splitSection}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setSplitSection(e.target.value as WorkspaceSection)
                    }
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {NAV_ITEMS.filter((n) => n.id !== 'home').map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-medium text-slate-400">
                      {splitRatio}% / {100 - splitRatio}%
                    </span>
                    <button
                      type="button"
                      aria-label="Close split view"
                      onClick={() => setSplitSection(null)}
                      className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="min-w-0 flex-1 overflow-auto"
                  onFocusCapture={(): void => setKeyboardPane('split')}
                  onPointerDownCapture={(): void => setKeyboardPane('split')}>
                  <WorkspaceActivity.Provider value={keyboardPane === 'split'}>
                    {renderSection(splitSection)}
                  </WorkspaceActivity.Provider>
                </div>
              </div>
            </>
          )}
        </div>
        <nav
          aria-label="Mobile Bottom Navigation"
          className="flex shrink-0 items-center justify-around border-t border-slate-200 bg-white px-1 py-1 md:hidden dark:border-slate-800 dark:bg-slate-900"
        >
          {(['home', 'docs', 'sheets', 'pdf', 'reader'] as const).map((id) => {
            const item = NAV_ITEMS.find((n) => n.id === id);
            if (!item) return null;
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                aria-label={`Mobile ${item.label}`}
                onClick={() => handleSelectSection(id)}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-medium ${
                  active ? 'text-blue-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label.replace(' Studio', '')}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-medium text-slate-500 dark:text-slate-400"
          >
            <PanelLeftOpen className="h-4 w-4" />
            <span>More</span>
          </button>
        </nav>
      </div>
      {globalSearchOpen && (
        <div
          role="dialog"
          aria-label="Global File Search"
          onClick={() => setGlobalSearchOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 pt-20 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              autoFocus
              placeholder="Search inside all workspace files…"
              value={globalSearchQuery}
              onChange={(e) => setGlobalSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {globalSearchResults.map((res) => (
                <button
                  key={res.entry.path}
                  type="button"
                  onClick={() => {
                    handleOpenWorkspaceFile(res.entry);
                    setGlobalSearchOpen(false);
                  }}
                  className="flex w-full flex-col rounded-lg px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {res.entry.name}
                  </span>
                  <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {res.snippet}
                  </span>
                </button>
              ))}
              {globalSearchQuery.trim() && globalSearchResults.length === 0 && (
                <div className="py-6 text-center text-xs text-slate-400">No matching files found.</div>
              )}
            </div>
          </div>
        </div>
      )}
      {saveToast && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800 shadow-lg dark:border-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200">
          All changes are auto-saved locally
        </div>
      )}
      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={handleSelectSection}
        onToggleTheme={() => setTheme((t: ThemeMode) => (t === 'light' ? 'dark' : 'light'))}
      />
      {shortcutsOpen && (
        <div
          role="dialog"
          aria-label="Keyboard Shortcuts"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Keyboard Shortcuts
              </h2>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {[
                ['⌘K', 'Quick Jump Command Palette'],
                ['⌘⇧F', 'Search Inside All Files'],
                ['⌘\\', 'Collapse / Expand Main Sidebar'],
                ['⌘/', 'Toggle Keyboard Shortcuts'],
                ['⌘Z / ⌘⇧Z', 'Undo / Redo (All Workspaces)'],
                ['⌘D', 'Duplicate Selected Element (Slides)'],
                ['⌘G / ⌘⇧G', 'Group / Ungroup (Whiteboard)'],
                ['⌘C / ⌘V', 'Copy / Paste (Whiteboard)'],
                ['⌘F', 'Search Inside PDF (PDF Studio)'],
                ['Arrow / Tab / Enter', 'Navigate Cells (Sheets) · Nudge (Slides)'],
              ].map(([keyCombo, desc]) => (
                <div
                  key={keyCombo}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950"
                >
                  <span className="text-slate-700 dark:text-slate-300">{desc}</span>
                  <kbd className="ml-2 shrink-0 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 shadow-xs dark:bg-slate-800 dark:text-slate-200">
                    {keyCombo}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
