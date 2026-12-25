import { usePdfZoom } from '../../hooks/usePdfZoom';
import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { pickImages } from '../../services/heic';
import { useWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  ExternalLink,
  EyeOff,
  FileArchive,
  FilePlus2,
  Hash,
  Highlighter,
  Info,
  Layers,
  Minimize2,
  MousePointer,
  PanelLeft,
  PanelRight,
  PenTool,
  Redo2,
  RotateCw,
  Scissors,
  Search,
  Signature,
  Square,
  Stamp,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { replaceExistingPdfText } from '../../engines/pdfExistingText';
import { fitPdfScale, type PageDimensions } from '../../engines/viewerLayout';
import { zipNamedFiles } from '../../engines/imageEngine';
import {
  addBatesNumberingToPdf,
  addDrawStrokeToPdf,
  addHighlightAnnotationToPdf,
  addPageNumbersToPdf,
  addRedactRectToPdf,
  addShapeAnnotationToPdf,
  addTextAnnotationsToPdf,
  addWatermarkToPdf,
  addWhiteoutRectToPdf,
  cropPdfPages,
  fillPdfFormFields,
  flattenPdfAnnotations,
  getPdfDocumentSummary,
  getPdfFormFields,
  getPdfPageCount,
  insertBlankPageToPdf,
  mergePdfs,
  parsePageList,
  type PdfDrawPoint,
  type PdfFormFieldEntry,
  type PdfMetadata,
  removePdfPages,
  reorderPdfPages,
  rotatePdfPages,
  setPdfMetadata,
  slicePdf,
  splitPdfToSinglePages,
  stampImageOnPdf,
} from '../../engines/pdfEngine';
import {
  compressPdf,
  formatPdfCompressionSummary,
  type PdfCompressionPreset,
} from '../../engines/pdfCompressionEngine';
import {
  extractPdfOutline,
  extractTextFromPdf,
  findExistingPdfText,
  getPdfPageCountWithPassword,
  openPdfPageRenderer,
  type PdfOutlineItem,
  type PdfPageRenderer,
  pdfToPngImages,
  pointOnPdfCanvas,
} from '../../engines/pdfRenderEngine';
import { useReaderThumbnails } from '../reader/useReaderThumbnails';
import { PdfOutlineTree } from '../../components/PdfOutlineTree';
import { usePinchZoom } from '../../hooks/usePinchZoom';
import { getFilemanApi } from '../../services/ipcClient';
import { type OpenFilePayload } from '../../shared/ipc';
import { type Result } from '../../shared/result';
import { type PdfToolMode } from '../../shared/stateMachines';

import { PdfInlineTextLayer, transitionPdfTextEditor, type PdfInlineText, type PdfTextEditorEvent, type PdfTextEditorState } from './PdfInlineTextLayer';

interface PdfRevision {
  readonly bytes: Uint8Array;
  readonly baseBytes: Uint8Array;
  readonly annotations: readonly PdfInlineText[];
}

interface PdfHistory {
  readonly current: PdfRevision | null;
  readonly undo: readonly PdfRevision[];
  readonly redo: readonly PdfRevision[];
}

interface PdfStudioPageProps {
  readonly renderer: PdfPageRenderer | null;
  readonly pageNumber: number;
  readonly scale: number;
  readonly onActivate: (event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number) => void;
  readonly onDoubleClick: (event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number) => void;
  readonly onSelect: (pageNumber: number) => void;
  readonly textLayer: React.ReactNode;
  readonly textMode: boolean;
}

const PdfStudioPage: React.FC<PdfStudioPageProps> = ({
  renderer,
  pageNumber,
  scale,
  onActivate,
  onDoubleClick,
  onSelect,
  textLayer,
  textMode,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect((): (() => void) | undefined => {
    if (!ref.current || !renderer) return undefined;
    const controller: AbortController = new AbortController();
    void renderer.render(pageNumber, ref.current, scale, true, controller.signal);
    return (): void => { controller.abort(); };
  }, [renderer, pageNumber, scale]);

  return (
    <div
      id={`pdf-studio-page-${pageNumber}`}
      className="cursor-pointer space-y-1 text-center"
      title={textMode ? `Click to type on page ${pageNumber}` : 'In View mode, double-click existing text to edit it'}
    >
      <div className="relative min-h-[300px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-md hover:border-blue-400 dark:border-slate-700">
        <div className="relative">
          <canvas ref={ref} aria-label={`PDF page ${pageNumber} canvas`} className={`block bg-white ${textMode ? 'cursor-text' : 'cursor-pointer'}`} onClick={(event: React.MouseEvent<HTMLCanvasElement>): void => onActivate(event, pageNumber)} onDoubleClick={(event: React.MouseEvent<HTMLCanvasElement>): void => onDoubleClick(event, pageNumber)} />
          {textLayer}
        </div>
      </div>
      <button type="button" onClick={(): void => onSelect(pageNumber)} className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Select page {pageNumber}</button>
    </div>
  );
};

interface PdfStudioWorkspaceProps {
  readonly initialFilePath?: string | null;
  readonly initialExternalFile?: OpenFilePayload | null;
}

export const PdfStudioWorkspace: React.FC<PdfStudioWorkspaceProps> = ({
  initialFilePath = null,
  initialExternalFile = null,
}) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const [history, updateHistory] = useState<PdfHistory>({ current: null, undo: [], redo: [] });
  const historyRef = useRef<PdfHistory>(history);
  const pdfBytes: Uint8Array | null = history.current?.bytes ?? null;
  const displayBytes: Uint8Array | null = history.current?.baseBytes ?? null;
  const undoStack: readonly PdfRevision[] = history.undo;
  const redoStack: readonly PdfRevision[] = history.redo;
  const [manualZoom, setManualZoom] = useState<number>(1);
  const [zoomMode, setZoomMode] = useState<'width' | 'page' | 'manual'>('width');
  const [viewerSize, setViewerSize] = useState<PageDimensions>({ width: 0, height: 0 });
  const [pageSize, setPageSize] = useState<PageDimensions>({ width: 612, height: 792 });
  const pdfViewerRef = useRef<HTMLElement | null>(null);
  const zoomScale: number = zoomMode === 'manual' ? manualZoom : fitPdfScale(viewerSize, pageSize, zoomMode);
  const rasterScale: number = usePdfZoom(pdfViewerRef, zoomScale);
  const changeZoom = (step: number): void => {
    setManualZoom(Math.max(0.2, Math.min(3, zoomScale + step)));
    setZoomMode('manual');
  };
  usePinchZoom({
    containerRef: pdfViewerRef,
    enabled: pdfBytes !== null,
    currentZoom: zoomScale,
    minZoom: 0.2,
    maxZoom: 3.0,
    onZoom: (nextZoom: number): void => {
      setManualZoom(nextZoom);
      setZoomMode('manual');
    },
  });
  const [showToolsPanel, setShowToolsPanel] = useState<boolean>(false);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true),
  );
  const [leftPanelTab, setLeftPanelTab] = useState<'pages' | 'outline'>('pages');
  const leftPanelRef = useRef<HTMLElement | null>(null);
  const [pageRenderer, setPageRenderer] = useState<PdfPageRenderer | null>(null);
  const [outlineItems, setOutlineItems] = useState<ReadonlyArray<PdfOutlineItem>>([]);
  const [scrollMode, setScrollMode] = useState<'continuous' | 'single'>('continuous');
  const [textEditor, setTextEditor] = useState<PdfTextEditorState>({ status: 'idle' });
  const textEditorRef = useRef<PdfTextEditorState>(textEditor);

  const changeTextEditor = (event: PdfTextEditorEvent): boolean => {
    const next: Result<PdfTextEditorState> = transitionPdfTextEditor(textEditorRef.current, event);
    if (!next.ok) return false;
    textEditorRef.current = next.value;
    setTextEditor(next.value);
    return true;
  };

  const setHistory = (next: PdfHistory): void => {
    historyRef.current = next;
    updateHistory(next);
  };

  const setRevision = (next: PdfRevision, replaceDocument: boolean = false): void => {
    const previous: PdfHistory = historyRef.current;
    setHistory({
      current: next,
      undo: previous.current && !replaceDocument ? [...previous.undo.slice(-14), previous.current] : [],
      redo: [],
    });
  };

  const setPdfBytes = (next: Uint8Array, replaceDocument: boolean = false): void => {
    changeTextEditor({ type: 'cancel' });
    setRevision({ bytes: next, baseBytes: next, annotations: [] }, replaceDocument);
  };

  const refreshPageCount = async (revision: PdfRevision): Promise<void> => {
    const count: Result<number> = await getPdfPageCount(revision.bytes);
    if (count.ok && historyRef.current.current === revision) {
      setPageCount(count.value);
      setCurrentPage((page: number): number => Math.min(page, count.value));
    }
  };

  const handleUndoPdf = (): void => {
    const current: PdfHistory = historyRef.current;
    const previous: PdfRevision | undefined = current.undo.at(-1);
    if (!current.current || !previous) return;
    changeTextEditor({ type: 'cancel' });
    setHistory({ current: previous, undo: current.undo.slice(0, -1), redo: [current.current, ...current.redo] });
    void refreshPageCount(previous);
    setNotice('Undid last PDF change.');
  };

  const handleRedoPdf = (): void => {
    const current: PdfHistory = historyRef.current;
    const next: PdfRevision | undefined = current.redo[0];
    if (!current.current || !next) return;
    changeTextEditor({ type: 'cancel' });
    setHistory({ current: next, undo: [...current.undo, current.current], redo: current.redo.slice(1) });
    void refreshPageCount(next);
    setNotice('Redid PDF change.');
  };
  useWorkspaceUndo(handleUndoPdf, handleRedoPdf);
  const [fileName, setFileName] = useState<string>('No PDF loaded');
  const [externalPath, setExternalPath] = useState<string | null>(initialExternalFile?.path ?? null);
  const [pdfPassword, setPdfPassword] = useState<string | undefined>(undefined);
  const [pendingEncryptedPdf, setPendingEncryptedPdf] = useState<OpenFilePayload | null>(null);
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [pageCount, setPageCount] = useState<number>(0);
  const [pdfCompressionPreset, setPdfCompressionPreset] = useState<PdfCompressionPreset>('medium');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageJump, setPageJump] = useState<{ readonly page: number } | null>(null);
  const pendingRenderedJump = useRef<number | null>(null);
  const goToPage = (page: number): void => {
    pendingRenderedJump.current = page === currentPage ? null : page;
    setCurrentPage(page);
    setPageJump({ page });
  };

  const alignPageInViewer = (page: number): void => {
    const viewer: HTMLElement | null = pdfViewerRef.current;
    if (!viewer) return;
    const target: HTMLElement | null = viewer.querySelector<HTMLElement>(`[id="pdf-studio-page-${page}"]`);
    const top: number = target
      ? viewer.scrollTop + target.getBoundingClientRect().top - viewer.getBoundingClientRect().top
      : 0;
    viewer.scrollTop = top;
  };

  useLayoutEffect((): (() => void) | undefined => {
    if (!pageJump || pageJump.page !== currentPage) return undefined;
    const viewer: HTMLElement | null = pdfViewerRef.current;
    const stack: Element | null | undefined = viewer?.querySelector(`[id="pdf-studio-page-${pageJump.page}"]`)?.parentElement;
    alignPageInViewer(pageJump.page);
    if (!viewer || !stack || typeof ResizeObserver === 'undefined') return undefined;
    const observer: ResizeObserver = new ResizeObserver((): void => alignPageInViewer(pageJump.page));
    observer.observe(stack);
    const stop = (): void => observer.disconnect();
    viewer.addEventListener('wheel', stop);
    viewer.addEventListener('pointerdown', stop);
    viewer.addEventListener('keydown', stop);
    return (): void => {
      stop();
      viewer.removeEventListener('wheel', stop);
      viewer.removeEventListener('pointerdown', stop);
      viewer.removeEventListener('keydown', stop);
    };
  }, [pageJump, currentPage]);

  const [toolMode, setToolMode] = useState<PdfToolMode>('view');
  const [sliceStart, setSliceStart] = useState<number>(1);
  const [sliceEnd, setSliceEnd] = useState<number>(1);
  const [pagesInput, setPagesInput] = useState<string>('1');
  const [watermarkText, setWatermarkText] = useState<string>('CONFIDENTIAL');
  const [cropMargin, setCropMargin] = useState<number>(24);
  const [metadata, setMetadata] = useState<PdfMetadata>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
  });
  const [pendingStampImage, setPendingStampImage] = useState<{
    readonly bytes: Uint8Array;
    readonly mimeType: 'image/png' | 'image/jpeg';
  } | null>(null);
  const [showSigPad, setShowSigPad] = useState<boolean>(false);
  const [showFormPanel, setShowFormPanel] = useState<boolean>(false);
  const [formFields, setFormFields] = useState<ReadonlyArray<PdfFormFieldEntry>>([]);
  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchMatches, setSearchMatches] = useState<ReadonlyArray<{ readonly page: number; readonly snippet: string }>>([]);
  const [dragPreviewRect, setDragPreviewRect] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const strokePointsRef = useRef<PdfDrawPoint[]>([]);
  const sigDrawingRef = useRef<boolean>(false);
  const dragBoxRef = useRef<{
    readonly startClientX: number;
    readonly startClientY: number;
    readonly startPdfX: number;
    readonly startPdfY: number;
    readonly endPdfX: number;
    readonly endPdfY: number;
  } | null>(null);

  useEffect(() => {
    if (!workspaceActive) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (pdfBytes) {
          e.preventDefault();
          setSearchOpen(true);
        }
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive, pdfBytes, searchOpen]);

  const handleSearchPdf = async (query: string): Promise<void> => {
    setSearchQuery(query);
    if (!pdfBytes || query.trim().length === 0) {
      setSearchMatches([]);
      return;
    }
    const res = await extractTextFromPdf(pdfBytes);
    if (!res.ok) {
      setNotice(res.error.message);
      return;
    }
    const q: string = query.trim().toLowerCase();
    const matches: Array<{ readonly page: number; readonly snippet: string }> = [];
    res.value.forEach((pageText: string, idx: number) => {
      const lower: string = pageText.toLowerCase();
      const pos: number = lower.indexOf(q);
      if (pos >= 0) {
        const start: number = Math.max(0, pos - 24);
        const end: number = Math.min(pageText.length, pos + q.length + 36);
        matches.push({ page: idx + 1, snippet: pageText.slice(start, end) });
      }
    });
    setSearchMatches(matches);
  };

  useEffect((): (() => void) | undefined => {
    const viewer: HTMLElement | null = pdfViewerRef.current;
    if (!viewer || typeof ResizeObserver === 'undefined') return undefined;
    const observer: ResizeObserver = new ResizeObserver((): void => {
      const width: number = viewer.clientWidth;
      const height: number = viewer.clientHeight;
      setViewerSize((previous: typeof viewerSize): typeof viewerSize =>
        previous.width === width && previous.height === height ? previous : { width, height });
    });
    observer.observe(viewer);
    return (): void => observer.disconnect();
  }, []);

  useEffect((): (() => void) | undefined => {
    if (!displayBytes) {
      setPageRenderer(null);
      return undefined;
    }
    let active: boolean = true;
    let openedRenderer: PdfPageRenderer | undefined;
    void openPdfPageRenderer(displayBytes, pdfPassword).then((res): void => {
      if (!active) {
        if (res.ok) void res.value.close();
        return;
      }
      if (!res.ok) {
        setPageRenderer(null);
        setNotice(res.error.message);
        return;
      }
      openedRenderer = res.value;
      setPageRenderer(res.value);
    });
    return (): void => {
      active = false;
      setPageRenderer(null);
      if (openedRenderer) void openedRenderer.close();
    };
  }, [displayBytes, pdfPassword]);

  useReaderThumbnails(
    leftPanelRef,
    (displayBytes ?? pdfBytes) ?? undefined,
    Boolean(pdfBytes && pageCount > 0 && showLeftPanel && leftPanelTab === 'pages'),
    pdfPassword,
    pageCount,
  );

  useEffect((): (() => void) | undefined => {
    if (!pageRenderer || !canvasRef.current) return undefined;
    const canvas: HTMLCanvasElement = canvasRef.current;
    const controller: AbortController = new AbortController();
    void (async (): Promise<void> => {
      const result = await pageRenderer.render(currentPage, canvas, rasterScale, true, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.ok) setNotice(result.error.message);
      else {
        const width: number = Math.round(result.value.originalWidth * 100) / 100;
        const height: number = Math.round(result.value.originalHeight * 100) / 100;
        setPageSize((previous: typeof pageSize): typeof pageSize =>
          previous.width === width && previous.height === height ? previous : { width, height });
        if (pendingRenderedJump.current === currentPage) {
          pendingRenderedJump.current = null;
          alignPageInViewer(currentPage);
        }
      }
    })();
    return (): void => { controller.abort(); };
  }, [pageRenderer, currentPage, rasterScale, scrollMode]);

  const startPageText = (event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number): void => {
    const point: ReturnType<typeof pointOnPdfCanvas> = pointOnPdfCanvas(event.currentTarget, event.clientX, event.clientY);
    if (!point || textEditorRef.current.status !== 'idle') return;
    changeTextEditor({
      type: 'edit',
      draft: { ...point, id: crypto.randomUUID(), pageIndex: pageNumber - 1, text: '', fontSize: 16, colorHex: '#0F172A' },
    });
  };

  const startExistingTextEdit = (event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number): void => {
    const revision: PdfRevision | null = historyRef.current.current;
    if (toolMode !== 'view' || !revision || textEditorRef.current.status !== 'idle') return;
    const hit: ReturnType<typeof findExistingPdfText> = findExistingPdfText(
      revision.baseBytes, pageNumber, event.currentTarget, event.clientX, event.clientY,
    );
    if (!hit.ok) {
      setNotice(hit.error.message);
      return;
    }
    const { text, left, top, fontSize, appearance, width } = hit.value;
    changeTextEditor({ type: 'edit', draft: {
      id: crypto.randomUUID(), pageIndex: pageNumber - 1, originalText: text, text, left, top,
      x: 0, y: 0, fontSize, appearance, originalWidth: width, colorHex: '#0F172A',
    } });
  };

  const savePageText = async (): Promise<void> => {
    const current: PdfTextEditorState = textEditorRef.current;
    const revision: PdfRevision | null = historyRef.current.current;
    if (!revision || current.status !== 'editing') return;
    const draft: PdfInlineText = current.draft;
    if (draft.originalText !== undefined) {
      if (draft.originalText === draft.text) {
        changeTextEditor({ type: 'cancel' });
        return;
      }
      if (!changeTextEditor({ type: 'save' })) return;
      const base: Result<Uint8Array> = await replaceExistingPdfText(
        revision.baseBytes, draft.pageIndex, draft.originalText, draft.text,
      );
      const output: Result<Uint8Array> = base.ok
        ? await addTextAnnotationsToPdf(base.value, revision.annotations)
        : base;
      const latest: PdfTextEditorState = textEditorRef.current;
      if (historyRef.current.current !== revision || latest.status !== 'saving' || latest.draft !== draft) return;
      if (base.ok && output.ok) {
        setRevision({ ...revision, bytes: output.value, baseBytes: base.value });
        changeTextEditor({ type: 'complete' });
      } else {
        if (!output.ok) setNotice(output.error.message);
        changeTextEditor({ type: 'fail' });
      }
      return;
    }
    const existing: PdfInlineText | undefined = revision.annotations.find((item: PdfInlineText): boolean => item.id === draft.id);
    if ((!draft.text.trim() && !existing) || existing?.text === draft.text) {
      changeTextEditor({ type: 'cancel' });
      return;
    }
    if (!changeTextEditor({ type: 'save' })) return;
    const annotations: readonly PdfInlineText[] = existing
      ? revision.annotations.flatMap((item: PdfInlineText): PdfInlineText[] => item.id !== draft.id ? [item] : draft.text.trim() ? [draft] : [])
      : [...revision.annotations, draft];
    const result: Result<Uint8Array> = await addTextAnnotationsToPdf(revision.baseBytes, annotations);
    if (historyRef.current.current !== revision || textEditorRef.current.status !== 'saving' ||
      textEditorRef.current.draft !== draft) return;
    if (!result.ok) {
      changeTextEditor({ type: 'fail' });
      setNotice(result.error.message);
      return;
    }
    setRevision({ ...revision, bytes: result.value, annotations });
    changeTextEditor({ type: 'complete' });
  };

  const renderPageText = (pageNumber: number): React.JSX.Element => (
    <PdfInlineTextLayer
      pageNumber={pageNumber}
      scale={zoomScale}
      editable={toolMode === 'annotate-text'}
      annotations={history.current?.annotations ?? []}
      state={textEditor}
      onEdit={(draft: PdfInlineText): void => {
        changeTextEditor({ type: 'edit', draft });
      }}
      onChange={(text: string): void => { changeTextEditor({ type: 'change', text }); }}
      onSave={(): void => { void savePageText(); }}
      onCancel={(): void => { changeTextEditor({ type: 'cancel' }); }}
    />
  );

  const loadPdfFile = async (
    file: OpenFilePayload,
    isCurrent: () => boolean,
    password?: string,
  ): Promise<void> => {
    const summaryRes = await getPdfDocumentSummary(file.bytes);
    if (!isCurrent()) return;
    if (!summaryRes.ok) {
      const msg: string = summaryRes.error.message.toLowerCase();
      if (msg.includes('encrypt') || msg.includes('password')) {
        const pwRes = await getPdfPageCountWithPassword(file.bytes, password);
        if (!isCurrent()) return;
        if (pwRes.ok) {
          setPendingEncryptedPdf(null);
          setPdfPassword(password);
          setPdfBytes(file.bytes, true);
          setFileName(file.name);
          setPageCount(pwRes.value);
          setCurrentPage(Math.max(1, Math.min(file.readerPage ?? 1, pwRes.value)));
          setSliceStart(1);
          setSliceEnd(pwRes.value);
          void extractPdfOutline(file.bytes, password).then((oRes) => {
            if (isCurrent() && oRes.ok) {
              setOutlineItems(oRes.value);
              setLeftPanelTab(oRes.value.length > 0 ? 'outline' : 'pages');
            }
          });
          setNotice(`Unlocked "${file.name}" (${pwRes.value} pages, read-only encrypted PDF).`);
          return;
        }
        setPendingEncryptedPdf(file);
        setNotice(password ? 'Incorrect PDF password. Try again.' : `"${file.name}" is password-protected. Enter the password below to unlock.`);
        return;
      }
      setNotice(summaryRes.error.message);
      return;
    }

    setPendingEncryptedPdf(null);
    setPdfPassword(undefined);
    setMetadata(summaryRes.value.metadata);

    const totalPages: number = summaryRes.value.pageCount;
    setPdfBytes(file.bytes, true);
    setFileName(file.name);
    setPageCount(totalPages);
    const targetPage: number = Math.max(1, Math.min(file.readerPage ?? 1, totalPages));
    setCurrentPage(targetPage);
    if (targetPage > 1) {
      window.setTimeout(() => {
        document.getElementById(`pdf-studio-page-${targetPage}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
    setSliceStart(1);
    setSliceEnd(totalPages);
    void extractPdfOutline(file.bytes).then((oRes) => {
      if (isCurrent() && oRes.ok) {
        setOutlineItems(oRes.value);
        setLeftPanelTab(oRes.value.length > 0 ? 'outline' : 'pages');
      }
    });
    setNotice(`Loaded "${file.name}" (${totalPages} pages).`);
  };

  const handleOpenPdf = async (): Promise<void> => {
    const res: Result<ReadonlyArray<OpenFilePayload>> = await getFilemanApi().openExternalFileDialog(
      [{ name: 'PDF Files', extensions: ['pdf'] }],
      false,
    );
    if (!res.ok) {
      setNotice(res.error.message);
      return;
    }
    const file: OpenFilePayload | undefined = res.value[0];
    if (!file) return;

    setExternalPath(file.path);
    await loadPdfFile(file, (): boolean => true);
  };

  useEffect((): (() => void) | undefined => {
    if (!initialFilePath) return undefined;
    let active: boolean = true;
    void (async (): Promise<void> => {
      const result: Result<Uint8Array> = await getFilemanApi().readWorkspaceBinaryFile(initialFilePath);
      if (!active) return;
      if (!result.ok) {
        setNotice(result.error.message);
        return;
      }
      await loadPdfFile({ name: initialFilePath.split('/').at(-1) ?? initialFilePath, path: initialFilePath, bytes: result.value }, (): boolean => active);
    })();
    return (): void => { active = false; };
  }, [initialFilePath]);

  useEffect((): (() => void) | undefined => {
    if (!initialExternalFile) return undefined;
    let active: boolean = true;
    setExternalPath(initialExternalFile.path);
    void loadPdfFile(initialExternalFile, (): boolean => active);
    return (): void => { active = false; };
  }, [initialExternalFile]);

  const toPdfCoordinates = (
    e: React.MouseEvent<HTMLCanvasElement>,
  ): { readonly x: number; readonly y: number } | null => {
    if (!canvasRef.current) return null;
    const rect: DOMRect = canvasRef.current.getBoundingClientRect();
    return {
      x: Math.max(5, (e.clientX - rect.left) / zoomScale),
      y: Math.max(5, (rect.height - (e.clientY - rect.top)) / zoomScale),
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (!canvasRef.current) return;
    if (
      toolMode === 'crop' ||
      toolMode === 'redact' ||
      toolMode === 'whiteout' ||
      toolMode === 'draw-rect' ||
      toolMode === 'draw-arrow'
    ) {
      const rect: DOMRect = canvasRef.current.getBoundingClientRect();
      const sx: number = e.clientX - rect.left;
      const sy: number = e.clientY - rect.top;
      const pdfX: number = sx / zoomScale;
      const pdfY: number = sy / zoomScale;
      dragBoxRef.current = {
        startClientX: sx,
        startClientY: sy,
        startPdfX: pdfX,
        startPdfY: pdfY,
        endPdfX: pdfX,
        endPdfY: pdfY,
      };
      setDragPreviewRect({ x: sx, y: sy, width: 0, height: 0 });
      return;
    }
    if (toolMode !== 'draw') return;
    const pt = toPdfCoordinates(e);
    if (!pt) return;
    isDrawingRef.current = true;
    strokePointsRef.current = [pt];
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (dragBoxRef.current && canvasRef.current) {
      const rect: DOMRect = canvasRef.current.getBoundingClientRect();
      const cx: number = e.clientX - rect.left;
      const cy: number = e.clientY - rect.top;
      dragBoxRef.current = {
        ...dragBoxRef.current,
        endPdfX: cx / zoomScale,
        endPdfY: cy / zoomScale,
      };
      setDragPreviewRect({
        x: Math.min(dragBoxRef.current.startClientX, cx),
        y: Math.min(dragBoxRef.current.startClientY, cy),
        width: Math.abs(cx - dragBoxRef.current.startClientX),
        height: Math.abs(cy - dragBoxRef.current.startClientY),
      });
      return;
    }
    if (toolMode !== 'draw' || !isDrawingRef.current || !canvasRef.current) return;
    const pt = toPdfCoordinates(e);
    if (!pt) return;
    strokePointsRef.current.push(pt);
    const ctx = canvasRef.current.getContext('2d');
    const prev = strokePointsRef.current[strokePointsRef.current.length - 2];
    if (ctx && prev) {
      const rect = canvasRef.current.getBoundingClientRect();
      ctx.save();
      ctx.scale(canvasRef.current.width / rect.width, canvasRef.current.height / rect.height);
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(prev.x * zoomScale, rect.height - prev.y * zoomScale);
      ctx.lineTo(pt.x * zoomScale, rect.height - pt.y * zoomScale);
      ctx.stroke();
      ctx.restore();
    }
  };

  const handleCanvasMouseUp = async (): Promise<void> => {
    if (dragBoxRef.current && pdfBytes && canvasRef.current) {
      const box = dragBoxRef.current;
      dragBoxRef.current = null;
      setDragPreviewRect(null);
      const minX: number = Math.min(box.startPdfX, box.endPdfX);
      const minY: number = Math.min(box.startPdfY, box.endPdfY);
      const w: number = Math.abs(box.endPdfX - box.startPdfX);
      const h: number = Math.abs(box.endPdfY - box.startPdfY);
      if (w < 8 && h < 8) return;

      if (toolMode === 'redact') {
        const res = await addRedactRectToPdf(pdfBytes, {
          pageIndex: currentPage - 1,
          x: minX,
          y: minY,
          width: w,
          height: h,
        });
        if (res.ok) {
          setPdfBytes(res.value);
          setNotice(`Applied a visual blackout on page ${currentPage}. The underlying content remains in the PDF.`);
        } else {
          setNotice(res.error.message);
        }
      } else if (toolMode === 'whiteout') {
        const res = await addWhiteoutRectToPdf(pdfBytes, {
          pageIndex: currentPage - 1,
          x: minX,
          y: minY,
          width: w,
          height: h,
        });
        if (res.ok) {
          setPdfBytes(res.value);
          setNotice(`Applied whiteout eraser on page ${currentPage}.`);
        } else {
          setNotice(res.error.message);
        }
      } else if (toolMode === 'draw-rect' || toolMode === 'draw-arrow') {
        const res = await addShapeAnnotationToPdf(pdfBytes, {
          pageIndex: currentPage - 1,
          kind: toolMode === 'draw-rect' ? 'rect' : 'arrow',
          x: box.startPdfX,
          y: box.startPdfY,
          endX: box.endPdfX,
          endY: box.endPdfY,
        });
        if (res.ok) {
          setPdfBytes(res.value);
          setNotice(`Added ${toolMode === 'draw-rect' ? 'rectangle' : 'arrow'} to page ${currentPage}.`);
        } else {
          setNotice(res.error.message);
        }
      } else if (toolMode === 'crop') {
        const rect: DOMRect = canvasRef.current.getBoundingClientRect();
        const pageW: number = rect.width / zoomScale;
        const pageH: number = rect.height / zoomScale;
        const res = await cropPdfPages(
          pdfBytes,
          {
            left: Math.max(0, minX),
            top: Math.max(0, minY),
            right: Math.max(0, pageW - (minX + w)),
            bottom: Math.max(0, pageH - (minY + h)),
          },
          currentPage - 1,
        );
        if (res.ok) {
          setPdfBytes(res.value);
          setToolMode('view');
          setNotice(`Cropped page ${currentPage} to selection.`);
        } else {
          setNotice(res.error.message);
        }
      }
      return;
    }
    if (toolMode !== 'draw' || !isDrawingRef.current || !pdfBytes) return;
    isDrawingRef.current = false;
    const points: ReadonlyArray<PdfDrawPoint> = strokePointsRef.current;
    strokePointsRef.current = [];
    if (points.length < 2) return;
    const res = await addDrawStrokeToPdf(pdfBytes, currentPage - 1, points, '#2563EB', 2.5);
    if (res.ok) {
      setPdfBytes(res.value);
      setNotice(`Saved freehand drawing on page ${currentPage}.`);
    } else {
      setNotice(res.error.message);
    }
  };

  const handleCanvasClick = async (e: React.MouseEvent<HTMLCanvasElement>): Promise<void> => {
    if (!pdfBytes || toolMode === 'view' || toolMode === 'draw') return;
    if (toolMode === 'annotate-text') {
      startPageText(e, currentPage);
      return;
    }
    const pt = toPdfCoordinates(e);
    if (!pt) return;

    if (toolMode === 'highlight') {
      const updated = await addHighlightAnnotationToPdf(pdfBytes, {
        pageIndex: currentPage - 1,
        x: Math.max(10, pt.x - 60),
        y: Math.max(10, pt.y - 10),
        width: 140,
        height: 22,
      });
      if (updated.ok) {
        setPdfBytes(updated.value);
        setNotice(`Added highlight to page ${currentPage}.`);
      } else {
        setNotice(updated.error.message);
      }
    } else if (toolMode === 'insert-image' && pendingStampImage) {
      const updated = await stampImageOnPdf(
        pdfBytes,
        currentPage - 1,
        pendingStampImage.bytes,
        pendingStampImage.mimeType,
        { x: pt.x, y: pt.y, width: 150, height: 64 },
      );
      if (updated.ok) {
        setPdfBytes(updated.value);
        setNotice(`Stamped signature/image on page ${currentPage}.`);
      } else {
        setNotice(updated.error.message);
      }
    }
  };

  const handleMergePdfs = async (): Promise<void> => {
    const res = await getFilemanApi().openExternalFileDialog(
      [{ name: 'PDF Files', extensions: ['pdf'] }],
      true,
    );
    if (!res.ok || res.value.length < 2) {
      setNotice('Select at least 2 PDF files to merge.');
      return;
    }
    const merged = await mergePdfs(res.value.map((f) => f.bytes));
    if (!merged.ok) {
      setNotice(merged.error.message);
      return;
    }
    const countRes = await getPdfPageCount(merged.value);
    setPdfBytes(merged.value, true);
    setFileName('merged-document.pdf');
    setPageCount(countRes.ok ? countRes.value : 0);
    setCurrentPage(1);
    setNotice(`Merged ${res.value.length} PDFs successfully.`);
  };

  const handleSlicePdf = async (): Promise<void> => {
    if (!pdfBytes) return;
    const sliced = await slicePdf(pdfBytes, sliceStart, sliceEnd);
    if (!sliced.ok) {
      setNotice(sliced.error.message);
      return;
    }
    const saved = await getFilemanApi().saveExternalFileDialog(
      `sliced-${sliceStart}-${sliceEnd}-${fileName}`,
      [{ name: 'PDF', extensions: ['pdf'] }],
      sliced.value,
    );
    setNotice(saved.ok ? `Sliced PDF saved to ${saved.value}` : saved.error.message);
  };

  const handleExportZipImages = async (): Promise<void> => {
    if (!pdfBytes) return;
    const imgs = await pdfToPngImages(pdfBytes, 1.5);
    if (!imgs.ok) {
      setNotice(imgs.error.message);
      return;
    }
    const zipped = await zipNamedFiles(imgs.value);
    if (!zipped.ok) {
      setNotice(zipped.error.message);
      return;
    }
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${fileName.replace(/\.pdf$/i, '')}-pages.zip`,
      [{ name: 'ZIP Archive', extensions: ['zip'] }],
      zipped.value,
    );
    setNotice(
      saved.ok ? `Exported ${imgs.value.length} PNG pages to ${saved.value}` : saved.error.message,
    );
  };

  const handleSavePdf = async (): Promise<void> => {
    if (!pdfBytes) return;
    const saved = await getFilemanApi().saveExternalFileDialog(
      fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`,
      [{ name: 'PDF', extensions: ['pdf'] }],
      pdfBytes,
    );
    setNotice(saved.ok ? `Saved PDF to ${saved.value}` : saved.error.message);
  };

  const handleApplySignatureFromPad = async (): Promise<void> => {
    if (!sigCanvasRef.current) return;
    const blob: Blob | null = await new Promise<Blob | null>((resolve) =>
      sigCanvasRef.current?.toBlob(resolve, 'image/png'),
    );
    if (!blob) return;
    const buf: ArrayBuffer = await blob.arrayBuffer();
    setPendingStampImage({ bytes: new Uint8Array(buf), mimeType: 'image/png' });
    setShowSigPad(false);
    setToolMode('insert-image');
    setNotice('Signature ready — click anywhere on the PDF page to place it.');
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:flex-wrap md:gap-3 md:px-6 md:py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center gap-2 md:gap-3">
          {pdfBytes && (
              <button
                type="button"
                onClick={() => setShowLeftPanel((v: boolean) => !v)}
                aria-label="Toggle PDF thumbnails"
                aria-expanded={showLeftPanel}
                title={showLeftPanel ? 'Hide page thumbnails' : 'Show page thumbnails'}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <PanelLeft className="h-3.5 w-3.5" />
                <span>Pages / Outline</span>
              </button>
          )}
          <button
            type="button"
            onClick={() => void handleOpenPdf()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Open PDF
          </button>
          <button
            type="button"
            onClick={() => void handleMergePdfs()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Layers className="h-3.5 w-3.5" />
            Merge PDFs
          </button>
          <button
            type="button"
            aria-label="Open PDF in new window"
            title="Open PDF in a separate window"
            onClick={(): void => {
              void getFilemanApi().openReaderWindow({
                section: 'pdf',
                filePath: initialFilePath,
                externalPath: !initialFilePath ? externalPath : null,
                title: pdfBytes ? fileName : null,
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            New Window
          </button>
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{fileName}</span>
        </div>

        {pdfBytes && (
        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 md:flex-wrap">
          <button
            type="button"
            onClick={() => setToolMode('view')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'view'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <MousePointer className="h-3.5 w-3.5" />
            View
          </button>
          <button
            type="button"
            onClick={() => setToolMode('annotate-text')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'annotate-text'
                ? 'bg-rose-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Type className="h-3.5 w-3.5" />
            Text
          </button>
          <button
            type="button"
            onClick={() => setToolMode('highlight')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'highlight'
                ? 'bg-amber-500 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
            Highlight
          </button>
          <button
            type="button"
            onClick={() => setToolMode('draw')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'draw'
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            Draw
          </button>
          <button
            type="button"
            onClick={() => setToolMode('draw-rect')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'draw-rect'
                ? 'bg-rose-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Square className="h-3.5 w-3.5" />
            Rect
          </button>
          <button
            type="button"
            onClick={() => setToolMode('draw-arrow')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'draw-arrow'
                ? 'bg-rose-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
            Arrow
          </button>
          <button
            type="button"
            title="Visually covers the page. Underlying PDF content remains."
            onClick={() => setToolMode('redact')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'redact'
                ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            Blackout
          </button>
          <button
            type="button"
            onClick={() => setToolMode('whiteout')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'whiteout'
                ? 'bg-slate-200 text-slate-900 ring-1 ring-slate-400'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            Whiteout
          </button>
          <button
            type="button"
            onClick={() => setToolMode('crop')}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'crop'
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Crop className="h-3.5 w-3.5" />
            Drag Crop
          </button>
          <button
            type="button"
            onClick={() => setShowSigPad(true)}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              toolMode === 'insert-image'
                ? 'bg-violet-600 text-white'
                : 'border border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Signature className="h-3.5 w-3.5" />
            Sign
          </button>
              <button
                type="button"
                onClick={(): void => setShowToolsPanel((visible: boolean): boolean => !visible)}
                aria-expanded={showToolsPanel}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <PanelRight className="h-3.5 w-3.5" />
                {showToolsPanel ? 'Hide PDF tools' : 'Show PDF tools'}
              </button>
              <select
                aria-label="PDF fit"
                value={zoomMode}
                onChange={(event: React.ChangeEvent<HTMLSelectElement>): void => {
                  const value: string = event.target.value;
                  if (value === 'width' || value === 'page') setZoomMode(value);
                }}
                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="width">Fit width</option>
                <option value="page">Fit page</option>
                <option value="manual" disabled>Custom zoom</option>
              </select>
              <button
                type="button"
                onClick={() => setScrollMode((m) => (m === 'continuous' ? 'single' : 'continuous'))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {scrollMode === 'continuous' ? 'Continuous Scroll' : 'Single Page'}
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen((v: boolean) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                  searchOpen
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                    : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                }`}
              >
                <Search className="h-3.5 w-3.5" />
                Find
              </button>
              <button
                type="button"
                aria-label="Undo PDF change"
                title="Undo (⌘Z)"
                disabled={undoStack.length === 0}
                onClick={handleUndoPdf}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
              >
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </button>
              <button
                type="button"
                aria-label="Redo PDF change"
                title="Redo (⌘⇧Z)"
                disabled={redoStack.length === 0}
                onClick={handleRedoPdf}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
              >
                <Redo2 className="h-3.5 w-3.5" />
                Redo
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={(): void => changeZoom(-0.15)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={(): void => changeZoom(0.15)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await insertBlankPageToPdf(pdfBytes, currentPage);
                  if (res.ok) {
                    const cnt = await getPdfPageCount(res.value);
                    setPdfBytes(res.value);
                    setPageCount(cnt.ok ? cnt.value : pageCount + 1);
                    setCurrentPage(currentPage + 1);
                    setNotice(`Inserted blank page after page ${currentPage}.`);
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                + Blank Page
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await flattenPdfAnnotations(pdfBytes);
                  if (res.ok) {
                    setPdfBytes(res.value);
                    setNotice('Flattened PDF form fields and annotations.');
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Flatten
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const nextOpen: boolean = !showFormPanel;
                  setShowFormPanel(nextOpen);
                  if (nextOpen) {
                    const res = await getPdfFormFields(pdfBytes);
                    if (res.ok) {
                      setFormFields(res.value);
                      const map: Record<string, string | boolean> = {};
                      res.value.forEach((f) => {
                        map[f.name] = f.value;
                      });
                      setFormValues(map);
                    }
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                  showFormPanel
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                    : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                }`}
              >
                Forms
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await addBatesNumberingToPdf(pdfBytes, 'DOC-', 1);
                  if (res.ok) {
                    setPdfBytes(res.value);
                    setNotice('Added Bates numbering (DOC-0001…) to all pages.');
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Bates #
              </button>
              <button
                type="button"
                onClick={() => void handleExportZipImages()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FileArchive className="h-3.5 w-3.5" />
                ZIP PNGs
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const splitRes = await splitPdfToSinglePages(pdfBytes);
                  if (!splitRes.ok) {
                    setNotice(splitRes.error.message);
                    return;
                  }
                  const files = splitRes.value.map((bytes: Uint8Array, idx: number) => ({
                    name: `${fileName.replace(/\.pdf$/i, '')}-page-${idx + 1}.pdf`,
                    bytes,
                  }));
                  const zipped = await zipNamedFiles(files);
                  if (!zipped.ok) {
                    setNotice(zipped.error.message);
                    return;
                  }
                  const saved = await getFilemanApi().saveExternalFileDialog(
                    `${fileName.replace(/\.pdf$/i, '')}-pages.zip`,
                    [{ name: 'ZIP Archive', extensions: ['zip'] }],
                    zipped.value,
                  );
                  setNotice(saved.ok ? `Exported split PDFs to ${saved.value}` : saved.error.message);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Split ZIP
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const txtRes = await extractTextFromPdf(pdfBytes);
                  if (!txtRes.ok) {
                    setNotice(txtRes.error.message);
                    return;
                  }
                  const mdContent: string = txtRes.value
                    .map((pageTxt: string, idx: number) => `## Page ${idx + 1}\n\n${pageTxt}`)
                    .join('\n\n---\n\n');
                  const saved = await getFilemanApi().saveExternalFileDialog(
                    `${fileName.replace(/\.pdf$/i, '')}.md`,
                    [{ name: 'Markdown', extensions: ['md', 'txt'] }],
                    new TextEncoder().encode(mdContent),
                  );
                  setNotice(saved.ok ? `Exported text to ${saved.value}` : saved.error.message);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                PDF→MD
              </button>
              <button
                type="button"
                disabled={textEditor.status === 'saving'}
                onClick={(): void => { void handleSavePdf(); }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
              >
                <Download className="h-3.5 w-3.5" />
                Save PDF
              </button>
        </div>
        )}
      </header>

      {showFormPanel && pdfBytes && (
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-3 text-xs dark:border-slate-800 dark:bg-slate-950">
          {formFields.length === 0 ? (
            <span className="text-slate-500">No interactive AcroForm fields detected in this PDF.</span>
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              {formFields.map((field) => (
                <label key={field.name} className="space-y-1">
                  <span className="block font-medium text-slate-700 dark:text-slate-300">
                    {field.name}
                  </span>
                  {field.kind === 'checkbox' ? (
                    <input
                      type="checkbox"
                      checked={Boolean(formValues[field.name])}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setFormValues((prev) => ({ ...prev, [field.name]: e.target.checked }))
                      }
                    />
                  ) : (
                    <input
                      type="text"
                      value={String(formValues[field.name] ?? '')}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                  )}
                </label>
              ))}
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await fillPdfFormFields(pdfBytes, formValues);
                  if (res.ok) {
                    setPdfBytes(res.value);
                    setNotice('Applied AcroForm field values to PDF.');
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700"
              >
                Apply Form Fields
              </button>
            </div>
          )}
        </div>
      )}

      {searchOpen && pdfBytes && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              void handleSearchPdf(e.target.value)
            }
            placeholder="Search text inside PDF (Cmd+F)…"
            className="w-64 rounded-md border border-slate-300 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          {searchMatches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500">{searchMatches.length} page match(es):</span>
              {searchMatches.map((m) => (
                <button
                  key={m.page}
                  type="button"
                  onClick={(): void => goToPage(m.page)}
                  title={m.snippet}
                  className="rounded border border-blue-300 bg-blue-50 px-2 py-0.5 font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-sky-300"
                >
                  Page {m.page}
                </button>
              ))}
            </div>
          )}
          {searchQuery.trim().length > 0 && searchMatches.length === 0 && (
            <span className="text-slate-400">No matches found</span>
          )}
        </div>
      )}

      {pdfBytes && toolMode === 'view' && (
        <p className="border-b border-slate-200 px-6 py-1.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
          Double-click existing text to edit it. Press Enter to apply.
        </p>
      )}
      {toolMode === 'annotate-text' && (
        <p className="border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
          Click the page to type. Click added text to edit it. Enter applies changes and Esc cancels.
        </p>
      )}

      {showSigPad && (
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-200 bg-slate-50 px-6 py-3 dark:border-slate-800 dark:bg-slate-950">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Draw your signature below:
            </div>
            <canvas
              ref={sigCanvasRef}
              width={280}
              height={90}
              onMouseDown={(e: React.MouseEvent<HTMLCanvasElement>) => {
                sigDrawingRef.current = true;
                const ctx = sigCanvasRef.current?.getContext('2d');
                const rect = sigCanvasRef.current?.getBoundingClientRect();
                if (ctx && rect) {
                  ctx.strokeStyle = '#0F172A';
                  ctx.lineWidth = 2.5;
                  ctx.beginPath();
                  ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
                }
              }}
              onMouseMove={(e: React.MouseEvent<HTMLCanvasElement>) => {
                if (!sigDrawingRef.current) return;
                const ctx = sigCanvasRef.current?.getContext('2d');
                const rect = sigCanvasRef.current?.getBoundingClientRect();
                if (ctx && rect) {
                  ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
                  ctx.stroke();
                }
              }}
              onMouseUp={() => {
                sigDrawingRef.current = false;
              }}
              className="cursor-crosshair rounded border border-slate-300 bg-white"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => void handleApplySignatureFromPad()}
              className="rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700"
            >
              Use Drawn Signature
            </button>
            <button
              type="button"
              onClick={async (): Promise<void> => {
                const res = await pickImages(
                  [{ name: 'Signature Image', extensions: ['png', 'jpg', 'jpeg'] }],
                  false,
                );
                if (res.ok && res.value[0]) {
                  const f = res.value[0];
                  setPendingStampImage({
                    bytes: f.bytes,
                    mimeType: f.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
                  });
                  setShowSigPad(false);
                  setToolMode('insert-image');
                  setNotice('Image ready — click on the PDF page to stamp it.');
                }
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              Upload PNG/JPG
            </button>
            <button
              type="button"
              onClick={() => setShowSigPad(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      {pendingEncryptedPdf && (
        <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs dark:border-amber-900/60 dark:bg-amber-950/40">
          <span className="font-semibold text-amber-800 dark:text-amber-200">
            Unlock &ldquo;{pendingEncryptedPdf.name}&rdquo;:
          </span>
          <input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && passwordInput) {
                void loadPdfFile(pendingEncryptedPdf, () => true, passwordInput);
              }
            }}
            placeholder="Enter PDF password…"
            className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => void loadPdfFile(pendingEncryptedPdf, () => true, passwordInput)}
            className="rounded bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
          >
            Unlock PDF
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingEncryptedPdf(null);
              setPasswordInput('');
            }}
            className="text-amber-700 hover:underline dark:text-amber-300"
          >
            Cancel
          </button>
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {pdfBytes && pageCount > 0 && showLeftPanel && (
          <aside ref={leftPanelRef} className="absolute inset-y-0 left-0 z-30 w-60 shrink-0 space-y-2 overflow-y-auto border-r border-slate-200 bg-slate-50 p-2.5 shadow-xl md:static md:z-auto md:w-56 md:shadow-none dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-semibold dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setLeftPanelTab('pages')}
                className={`flex-1 rounded-md py-1 transition ${
                  leftPanelTab === 'pages'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Pages ({pageCount})
              </button>
              <button
                type="button"
                onClick={() => setLeftPanelTab('outline')}
                className={`flex-1 rounded-md py-1 transition ${
                  leftPanelTab === 'outline'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Outline{outlineItems.length > 0 ? ` (${outlineItems.length})` : ''}
              </button>
                <button type="button" aria-label="Close pages sidebar" title="Close pages sidebar" onClick={(): void => setShowLeftPanel(false)} className="shrink-0 rounded-md px-2 py-1 text-lg leading-none text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-slate-800">×</button>
            </div>
            {leftPanelTab === 'outline' ? (
              <PdfOutlineTree
                items={outlineItems}
                currentPage={currentPage}
                onSelectPage={goToPage}
              />
            ) : Array.from({ length: pageCount }, (_v, idx: number) => {
              const pNum: number = idx + 1;
              return (
                <div
                  key={pNum}
                  className={`space-y-1.5 rounded-lg border p-2 text-xs ${
                    currentPage === pNum
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:border-sky-400 dark:bg-sky-950/40 dark:text-sky-300'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`Go to page ${pNum} thumbnail`}
                    onClick={(): void => goToPage(pNum)}
                    className="block w-full text-center font-medium"
                  >
                    <canvas
                      data-reader-thumbnail={pNum}
                      className="mx-auto block max-h-24 max-w-full object-contain rounded border border-slate-200 bg-white dark:border-slate-700"
                    />
                  </button>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={(): void => goToPage(pNum)}
                      className="flex-1 text-left font-medium"
                    >
                      Page {pNum}
                    </button>
                    <button
                      type="button"
                      title={`Rotate page ${pNum} by 90°`}
                      onClick={async (): Promise<void> => {
                        const res = await rotatePdfPages(pdfBytes, 90, [pNum]);
                        if (res.ok) {
                          setPdfBytes(res.value);
                          setNotice(`Rotated page ${pNum} by 90°.`);
                        }
                      }}
                      className="rounded p-0.5 text-slate-400 hover:text-blue-600"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                    {pageCount > 1 && (
                      <button
                        type="button"
                        title={`Delete page ${pNum}`}
                        onClick={async (): Promise<void> => {
                          const res = await removePdfPages(pdfBytes, [pNum]);
                          if (res.ok) {
                            const cnt = await getPdfPageCount(res.value);
                            setPdfBytes(res.value);
                            setPageCount(cnt.ok ? cnt.value : pageCount - 1);
                            setCurrentPage((c) => Math.max(1, Math.min(c, pageCount - 1)));
                            setNotice(`Deleted page ${pNum}.`);
                          }
                        }}
                        className="rounded p-0.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </aside>
        )}
        <main
          ref={pdfViewerRef}
          tabIndex={-1}
          onMouseDown={(): void => {
            const activeEl = document.activeElement;
            if (activeEl instanceof HTMLElement && !activeEl.closest('[data-pdf-inline-input]')) {
              pdfViewerRef.current?.focus({ preventScroll: true });
            }
          }}
          aria-label="PDF canvas"
          className="flex min-w-0 flex-1 flex-col items-center-safe overflow-auto bg-slate-100 p-3 outline-none md:p-6 dark:bg-slate-950"
        >
          {!pdfBytes ? (
            <div className="my-auto max-w-md rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center md:p-10 dark:border-slate-700 dark:bg-slate-900">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Open a PDF to read, annotate, draw, sign, crop, slice, or merge PDFs locally.
              </p>
            </div>
          ) : scrollMode === 'continuous' ? (
            <div className="flex flex-col items-center space-y-6">
              {Array.from({ length: pageCount }, (_v, idx: number) => {
                const pNum: number = idx + 1;
                if (pNum === currentPage) {
                  return (
                    <div key={pNum} id={`pdf-studio-page-${pNum}`} className="space-y-1 text-center">
                      <div className="relative inline-block">
                        <canvas
                          ref={canvasRef}
                          aria-label={`PDF page ${pNum} canvas`}
                          title={toolMode === 'view' ? 'Double-click text to edit it' : undefined}
                          onDoubleClick={(event: React.MouseEvent<HTMLCanvasElement>): void => { void startExistingTextEdit(event, pNum); }}
                          onMouseDown={handleCanvasMouseDown}
                          onMouseMove={handleCanvasMouseMove}
                          onMouseUp={() => void handleCanvasMouseUp()}
                          onClick={(e: React.MouseEvent<HTMLCanvasElement>) => void handleCanvasClick(e)}
                          className={`rounded-lg bg-white shadow-lg ring-2 ring-blue-500/70 ${
                            toolMode === 'view' ? 'cursor-default' : toolMode === 'annotate-text' ? 'cursor-text' : 'cursor-crosshair'
                          }`}
                        />
                        {renderPageText(pNum)}
                        {dragPreviewRect && (
                          <div
                            style={{
                              left: dragPreviewRect.x,
                              top: dragPreviewRect.y,
                              width: dragPreviewRect.width,
                              height: dragPreviewRect.height,
                            }}
                            className={`pointer-events-none absolute border-2 ${
                              toolMode === 'redact'
                                ? 'border-slate-900 bg-slate-900/70'
                                : toolMode === 'crop'
                                  ? 'border-emerald-500 bg-emerald-500/15'
                                  : 'border-rose-500 bg-rose-500/10'
                            }`}
                          />
                        )}
                      </div>
                      <div className="text-[11px] font-semibold text-blue-600 dark:text-sky-400">
                        Page {pNum} of {pageCount} (Active)
                      </div>
                    </div>
                  );
                }
                return (
                  <PdfStudioPage
                    key={pNum}
                    renderer={pageRenderer}
                    pageNumber={pNum}
                    scale={rasterScale}
                    textLayer={renderPageText(pNum)}
                    textMode={toolMode === 'annotate-text'}
                    onDoubleClick={(event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number): void => { void startExistingTextEdit(event, pageNumber); }}
                    onSelect={setCurrentPage}
                    onActivate={(event: React.MouseEvent<HTMLCanvasElement>, pageNumber: number): void => {
                      if (toolMode === 'annotate-text') startPageText(event, pageNumber);
                      else if (toolMode !== 'view') setCurrentPage(pageNumber);
                    }}
                  />
                );
              })}
            </div>
          ) : (
            <>
              <div className="relative inline-block">
                <canvas
                  ref={canvasRef}
                  aria-label={`PDF page ${currentPage} canvas`}
                  title={toolMode === 'view' ? 'Double-click text to edit it' : undefined}
                  onDoubleClick={(event: React.MouseEvent<HTMLCanvasElement>): void => { void startExistingTextEdit(event, currentPage); }}
                  onMouseDown={handleCanvasMouseDown}
                  onMouseMove={handleCanvasMouseMove}
                  onMouseUp={() => void handleCanvasMouseUp()}
                  onClick={(e: React.MouseEvent<HTMLCanvasElement>) => void handleCanvasClick(e)}
                  className={`rounded-lg bg-white shadow-lg ${
                    toolMode === 'view' ? 'cursor-default' : toolMode === 'annotate-text' ? 'cursor-text' : 'cursor-crosshair'
                  }`}
                />
                {renderPageText(currentPage)}
                {dragPreviewRect && (
                  <div
                    style={{
                      left: dragPreviewRect.x,
                      top: dragPreviewRect.y,
                      width: dragPreviewRect.width,
                      height: dragPreviewRect.height,
                    }}
                    className={`pointer-events-none absolute border-2 ${
                      toolMode === 'redact'
                        ? 'border-slate-900 bg-slate-900/70'
                        : toolMode === 'crop'
                          ? 'border-emerald-500 bg-emerald-500/15'
                          : 'border-rose-500 bg-rose-500/10'
                    }`}
                  />
                )}
              </div>
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setCurrentPage((p: number) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Page {currentPage} of {pageCount}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= pageCount}
                  onClick={() => setCurrentPage((p: number) => Math.min(pageCount, p + 1))}
                  className="rounded-lg border border-slate-200 bg-white p-1.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </main>

        {pdfBytes && showToolsPanel && (
          <aside aria-label="PDF tools" className="absolute inset-y-0 right-0 z-30 md:static max-w-full w-72 shrink-0 space-y-5 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="PDF tools" onClose={(): void => setShowToolsPanel(false)} />
            <section className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Scissors className="h-3.5 w-3.5" />
                Slice / Split PDF
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">From Page</span>
                  <input
                    type="number"
                    min={1}
                    max={pageCount}
                    value={sliceStart}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setSliceStart(Number(e.target.value) || 1)
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 dark:text-slate-400">To Page</span>
                  <input
                    type="number"
                    min={1}
                    max={pageCount}
                    value={sliceEnd}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setSliceEnd(Number(e.target.value) || 1)
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => void handleSlicePdf()}
                className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                Export Sliced Range
              </button>
            </section>

            <hr className="border-slate-200 dark:border-slate-800" />

            <section className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <RotateCw className="h-3.5 w-3.5" />
                Rotate & Crop
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {([90, 180, 270] as const).map((angle: 90 | 180 | 270) => (
                  <button
                    key={angle}
                    type="button"
                    onClick={async (): Promise<void> => {
                      const res = await rotatePdfPages(pdfBytes, angle);
                      if (res.ok) {
                        setPdfBytes(res.value);
                        setNotice(`Rotated all pages by ${angle}°.`);
                      } else {
                        setNotice(res.error.message);
                      }
                    }}
                    className="rounded-md border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {angle}°
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 pt-1">
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={cropMargin}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCropMargin(Number(e.target.value) || 0)
                  }
                  className="w-20 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={async (): Promise<void> => {
                    const res = await cropPdfPages(pdfBytes, {
                      top: cropMargin,
                      right: cropMargin,
                      bottom: cropMargin,
                      left: cropMargin,
                    });
                    if (res.ok) {
                      setPdfBytes(res.value);
                      setNotice(`Cropped ${cropMargin}pt margins on all pages.`);
                    } else {
                      setNotice(res.error.message);
                    }
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Crop className="h-3.5 w-3.5" />
                  Crop Margins
                </button>
              </div>
            </section>

            <hr className="border-slate-200 dark:border-slate-800" />

            <section className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Trash2 className="h-3.5 w-3.5" />
                Remove / Reorder Pages
              </div>
              <input
                type="text"
                value={pagesInput}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPagesInput(e.target.value)}
                placeholder="e.g. 2, 4-5"
                className="w-full rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={async (): Promise<void> => {
                    const parsed = parsePageList(pagesInput, pageCount);
                    if (!parsed.ok) {
                      setNotice(parsed.error.message);
                      return;
                    }
                    const res = await removePdfPages(pdfBytes, parsed.value);
                    if (res.ok) {
                      const cnt = await getPdfPageCount(res.value);
                      setPdfBytes(res.value);
                      setPageCount(cnt.ok ? cnt.value : pageCount);
                      setCurrentPage(1);
                      setNotice(`Removed page(s): ${pagesInput}.`);
                    } else {
                      setNotice(res.error.message);
                    }
                  }}
                  className="rounded-md bg-rose-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                >
                  Remove
                </button>
                <button
                  type="button"
                  onClick={async (): Promise<void> => {
                    const parsed = parsePageList(pagesInput, pageCount);
                    if (!parsed.ok) {
                      setNotice(parsed.error.message);
                      return;
                    }
                    const res = await reorderPdfPages(pdfBytes, parsed.value);
                    if (res.ok) {
                      const cnt = await getPdfPageCount(res.value);
                      setPdfBytes(res.value);
                      setPageCount(cnt.ok ? cnt.value : pageCount);
                      setCurrentPage(1);
                      setNotice(`Reordered pages to: ${pagesInput}.`);
                    } else {
                      setNotice(res.error.message);
                    }
                  }}
                  className="rounded-md border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Reorder
                </button>
              </div>
            </section>

            <hr className="border-slate-200 dark:border-slate-800" />

            <section className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Stamp className="h-3.5 w-3.5" />
                Watermark & Page Numbers
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={watermarkText}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setWatermarkText(e.target.value)}
                  className="flex-1 rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={async (): Promise<void> => {
                    const res = await addWatermarkToPdf(pdfBytes, watermarkText);
                    if (res.ok) {
                      setPdfBytes(res.value);
                      setNotice(`Applied "${watermarkText}" watermark.`);
                    } else {
                      setNotice(res.error.message);
                    }
                  }}
                  className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Stamp
                </button>
              </div>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await addPageNumbersToPdf(pdfBytes, 'bottom-center');
                  if (res.ok) {
                    setPdfBytes(res.value);
                    setNotice('Added page numbers (1 / N) to all pages.');
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Hash className="h-3.5 w-3.5" />
                Add Page Numbers
              </button>
            </section>

            <hr className="border-slate-200 dark:border-slate-800" />

            <section className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Info className="h-3.5 w-3.5" />
                Metadata & Optimize
              </div>
              <input
                type="text"
                placeholder="PDF Title"
                value={metadata.title}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setMetadata((m: PdfMetadata) => ({ ...m, title: e.target.value }))
                }
                className="w-full rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <input
                type="text"
                placeholder="Author"
                value={metadata.author}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setMetadata((m: PdfMetadata) => ({ ...m, author: e.target.value }))
                }
                className="w-full rounded border border-slate-200 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await setPdfMetadata(pdfBytes, metadata);
                  if (res.ok) {
                    setPdfBytes(res.value);
                    setNotice('Updated PDF metadata.');
                  } else {
                    setNotice(res.error.message);
                  }
                }}
                className="w-full rounded-md border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Save Metadata
              </button>
              <div className="space-y-1.5 border-t border-slate-200 pt-2 dark:border-slate-700">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Compression Level
                  <select
                    aria-label="PDF Studio compression preset"
                    value={pdfCompressionPreset}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setPdfCompressionPreset(e.target.value as PdfCompressionPreset)
                    }
                    className="mt-1 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value="light">Light (High Quality)</option>
                    <option value="medium">Medium (Balanced)</option>
                    <option value="strong">Strong (Smallest Size)</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={async (): Promise<void> => {
                    const res = await compressPdf(pdfBytes, pdfCompressionPreset);
                    if (res.ok) {
                      setPdfBytes(res.value.bytes);
                      setNotice(
                        `Compressed PDF: ${formatPdfCompressionSummary(
                          res.value.beforeBytes,
                          res.value.afterBytes,
                        )}.`,
                      );
                    } else {
                      setNotice(res.error.message);
                    }
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  Compress PDF Size
                </button>
              </div>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
};
