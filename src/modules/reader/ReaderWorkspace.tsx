import { usePdfZoom } from '../../hooks/usePdfZoom';
import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { clampReadingIndex, migrateReaderStorage, readerStorageKey, validReadingBookmarks } from './readerStorage';
import { useReaderThumbnails } from './useReaderThumbnails';
import { usePinchZoom } from '../../hooks/usePinchZoom';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { useWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FilePlus2,
  Minus,
  PanelLeft,
  Plus,
  Search,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FontPicker } from '../../components/FontPicker';
import { PdfOutlineTree } from '../../components/PdfOutlineTree';
import { type EpubChapter, parseEpub, type ParsedEpubBook } from '../../engines/epubEngine';
import { getPdfPageCount } from '../../engines/pdfEngine';
import { extractPdfOutline, extractTextFromPdf, type PdfOutlineItem, type PdfRenderedPage, renderPdfPageToCanvas, renderReaderPdfPages } from '../../engines/pdfRenderEngine';
import { getFilemanApi } from '../../services/ipcClient';
import { type OpenFilePayload } from '../../shared/ipc';
import { type Result } from '../../shared/result';

type ReaderTheme = 'paper' | 'sepia' | 'midnight';

type LoadedBook =
  | { readonly kind: 'epub'; readonly name: string; readonly path: string; readonly book: ParsedEpubBook }
  | {
      readonly kind: 'pdf';
      readonly name: string;
      readonly path: string;
      readonly bytes: Uint8Array;
      readonly pageCount: number;
      readonly textIndex: Result<ReadonlyArray<string>> | null;
    };

interface PdfCanvasPageProps {
  readonly bytes: Uint8Array;
  readonly pageNumber: number;
  readonly scale: number;
  readonly filter: string;
}

const PdfCanvasPage: React.FC<PdfCanvasPageProps> = ({ bytes, pageNumber, scale, filter }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect((): void => {
    if (ref.current) void renderPdfPageToCanvas(bytes, pageNumber, ref.current, scale);
  }, [bytes, pageNumber, scale]);

  return (
    <div
      id={`reader-pdf-page-${pageNumber}`}
      className="min-h-[320px] overflow-auto rounded-xl border border-slate-300 bg-white p-2 shadow-lg dark:border-slate-700"
    >
      <canvas ref={ref} style={{ filter }} className="block rounded-lg bg-white" />
    </div>
  );
};

interface ReaderWorkspaceProps {
  readonly initialFilePath?: string | null;
  readonly initialExternalFile?: OpenFilePayload | null;
  readonly active?: boolean;
}

export const ReaderWorkspace: React.FC<ReaderWorkspaceProps> = ({
  initialFilePath = null,
  initialExternalFile = null,
  active = true,
}) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const [loaded, setLoaded] = useState<LoadedBook | null>(null);
  const [positionIndex, updatePositionIndex] = useState<number>(0);
  const positionRef = useRef<number>(0);
  const [positionJump, setPositionJump] = useState<{ readonly index: number }>({ index: 0 });
  const setPositionIndex = (next: number | ((current: number) => number)): void => {
    const index: number = typeof next === 'function' ? next(positionRef.current) : next;
    positionRef.current = index;
    updatePositionIndex(index);
    setPositionJump({ index });
  };
  const bookRequestRef = useRef<number>(0);
  const [fontSizePx, setFontSizePx] = useState<number>(17);
  const [pdfScale, setPdfScale] = useState<number>(1.4);
  const [pdfViewMode, setPdfViewMode] = useState<'single' | 'scroll' | 'spread'>('scroll');
  const [epubScrollMode, setEpubScrollMode] = useState<boolean>(true);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true),
  );
  const [pdfLeftTab, setPdfLeftTab] = useState<'pages' | 'outline'>('pages');
  const [pdfOutline, setPdfOutline] = useState<ReadonlyArray<PdfOutlineItem>>([]);
  const [fontFamily, setFontFamily] = useState<string>('Georgia, serif');
  const [spreadMode, setSpreadMode] = useState<boolean>(false);
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>('sepia');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const bookmarkHistory: UseUndoRedoResult<ReadonlyArray<number>> = useUndoRedo<ReadonlyArray<number>>([]);
  const { value: bookmarks, set: setBookmarks, reset: resetBookmarks } = bookmarkHistory;
  const [notesText, setNotesText] = useState<string>('');
  const [showTextDrawer, setShowTextDrawer] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [autoScroll, setAutoScroll] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const rasterScale: number = usePdfZoom(readerScrollRef, pdfScale);
  const continuousPdfRef = useRef<HTMLDivElement | null>(null);
  const pdfThumbnailsRef = useRef<HTMLDivElement | null>(null);
  const readerPdfBytes: Uint8Array | undefined = loaded?.kind === 'pdf' ? loaded.bytes : undefined;
  useReaderThumbnails(pdfThumbnailsRef, readerPdfBytes, showLeftPanel && pdfLeftTab === 'pages');
  useEffect((): (() => void) | undefined => {
    if (!readerPdfBytes || pdfViewMode !== 'scroll' || !continuousPdfRef.current) return undefined;
    const canvases: HTMLCanvasElement[] = Array.from(continuousPdfRef.current.querySelectorAll('canvas'));
    const controller: AbortController = new AbortController();
    void renderReaderPdfPages(readerPdfBytes, canvases, 2, controller.signal).then((result: Result<void>): void => {
      if (!controller.signal.aborted && !result.ok) setErrorMsg(result.error.message);
    });
    return (): void => controller.abort();
  }, [readerPdfBytes, pdfViewMode]);

  const continuousEpubRef = useRef<HTMLDivElement | null>(null);
  const alignedScrollTop = useRef<number | null>(null);
  const continuousKind: 'pdf' | 'epub' | null = loaded?.kind === 'pdf' && pdfViewMode === 'scroll'
    ? 'pdf' : loaded?.kind === 'epub' && epubScrollMode ? 'epub' : null;
  const alignReadingPosition = (index: number): void => {
    const viewer: HTMLDivElement | null = readerScrollRef.current;
    const stack: HTMLDivElement | null = continuousKind === 'pdf' ? continuousPdfRef.current :
      continuousKind === 'epub' ? continuousEpubRef.current : null;
    const target: Element | undefined = stack?.children[index];
    if (!viewer) return;
    const previousScrollTop: number = viewer.scrollTop;
    viewer.scrollTop = index > 0 && target ?
      viewer.scrollTop + target.getBoundingClientRect().top - viewer.getBoundingClientRect().top : 0;
    alignedScrollTop.current = viewer.scrollTop === previousScrollTop ? null : viewer.scrollTop;
  };

  useLayoutEffect((): void => {
    alignReadingPosition(positionJump.index === positionRef.current ? positionJump.index : positionRef.current);
  }, [continuousKind, positionJump]);

  const trackReadingScroll = (): void => {
    const viewer: HTMLDivElement | null = readerScrollRef.current;
    const pages: HTMLCollection | undefined = continuousKind === 'pdf' ? continuousPdfRef.current?.children :
      continuousKind === 'epub' ? continuousEpubRef.current?.children : undefined;
    if (!viewer || !pages?.length) return;
    const alignedTop: number | null = alignedScrollTop.current;
    alignedScrollTop.current = null;
    if (viewer.scrollTop === alignedTop) return;
    const edge: number = viewer.getBoundingClientRect().top + 32;
    let first: number = 0;
    let last: number = pages.length - 1;
    while (first < last) {
      const middle: number = Math.floor((first + last) / 2);
      if ((pages[middle]?.getBoundingClientRect().bottom ?? Infinity) <= edge) first = middle + 1;
      else last = middle;
    }
    const index: number = viewer.scrollTop > 0 && viewer.scrollTop + viewer.clientHeight >= viewer.scrollHeight - 2
      ? pages.length - 1 : first;
    if (index !== positionRef.current) {
      positionRef.current = index;
      updatePositionIndex(index);
    }
  };

  usePinchZoom({
    containerRef: readerScrollRef,
    enabled: loaded !== null,
    currentZoom: loaded?.kind === 'pdf' ? pdfScale : fontSizePx / 17,
    minZoom: loaded?.kind === 'pdf' ? 0.5 : 0.7,
    maxZoom: loaded?.kind === 'pdf' ? 3.0 : 2.2,
    onZoom: (nextZoom: number): void => {
      if (loaded?.kind === 'pdf') {
        setPdfScale(nextZoom);
      } else {
        setFontSizePx(Math.round(nextZoom * 17));
      }
    },
  });

  useEffect(() => {
    if (!workspaceActive || !active || !autoScroll) return;
    const id = window.setInterval(() => {
      if (readerScrollRef.current) {
        readerScrollRef.current.scrollTop += 1;
      }
    }, 35);
    return () => window.clearInterval(id);
  }, [workspaceActive, active, autoScroll]);

  useEffect((): (() => void) | undefined => {
    const canvas: HTMLCanvasElement | null = pdfCanvasRef.current;
    if (!readerPdfBytes || pdfViewMode !== 'single' || !canvas) return undefined;
    let current: boolean = true;
    void renderPdfPageToCanvas(readerPdfBytes, positionIndex + 1, canvas, rasterScale)
      .then((result: Result<PdfRenderedPage>): void => {
        if (current) setErrorMsg(result.ok ? null : result.error.message);
      });
    return (): void => { current = false; };
  }, [readerPdfBytes, positionIndex, rasterScale, pdfViewMode]);

  useEffect(() => {
    if (!loaded) return;
    localStorage.setItem(readerStorageKey('pos', loaded.path), String(positionIndex));
  }, [loaded, positionIndex]);

  useEffect(() => {
    if (!workspaceActive || !active || !loaded) return;
    const maxIdx: number =
      loaded.kind === 'epub' ? loaded.book.chapters.length - 1 : loaded.pageCount - 1;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input, textarea, select'))) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPositionIndex((p: number) => Math.min(maxIdx, p + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPositionIndex((p: number) => Math.max(0, p - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive, active, loaded]);

  const loadBook = async (file: OpenFilePayload, isSourceCurrent: () => boolean): Promise<void> => {
    const request: number = ++bookRequestRef.current;
    const isCurrent = (): boolean => isSourceCurrent() && request === bookRequestRef.current;
    migrateReaderStorage(localStorage, file.name, file.path);
    const savedPosRaw: string | null = localStorage.getItem(readerStorageKey('pos', file.path));
    const savedPos: number = Math.max(0, Math.floor(Number(savedPosRaw) || 0));
    const savedBmRaw: string | null = localStorage.getItem(readerStorageKey('bm', file.path));
    let savedBm: ReadonlyArray<number> = [];
    if (savedBmRaw) {
      try {
        const parsedBm: unknown = JSON.parse(savedBmRaw);
        if (Array.isArray(parsedBm)) {
          savedBm = parsedBm.filter((n): n is number => typeof n === 'number');
        }
      } catch {
        savedBm = [];
      }
    }
    const restoreBookState = (count: number): void => {
      resetBookmarks(validReadingBookmarks(savedBm, count));
      setNotesText(localStorage.getItem(readerStorageKey('notes', file.path)) ?? '');
    };

    if (file.name.toLowerCase().endsWith('.pdf')) {
      const countRes = await getPdfPageCount(file.bytes);
      if (!isCurrent()) return;
      if (!countRes.ok) {
        setErrorMsg(countRes.error.message);
        return;
      }
      restoreBookState(countRes.value);
      setPdfOutline([]);
      setPdfLeftTab('pages');
      setLoaded({
        kind: 'pdf',
        name: file.name,
        path: file.path,
        bytes: file.bytes,
        pageCount: countRes.value,
        textIndex: null,
      });
      setPositionIndex(clampReadingIndex(file.readerPage === undefined ? savedPos : file.readerPage - 1, countRes.value));
      setErrorMsg(null);
      const outlineRes: Awaited<ReturnType<typeof extractPdfOutline>> = await extractPdfOutline(file.bytes);
      if (!isCurrent()) return;
      if (outlineRes.ok) setPdfOutline(outlineRes.value);
      const textRes: Awaited<ReturnType<typeof extractTextFromPdf>> = await extractTextFromPdf(file.bytes);
      if (!isCurrent()) return;
      setLoaded((previous: LoadedBook | null): LoadedBook | null =>
        previous?.kind === 'pdf' && previous.bytes === file.bytes
          ? { ...previous, textIndex: textRes }
          : previous);
      return;
    }

    const parsed = await parseEpub(file.bytes);
    if (!isCurrent()) return;
    if (!parsed.ok) {
      setErrorMsg(parsed.error.message);
      return;
    }
    restoreBookState(parsed.value.chapters.length);
    setLoaded({ kind: 'epub', name: file.name, path: file.path, book: parsed.value });
    setPositionIndex(clampReadingIndex(savedPos, parsed.value.chapters.length));
    setErrorMsg(null);
  };

  const handleOpenBook = async (): Promise<void> => {
    const res: Result<ReadonlyArray<OpenFilePayload>> = await getFilemanApi().openExternalFileDialog(
      [{ name: 'Ebooks & PDFs', extensions: ['epub', 'pdf'] }],
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;

    await loadBook(file, (): boolean => true);
  };

  useEffect((): (() => void) | undefined => {
    if (!initialFilePath) return undefined;
    let active: boolean = true;
    void (async (): Promise<void> => {
      const result: Result<Uint8Array> = await getFilemanApi().readWorkspaceBinaryFile(initialFilePath);
      if (!active) return;
      if (!result.ok) {
        setErrorMsg(result.error.message);
        return;
      }
      await loadBook({ name: initialFilePath.split('/').at(-1) ?? initialFilePath, path: initialFilePath, bytes: result.value }, (): boolean => active);
    })();
    return (): void => { active = false; };
  }, [initialFilePath]);

  useEffect((): (() => void) | undefined => {
    if (!initialExternalFile) return undefined;
    let mounted = true;
    void loadBook(initialExternalFile, (): boolean => mounted);
    return (): void => { mounted = false; };
  }, [initialExternalFile]);

  const toggleBookmark = (): void => {
    if (!loaded) return;
    const next: ReadonlyArray<number> = bookmarks.includes(positionIndex)
      ? bookmarks.filter((b: number) => b !== positionIndex)
      : [...bookmarks, positionIndex].sort((a: number, b: number) => a - b);
    setBookmarks(next);
  };

  useWorkspaceUndo(bookmarkHistory.undo, bookmarkHistory.redo);
  const bookmarkPath: string | undefined = loaded?.path;
  useEffect((): void => {
    if (bookmarkPath) {
      localStorage.setItem(readerStorageKey('bm', bookmarkPath), JSON.stringify(bookmarks));
    }
  }, [bookmarkPath, bookmarks]);

  const handleSearch = (): void => {
    if (!loaded || searchQuery.trim().length === 0) return;
    const q: string = searchQuery.trim().toLowerCase();

    if (loaded.kind === 'epub') {
      const foundIdx: number = loaded.book.chapters.findIndex(
        (ch: EpubChapter) =>
          ch.title.toLowerCase().includes(q) || ch.htmlContent.toLowerCase().includes(q),
      );
      if (foundIdx >= 0) {
        setPositionIndex(foundIdx);
        setErrorMsg(null);
      } else {
        setErrorMsg(`No matches for "${searchQuery}" in EPUB.`);
      }
    } else {
      if (!loaded.textIndex?.ok) {
        setErrorMsg(loaded.textIndex?.error.message ?? 'PDF text is still loading. Try again shortly.');
        return;
      }
      const foundIdx: number = loaded.textIndex.value.findIndex((txt: string) =>
        txt.toLowerCase().includes(q),
      );
      if (foundIdx >= 0) {
        setPositionIndex(foundIdx);
        setErrorMsg(null);
      } else {
        setErrorMsg(`No matches for "${searchQuery}" in PDF.`);
      }
    }
  };

  const themeClasses: Record<ReaderTheme, { readonly bg: string; readonly card: string }> = {
    paper: { bg: 'bg-slate-100', card: 'bg-white text-slate-900 border-slate-200' },
    sepia: { bg: 'bg-amber-50', card: 'bg-amber-50/90 text-amber-950 border-amber-200' },
    midnight: { bg: 'bg-slate-950', card: 'bg-slate-900 text-slate-100 border-slate-800' },
  };

  const activeChapter: EpubChapter | undefined =
    loaded?.kind === 'epub' ? loaded.book.chapters[positionIndex] : undefined;

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:flex-wrap md:gap-3 md:px-6 md:py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center gap-2 md:gap-3">
          {loaded && (
            <button
              type="button"
              aria-label="Toggle reader sidebar"
              aria-expanded={showLeftPanel}
              onClick={() => setShowLeftPanel((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <PanelLeft className="h-4 w-4" />
              <span>{loaded?.kind === 'epub' ? 'Chapters' : 'Pages / Outline'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleOpenBook()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Open EPUB / PDF
          </button>
          <button
            type="button"
            aria-label="Open in new window"
            title="Open Reader in a separate window"
            onClick={(): void => {
              void getFilemanApi().openReaderWindow({
                section: 'reader',
                filePath: initialFilePath,
                externalPath: !initialFilePath && loaded?.path ? loaded.path : null,
                title: loaded ? (loaded.kind === 'epub' ? loaded.book.title : loaded.name) : null,
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            New Window
          </button>
          {loaded && (
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {loaded.kind === 'epub' ? loaded.book.title : loaded.name}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {loaded.kind === 'epub'
                  ? loaded.book.author
                  : `PDF · Page ${positionIndex + 1} of ${loaded.pageCount}`}
              </div>
            </div>
          )}
        </div>

        {loaded && (
        <div className="flex shrink-0 flex-nowrap items-center gap-2 md:flex-wrap">
            <div className="flex items-center gap-1">
              <input
                type="text"
                placeholder="Search book…"
                value={searchQuery}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === 'Enter') handleSearch();
                }}
                className="w-36 rounded-lg border border-slate-200 px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                aria-label="Search book"
                onClick={handleSearch}
                className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Toggle bookmark"
                onClick={toggleBookmark}
                className={`rounded-lg border p-1.5 ${
                  bookmarks.includes(positionIndex)
                    ? 'border-amber-400 bg-amber-50 text-amber-600 dark:bg-amber-950/60'
                    : 'border-slate-200 text-slate-500 dark:border-slate-700'
                }`}
              >
                <Bookmark className="h-3.5 w-3.5" />
              </button>
            </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-200 p-0.5 text-[11px] dark:border-slate-700">
            {(['paper', 'sepia', 'midnight'] as const).map((t: ReaderTheme) => (
              <button
                key={t}
                type="button"
                onClick={() => setReaderTheme(t)}
                className={`rounded-md px-2 py-1 capitalize ${
                  readerTheme === t
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSpreadMode((s: boolean) => !s)}
            className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
              spreadMode
                ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            {spreadMode ? '2-Col Spread' : '1-Col'}
          </button>
          <FontPicker compact value={fontFamily} onChange={setFontFamily} />
          {loaded && (
            <button
              type="button"
              onClick={() => setAutoScroll((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                autoScroll
                  ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              {autoScroll ? 'Pause Scroll' : 'Auto-Scroll'}
            </button>
          )}
          {loaded && (
            <button
              type="button"
              onClick={() => {
                if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
                if (isSpeaking) {
                  window.speechSynthesis.cancel();
                  setIsSpeaking(false);
                  return;
                }
                const textToSpeak: string =
                  loaded.kind === 'pdf'
                    ? (loaded.textIndex?.ok ? loaded.textIndex.value[positionIndex] : undefined) ?? ''
                    : (activeChapter?.htmlContent ?? '').replace(/<[^>]+>/g, ' ');
                if (!textToSpeak.trim()) return;
                const utter = new SpeechSynthesisUtterance(textToSpeak);
                utter.onend = (): void => setIsSpeaking(false);
                setIsSpeaking(true);
                window.speechSynthesis.speak(utter);
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                isSpeaking
                  ? 'border-rose-500 bg-rose-50 text-rose-700'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              {isSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              {isSpeaking ? 'Stop' : 'Read Aloud'}
            </button>
          )}
          {loaded?.kind === 'pdf' ? (
            <>
              <select
                aria-label="PDF view mode"
                value={pdfViewMode}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setPdfViewMode(e.target.value as 'single' | 'scroll' | 'spread')
                }
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="single">Single Page</option>
                <option value="scroll">Vertical Scroll</option>
                <option value="spread">2-Page Spread</option>
              </select>
              <button
                type="button"
                onClick={() => setPdfScale(1.55)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium dark:border-slate-700"
              >
                Fit Width
              </button>
              <button
                type="button"
                onClick={() => setShowTextDrawer((v: boolean) => !v)}
                className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                  showTextDrawer
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                Text Layer
              </button>
              <button
                type="button"
                aria-label="Zoom out PDF"
                onClick={() => setPdfScale((z: number) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {Math.round((pdfScale / 1.4) * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in PDF"
                onClick={() => setPdfScale((z: number) => Math.min(3, Number((z + 0.15).toFixed(2))))}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-label="Decrease font size"
                onClick={() => setFontSizePx((s: number) => Math.max(13, s - 1))}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {fontSizePx}px
              </span>
              <button
                type="button"
                aria-label="Increase font size"
                onClick={() => setFontSizePx((s: number) => Math.min(26, s + 1))}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
        )}
      </header>

      {errorMsg && (
        <div className="border-b border-red-200 bg-red-50 px-6 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {loaded && showLeftPanel && (
          <aside className="absolute inset-y-0 left-0 z-30 w-64 shrink-0 space-y-4 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3 shadow-xl md:static md:z-auto md:w-60 md:shadow-none dark:border-slate-800 dark:bg-slate-950">
            {loaded.kind === 'pdf' && (
              <div className="space-y-2">
                <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-semibold dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setPdfLeftTab('pages')}
                    className={`flex-1 rounded-md py-1 transition ${
                      pdfLeftTab === 'pages'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Pages ({loaded.pageCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfLeftTab('outline')}
                    className={`flex-1 rounded-md py-1 transition ${
                      pdfLeftTab === 'outline'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Outline{pdfOutline.length > 0 ? ` (${pdfOutline.length})` : ''}
                  </button>
                <button type="button" aria-label="Close pages sidebar" title="Close pages sidebar" onClick={(): void => setShowLeftPanel(false)} className="shrink-0 rounded-md px-2 py-1 text-lg leading-none text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800">×</button>
                </div>
                {pdfLeftTab === 'outline' ? (
                  <PdfOutlineTree
                    items={pdfOutline}
                    currentPage={positionIndex + 1}
                    onSelectPage={(pNum: number): void => setPositionIndex(pNum - 1)}
                  />
                ) : (
                <div ref={pdfThumbnailsRef} className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {Array.from({ length: loaded.pageCount }, (_v, idx: number) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPositionIndex(idx)}
                      className={`w-full space-y-1 rounded-lg border p-1.5 text-center text-[11px] font-medium transition ${
                        idx === positionIndex
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex h-24 min-w-0 items-center justify-center">
                        <canvas
                          data-reader-thumbnail={idx + 1}
                          width={0}
                          height={0}
                          aria-hidden="true"
                          className="block h-full w-20 max-h-full max-w-full rounded object-contain"
                        />
                      </div>
                      <div>Page {idx + 1}</div>
                    </button>
                  ))}
                </div>
                )}
              </div>
            )}

            {loaded.kind === 'epub' && (
              <div>
                <SidebarCloseButton panel="chapters sidebar" onClose={(): void => setShowLeftPanel(false)} />
                <div className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Chapters ({loaded.book.chapters.length})
                </div>
                <div className="space-y-1">
                  {loaded.book.chapters.map((ch: EpubChapter, idx: number) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setPositionIndex(idx)}
                      className={`w-full rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                        idx === positionIndex
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {ch.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {bookmarks.length > 0 && (
              <div>
                <div className="mb-2 px-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Bookmarks
                </div>
                <div className="space-y-1">
                  {bookmarks.map((bm: number) => (
                    <button
                      key={bm}
                      type="button"
                      onClick={() => setPositionIndex(bm)}
                      className="w-full rounded-lg px-2.5 py-1.5 text-left text-xs text-amber-700 hover:bg-amber-100/60 dark:text-amber-300 dark:hover:bg-slate-800"
                    >
                      {loaded.kind === 'epub' ? `Chapter ${bm + 1}` : `Page ${bm + 1}`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 px-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Reading Notes
              </div>
              <textarea
                rows={5}
                placeholder="Jot down notes for this book…"
                value={notesText}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                  const val: string = e.target.value;
                  setNotesText(val);
                  localStorage.setItem(readerStorageKey('notes', loaded.path), val);
                }}
                className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const md: string = `# Reading Notes: ${loaded.name}\n\n## Bookmarks\n${
                    bookmarks.length > 0
                      ? bookmarks.map((b) => `- ${loaded.kind === 'epub' ? 'Chapter' : 'Page'} ${b + 1}`).join('\n')
                      : '- None'
                  }\n\n## Notes\n${notesText || '_No notes yet._'}\n`;
                  await getFilemanApi().saveExternalFileDialog(
                    `${loaded.name.replace(/\.[^.]+$/, '')}-notes.md`,
                    [{ name: 'Markdown', extensions: ['md'] }],
                    new TextEncoder().encode(md),
                  );
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Export Notes (.md)
              </button>
            </div>
          </aside>
        )}

        <main ref={readerScrollRef} onScroll={trackReadingScroll} className={`flex-1 overflow-y-auto p-4 md:p-8 ${themeClasses[readerTheme].bg}`}>
          {!loaded ? (
            <div className="mx-auto mt-10 max-w-md rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center md:mt-16 md:p-10 dark:border-slate-700 dark:bg-slate-900">
              <BookOpen className="mx-auto mb-3 h-8 w-8 text-emerald-600" />
              <p className="text-sm text-slate-700 dark:text-slate-300">
                Open any local <code>.epub</code> or <code>.pdf</code> book to read offline with
                bookmarks, search, and reading themes.
              </p>
            </div>
          ) : loaded.kind === 'epub' && activeChapter ? (
            <div className="mx-auto max-w-5xl space-y-4">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>
                  Chapter {positionIndex + 1} of {loaded.book.chapters.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEpubScrollMode((v) => !v)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {epubScrollMode ? 'Continuous Scroll' : 'Single Chapter'}
                  </button>
                  <span>
                    {Math.round(((positionIndex + 1) / Math.max(1, loaded.book.chapters.length)) * 100)}% read
                  </span>
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{
                    width: `${Math.round(((positionIndex + 1) / Math.max(1, loaded.book.chapters.length)) * 100)}%`,
                  }}
                />
              </div>
              {epubScrollMode ? (
                <div ref={continuousEpubRef} className="space-y-6">
                  {loaded.book.chapters.map((ch, idx) => (
                    <article
                      key={ch.id || idx}
                      id={`reader-epub-ch-${idx}`}
                      style={{ fontSize: `${fontSizePx}px`, fontFamily }}
                      className={`mx-auto rounded-xl border p-10 leading-relaxed shadow-sm ${
                        spreadMode ? 'max-w-5xl columns-2 gap-10' : 'max-w-3xl'
                      } ${themeClasses[readerTheme].card}`}
                      dangerouslySetInnerHTML={{ __html: ch.htmlContent }}
                    />
                  ))}
                </div>
              ) : (
                <article
                  style={{ fontSize: `${fontSizePx}px`, fontFamily }}
                  className={`mx-auto rounded-xl border p-10 leading-relaxed shadow-sm ${
                    spreadMode ? 'max-w-5xl columns-2 gap-10' : 'max-w-3xl'
                  } ${themeClasses[readerTheme].card}`}
                  dangerouslySetInnerHTML={{ __html: activeChapter.htmlContent }}
                />
              )}
            </div>
          ) : (
            <div className="mx-auto flex max-w-4xl flex-col items-center space-y-4">
              <div className="flex w-full items-center justify-between text-[11px] font-medium text-slate-500">
                <span>
                  Page {positionIndex + 1} of {loaded.kind === 'pdf' ? loaded.pageCount : 1}
                </span>
                <span>
                  {Math.round(
                    ((positionIndex + 1) / Math.max(1, loaded.kind === 'pdf' ? loaded.pageCount : 1)) * 100,
                  )}
                  % read
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{
                    width: `${Math.round(
                      ((positionIndex + 1) / Math.max(1, loaded.kind === 'pdf' ? loaded.pageCount : 1)) * 100,
                    )}%`,
                  }}
                />
              </div>
              {pdfViewMode === 'scroll' && loaded.kind === 'pdf' ? (
                <div ref={continuousPdfRef} className="flex flex-col items-center gap-6">
                  {Array.from({ length: loaded.pageCount }, (_value: unknown, index: number): React.JSX.Element => (
                    <div key={index} id={`reader-pdf-page-${index + 1}`} className="min-h-[320px] overflow-auto rounded-xl border border-slate-300 bg-white p-2 shadow-lg dark:border-slate-700">
                      <canvas
                        aria-label={`Reader PDF page ${index + 1}`}
                        className="block rounded-lg bg-white"
                        style={{ filter: readerTheme === 'midnight' ? 'invert(0.9) hue-rotate(180deg)' :
                          readerTheme === 'sepia' ? 'sepia(0.28) contrast(0.98)' : 'none' }}
                      />
                    </div>
                  ))}
                </div>
              ) : pdfViewMode === 'spread' && loaded.kind === 'pdf' ? (
                <div className="flex flex-wrap items-start justify-center gap-4">
                  <PdfCanvasPage
                    bytes={loaded.bytes}
                    pageNumber={positionIndex + 1}
                    scale={rasterScale}
                    filter={
                      readerTheme === 'midnight'
                        ? 'invert(0.9) hue-rotate(180deg)'
                        : readerTheme === 'sepia'
                          ? 'sepia(0.28) contrast(0.98)'
                          : 'none'
                    }
                  />
                  {positionIndex + 2 <= loaded.pageCount && (
                    <PdfCanvasPage
                      bytes={loaded.bytes}
                      pageNumber={positionIndex + 2}
                      scale={rasterScale}
                      filter={
                        readerTheme === 'midnight'
                          ? 'invert(0.9) hue-rotate(180deg)'
                          : readerTheme === 'sepia'
                            ? 'sepia(0.28) contrast(0.98)'
                            : 'none'
                      }
                    />
                  )}
                </div>
              ) : (
                <div className="overflow-auto rounded-xl border border-slate-300 bg-white p-2 shadow-xl dark:border-slate-700">
                  <canvas
                    ref={pdfCanvasRef}
                    style={{
                      filter:
                        readerTheme === 'midnight'
                          ? 'invert(0.9) hue-rotate(180deg)'
                          : readerTheme === 'sepia'
                            ? 'sepia(0.28) contrast(0.98)'
                            : 'none',
                    }}
                    className="block rounded-lg bg-white"
                  />
                </div>
              )}
              {showTextDrawer && loaded.kind === 'pdf' && (
                <div className="w-full rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <div className="mb-1.5 font-semibold text-slate-500 uppercase">
                    Selectable Page {positionIndex + 1} Text
                  </div>
                  <p className="select-text whitespace-pre-wrap leading-relaxed">
                    {loaded.textIndex?.ok ? loaded.textIndex.value[positionIndex] ?? '' :
                      loaded.textIndex?.error.message ?? 'Loading selectable text…'}
                  </p>
                </div>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={positionIndex <= 0}
                  onClick={() => setPositionIndex((p: number) => Math.max(0, p - 1))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Page</span>
                  <input
                    type="number"
                    min={1}
                    max={loaded.kind === 'pdf' ? loaded.pageCount : 1}
                    value={positionIndex + 1}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const target: number = Number(e.target.value);
                      const maxP: number = loaded.kind === 'pdf' ? loaded.pageCount : 1;
                      if (!Number.isNaN(target) && target >= 1 && target <= maxP) {
                        setPositionIndex(target - 1);
                      }
                    }}
                    className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                  <span>of {loaded.kind === 'pdf' ? loaded.pageCount : 1}</span>
                </div>
                <button
                  type="button"
                  disabled={loaded.kind === 'pdf' && positionIndex >= loaded.pageCount - 1}
                  onClick={() =>
                    setPositionIndex((p: number) =>
                      loaded.kind === 'pdf' ? Math.min(loaded.pageCount - 1, p + 1) : p,
                    )
                  }
                  className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
