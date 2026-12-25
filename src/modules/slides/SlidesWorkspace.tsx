import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { pickImages } from '../../services/heic';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { slidesToPptxBytes } from '../../engines/pptxEngine';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  FileArchive,
  FileDown,
  Grid,
  Highlighter,
  History,
  ImagePlus,
  Italic,
  LayoutTemplate,
  Link2,
  List,
  ListOrdered,
  Lock,
  MessageSquare,
  Palette,
  PanelLeft,
  Play,
  Plus,
  Printer,
  Redo2,
  RotateCw,
  Search,
  Square,
  Star,
  Strikethrough,
  Table,
  Trash2,
  Triangle,
  Type,
  Underline,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FontPicker, TEXT_STYLE_PRESETS } from '../../components/FontPicker';
import { SaveIndicator } from '../../components/SaveIndicator';
import { type NamedBinaryFile, zipNamedFiles } from '../../engines/imageEngine';
import { slidesToPdf } from '../../engines/pdfEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { getFilemanApi } from '../../services/ipcClient';
import { type OpenFilePayload } from '../../shared/ipc';
import {
  type DocComment,
  type DocSnapshot,
  type SlideDeck,
  type SlideElement,
  type SlideItem,
  type SlideShapeKind,
  type SlideTransition,
} from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';
import { usePinchZoom } from '../../hooks/usePinchZoom';

export interface SlidesWorkspaceProps {
  readonly initialFilePath?: string | null;
}

interface SlideThemePreset {
  readonly name: string;
  readonly bg: string;
  readonly text: string;
  readonly accent: string;
}

const SLIDE_THEMES: ReadonlyArray<SlideThemePreset> = [
  { name: 'Classic Light', bg: '#FFFFFF', text: '#0F172A', accent: '#2563EB' },
  { name: 'Midnight Slate', bg: '#0F172A', text: '#F8FAFC', accent: '#38BDF8' },
  { name: 'Ocean Blue', bg: '#EFF6FF', text: '#1E3A8A', accent: '#3B82F6' },
  { name: 'Warm Paper', bg: '#FFFBEB', text: '#451A03', accent: '#D97706' },
];

function createInitialDeck(): SlideDeck {
  return {
    id: `deck-${crypto.randomUUID()}`,
    title: 'Untitled Presentation',
    updatedAt: Date.now(),
    slides: [
      {
        id: 'slide-1',
        title: 'Slide 1',
        backgroundColor: '#FFFFFF',
        notes: '',
        elements: [],
      },
    ],
  };
}

function toSlideFileName(deck: SlideDeck): string {
  const slug: string = deck.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${deck.id}.fmslide.json`;
}

export const SlidesWorkspace: React.FC<SlidesWorkspaceProps> = ({ initialFilePath = null }) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const history: UseUndoRedoResult<SlideDeck> = useUndoRedo<SlideDeck>(createInitialDeck());
  const {
    value: deck,
    set: setDeck,
    canUndo,
    canRedo,
    undo: undoDeck,
    redo: redoDeck,
    reset: resetDocument,
  } = history;

  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toSlideFileName(deck),
  );
  const [selectedSlideIndex, setActiveSlideIndex] = useState<number>(0);
  const activeSlideIndex: number = Math.min(selectedSlideIndex, Math.max(0, deck.slides.length - 1));
  const [selectedElementIds, setSelectedElementIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const selectedElementId: string | null =
    selectedElementIds.size > 0 ? (Array.from(selectedElementIds)[0] ?? null) : null;
  const setSelectedElementId = useCallback((id: string | null): void => {
    setSelectedElementIds(id ? new Set<string>([id]) : new Set<string>());
  }, []);
  const [isPresenting, setIsPresenting] = useState<boolean>(false);
  const [presenterView, setPresenterView] = useState<boolean>(false);
  const [presentSeconds, setPresentSeconds] = useState<number>(0);
  const [autoAdvanceSec, setAutoAdvanceSec] = useState<number>(0);
  const [laserActive, setLaserActive] = useState<boolean>(false);
  const [laserPos, setLaserPos] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [showStageGrid, setShowStageGrid] = useState<boolean>(false);
  const [showProperties, setShowProperties] = useState<boolean>(() => window.innerWidth >= 768);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true),
  );
  const [gridView, setGridView] = useState<boolean>(false);
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [snapGuideX, setSnapGuideX] = useState<boolean>(false);
  const [snapGuideY, setSnapGuideY] = useState<boolean>(false);
  const [stageZoom, setStageZoom] = useState<number>(0.8);
  const [showTemplates, setShowTemplates] = useState<boolean>(false);
  const [showFindReplace, setShowFindReplace] = useState<boolean>(false);
  const [showComments, setShowComments] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);
  const [findText, setFindText] = useState<string>('');
  const [replaceText, setReplaceText] = useState<string>('');
  const [commentInput, setCommentInput] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);

  const slideScrollRef = useRef<HTMLElement | null>(null);
  usePinchZoom({
    containerRef: slideScrollRef,
    enabled: !gridView,
    currentZoom: stageZoom,
    minZoom: 0.4,
    maxZoom: 2.0,
    onZoom: (nextZoom: number): void => {
      setStageZoom(nextZoom);
    },
  });
  const slideSections = useRef<Map<number, HTMLElement>>(new Map());
  const scrollSelection = useRef<number | null>(null);

  const selectSlide = (index: number): void => {
    setActiveSlideIndex(index);
    setSelectedElementId(null);
    setInlineEditId(null);
  };

  const handleSlideScroll = (event: React.UIEvent<HTMLElement>): void => {
    const viewer: HTMLElement = event.currentTarget;
    const center: number = viewer.scrollTop + viewer.clientHeight / 2;
    let nearest: number = activeSlideIndex;
    let distance: number = Infinity;
    for (const [index, section] of slideSections.current) {
      const nextDistance: number = Math.abs(section.offsetTop + section.offsetHeight / 2 - center);
      if (nextDistance < distance) {
        nearest = index;
        distance = nextDistance;
      }
    }
    if (nearest === activeSlideIndex || !Number.isFinite(distance)) return;
    scrollSelection.current = nearest;
    selectSlide(nearest);
  };

  useLayoutEffect((): void => {
    if (gridView || isPresenting) return;
    if (scrollSelection.current === activeSlideIndex) {
      scrollSelection.current = null;
      return;
    }
    const section: HTMLElement | undefined = slideSections.current.get(activeSlideIndex);
    const viewer: HTMLElement | null = slideScrollRef.current;
    if (section && viewer) viewer.scrollTop = section.offsetTop;
  }, [activeSlideIndex, gridView, isPresenting]);

  const dragRef = useRef<{
    readonly elementId: string;
    readonly startMouseX: number;
    readonly startMouseY: number;
    readonly origX: number;
    readonly origY: number;
  } | null>(null);

  const resizeRef = useRef<{
    readonly elementId: string;
    readonly startMouseX: number;
    readonly startMouseY: number;
    readonly origW: number;
    readonly origH: number;
  } | null>(null);

  const handleSave = useCallback(
    async (value: SlideDeck): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toSlideFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<SlideDeck>({
    data: deck,
    enabled: true,
    onSave: handleSave,
  });
  useSavedWorkspaceUndo(history, markDirty);

  useEffect(() => {
    if (!initialFilePath) return;
    void (async (): Promise<void> => {
      const res = await getFilemanApi().readWorkspaceTextFile(initialFilePath);
      if (res.ok) {
        try {
          const parsed: unknown = JSON.parse(res.value);
          if (typeof parsed === 'object' && parsed !== null && 'slides' in parsed) {
            resetDocument(parsed as SlideDeck);
            setFilePath(initialFilePath);
            setActiveSlideIndex(0);
          }
        } catch {
          setNotice('Could not parse slide deck file.');
        }
      }
    })();
  }, [initialFilePath]);

  useEffect(() => {
    if (!workspaceActive) return;
    if (!isPresenting) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setIsPresenting(false);
      if (e.key === 'ArrowRight' || e.key === ' ') {
        setActiveSlideIndex((i: number) => Math.min(deck.slides.length - 1, i + 1));
      }
      if (e.key === 'ArrowLeft') {
        setActiveSlideIndex((i: number) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive, isPresenting, deck.slides.length]);

  const activeSlide: SlideItem | undefined = deck.slides[activeSlideIndex];

  const updateActiveSlide = (updater: (slide: SlideItem) => SlideItem): void => {
    setDeck((prev: SlideDeck) => ({
      ...prev,
      updatedAt: Date.now(),
      slides: prev.slides.map((s: SlideItem, idx: number) =>
        idx === activeSlideIndex ? updater(s) : s,
      ),
    }));
    markDirty();
  };

  const handleApplyTheme = (theme: SlideThemePreset): void => {
    updateActiveSlide((s: SlideItem) => ({
      ...s,
      backgroundColor: theme.bg,
      elements: s.elements.map((el: SlideElement) =>
        el.kind === 'text'
          ? { ...el, textColor: theme.text }
          : el.kind === 'shape'
            ? { ...el, fillColor: theme.accent }
            : el,
      ),
    }));
    setNotice(`Applied "${theme.name}" theme to slide ${activeSlideIndex + 1}.`);
  };

  const handleAddSlide = (): void => {
    const newSlide: SlideItem = {
      id: `slide-${Date.now()}`,
      title: `Slide ${deck.slides.length + 1}`,
      backgroundColor: '#FFFFFF',
      notes: '',
      elements: [],
    };
    setDeck((prev: SlideDeck) => ({
      ...prev,
      slides: [...prev.slides, newSlide],
      updatedAt: Date.now(),
    }));
    setActiveSlideIndex(deck.slides.length);
    markDirty();
  };

  const handleDeleteSlide = (index: number): void => {
    if (deck.slides.length <= 1) return;
    setDeck((prev: SlideDeck) => ({
      ...prev,
      slides: prev.slides.filter((_s: SlideItem, idx: number) => idx !== index),
      updatedAt: Date.now(),
    }));
    setActiveSlideIndex((prevIdx: number) => Math.max(0, Math.min(prevIdx, deck.slides.length - 2)));
    markDirty();
  };

  const handleMoveSlide = (index: number, delta: -1 | 1): void => {
    const target: number = index + delta;
    if (target < 0 || target >= deck.slides.length) return;
    setDeck((prev: SlideDeck) => {
      const next: SlideItem[] = [...prev.slides];
      const currentItem: SlideItem | undefined = next[index];
      const swapItem: SlideItem | undefined = next[target];
      if (!currentItem || !swapItem) return prev;
      next[index] = swapItem;
      next[target] = currentItem;
      return { ...prev, slides: next, updatedAt: Date.now() };
    });
    setActiveSlideIndex(target);
    markDirty();
  };

  useEffect(() => {
    if (!isPresenting) {
      setPresentSeconds(0);
      setLaserActive(false);
      setLaserPos(null);
      return;
    }
    const timer = window.setInterval(() => {
      setPresentSeconds((s: number) => s + 1);
    }, 1000);
    return (): void => window.clearInterval(timer);
  }, [isPresenting]);

  useEffect(() => {
    if (!workspaceActive || !isPresenting || autoAdvanceSec <= 0 || deck.slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveSlideIndex((idx: number) => (idx + 1) % deck.slides.length);
    }, autoAdvanceSec * 1000);
    return (): void => window.clearInterval(timer);
  }, [workspaceActive, isPresenting, autoAdvanceSec, deck.slides.length]);

  useEffect(() => {
    if (!workspaceActive) return;
    if (isPresenting) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selectedElementIds.size > 0) {
        e.preventDefault();
        const now: number = Date.now();
        const currentSlide: SlideItem | undefined = deck.slides[activeSlideIndex];
        if (!currentSlide) return;
        const copies: SlideElement[] = currentSlide.elements
          .filter((el) => selectedElementIds.has(el.id))
          .map((el, i) => ({
            ...el,
            id: `el-${now}-${i}`,
            x: el.x + 24,
            y: el.y + 24,
          }));
        setDeck((prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) =>
            idx === activeSlideIndex ? { ...s, elements: [...s.elements, ...copies] } : s,
          ),
          updatedAt: now,
        }));
        setSelectedElementIds(new Set<string>(copies.map((c) => c.id)));
        markDirty();
        return;
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && selectedElementIds.size > 0) {
        e.preventDefault();
        setDeck((prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) =>
            idx === activeSlideIndex
              ? { ...s, elements: s.elements.filter((el) => !selectedElementIds.has(el.id)) }
              : s,
          ),
          updatedAt: Date.now(),
        }));
        setSelectedElementIds(new Set<string>());
        markDirty();
        return;
      }
      if (
        selectedElementIds.size > 0 &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
      ) {
        e.preventDefault();
        const step: number = e.shiftKey ? 10 : 1;
        const dx: number = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy: number = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        setDeck((prev) => ({
          ...prev,
          slides: prev.slides.map((s, idx) =>
            idx === activeSlideIndex
              ? {
                  ...s,
                  elements: s.elements.map((el) =>
                    selectedElementIds.has(el.id) && !el.locked
                      ? { ...el, x: el.x + dx, y: el.y + dy }
                      : el,
                  ),
                }
              : s,
          ),
          updatedAt: Date.now(),
        }));
        markDirty();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive, isPresenting, selectedElementIds, deck.slides, activeSlideIndex, setDeck, markDirty]);

  const handleAlignSelectedElements = (mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'): void => {
    const currentSlide: SlideItem | undefined = deck.slides[activeSlideIndex];
    if (!currentSlide) return;
    const targets = currentSlide.elements.filter((el) => selectedElementIds.has(el.id));
    if (targets.length === 0) return;
    const minX: number = targets.length === 1 ? 0 : Math.min(...targets.map((e) => e.x));
    const maxX: number = targets.length === 1 ? 960 : Math.max(...targets.map((e) => e.x + e.width));
    const minY: number = targets.length === 1 ? 0 : Math.min(...targets.map((e) => e.y));
    const maxY: number = targets.length === 1 ? 540 : Math.max(...targets.map((e) => e.y + e.height));
    const midX: number = (minX + maxX) / 2;
    const midY: number = (minY + maxY) / 2;
    setDeck((prev) => ({
      ...prev,
      slides: prev.slides.map((s, idx) =>
        idx === activeSlideIndex
          ? {
              ...s,
              elements: s.elements.map((el) => {
                if (!selectedElementIds.has(el.id) || el.locked) return el;
                if (mode === 'left') return { ...el, x: Math.round(minX) };
                if (mode === 'center') return { ...el, x: Math.round(midX - el.width / 2) };
                if (mode === 'right') return { ...el, x: Math.round(maxX - el.width) };
                if (mode === 'top') return { ...el, y: Math.round(minY) };
                if (mode === 'middle') return { ...el, y: Math.round(midY - el.height / 2) };
                return { ...el, y: Math.round(maxY - el.height) };
              }),
            }
          : s,
      ),
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleExportHtmlSlideshow = async (): Promise<void> => {
    const slidesHtml: string = deck.slides
      .map(
        (s, i) => `<section class="slide" data-idx="${i}" style="background:${s.backgroundColor};${s.gradient ? `background-image:${s.gradient};` : ''}">
          ${s.elements
            .map((el) => {
              const style = `position:absolute;left:${el.x}px;top:${el.y}px;width:${el.width}px;height:${el.height}px;color:${el.textColor};font-size:${el.fontSize}px;font-family:${el.fontFamily ?? 'sans-serif'};font-weight:${el.bold ? 700 : 400};font-style:${el.italic ? 'italic' : 'normal'};text-align:${el.textAlign ?? 'left'};opacity:${el.opacity ?? 1};border-radius:${el.borderRadius ?? 0}px;${el.kind === 'shape' ? `background:${el.fillColor};` : ''}`;
              if (el.kind === 'image') return `<img src="${el.content}" style="${style}object-fit:contain;" />`;
              return `<div style="${style}padding:8px;white-space:pre-wrap;">${el.content.replace(/</g, '&lt;')}</div>`;
            })
            .join('')}
        </section>`,
      )
      .join('');
    const docHtml = `<!doctype html><html><head><meta charset="utf-8"><title>${deck.title}</title><style>body{margin:0;background:#0f172a;display:flex;align-items:center;justify-content:center;height:100vh;overflow:hidden;font-family:sans-serif}.slide{display:none;position:relative;width:960px;height:540px;border-radius:12px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.5)}.slide.active{display:block}</style></head><body>${slidesHtml}<script>let i=0;const s=[...document.querySelectorAll('.slide')];const show=n=>{s.forEach((el,idx)=>el.classList.toggle('active',idx===n))};show(0);window.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' ')i=(i+1)%s.length;if(e.key==='ArrowLeft')i=(i-1+s.length)%s.length;show(i);});</script></body></html>`;
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${deck.title || 'presentation'}.html`,
      [{ name: 'HTML Slideshow', extensions: ['html'] }],
      new TextEncoder().encode(docHtml),
    );
    setNotice(saved.ok ? `Exported HTML slideshow to ${saved.value}` : saved.error.message);
  };

  const handleAddTableElement = (): void => {
    const el: SlideElement = {
      id: `el-${Date.now()}`,
      kind: 'table',
      x: 120,
      y: 160,
      width: 520,
      height: 180,
      content: '',
      tableRows: [
        ['Column A', 'Column B', 'Column C'],
        ['Item 1', '100', 'Active'],
        ['Item 2', '250', 'Done'],
      ],
      fillColor: '#FFFFFF',
      textColor: '#0F172A',
      fontSize: 16,
    };
    updateActiveSlide((s: SlideItem) => ({ ...s, elements: [...s.elements, el] }));
    setSelectedElementId(el.id);
  };

  const handleDuplicateSlide = (index: number): void => {
    const src: SlideItem | undefined = deck.slides[index];
    if (!src) return;
    const now: number = Date.now();
    const copy: SlideItem = {
      ...src,
      id: `slide-${now}`,
      title: `${src.title} (Copy)`,
      elements: src.elements.map((el: SlideElement, i: number) => ({
        ...el,
        id: `el-${now}-${i}`,
      })),
    };
    setDeck((prev: SlideDeck) => {
      const next: SlideItem[] = [...prev.slides];
      next.splice(index + 1, 0, copy);
      return { ...prev, slides: next, updatedAt: now };
    });
    setActiveSlideIndex(index + 1);
    markDirty();
  };

  const handleApplySlideTemplate = (
    kind: 'title' | 'two-col' | 'quote' | 'metrics',
  ): void => {
    const now: number = Date.now();
    let newSlide: SlideItem;
    if (kind === 'two-col') {
      newSlide = {
        id: `slide-${now}`,
        title: 'Two-Column Comparison',
        backgroundColor: '#FFFFFF',
        notes: '',
        elements: [
          {
            id: `el-${now}-1`,
            kind: 'text',
            x: 60,
            y: 44,
            width: 840,
            height: 60,
            content: 'Comparison Heading',
            fillColor: 'transparent',
            textColor: '#0F172A',
            fontSize: 34,
            bold: true,
          },
          {
            id: `el-${now}-2`,
            kind: 'shape',
            shapeKind: 'rect',
            x: 60,
            y: 130,
            width: 400,
            height: 340,
            content: 'Left Column\n• Key point 1\n• Key point 2',
            fillColor: '#F1F5F9',
            textColor: '#0F172A',
            fontSize: 20,
            borderRadius: 12,
          },
          {
            id: `el-${now}-3`,
            kind: 'shape',
            shapeKind: 'rect',
            x: 500,
            y: 130,
            width: 400,
            height: 340,
            content: 'Right Column\n• Key point 1\n• Key point 2',
            fillColor: '#EFF6FF',
            textColor: '#1E3A8A',
            fontSize: 20,
            borderRadius: 12,
          },
        ],
      };
    } else if (kind === 'quote') {
      newSlide = {
        id: `slide-${now}`,
        title: 'Quote Slide',
        backgroundColor: '#0F172A',
        gradient: 'linear-gradient(135deg, #0F172A 0%, #1E293B 100%)',
        notes: '',
        elements: [
          {
            id: `el-${now}-1`,
            kind: 'text',
            x: 100,
            y: 150,
            width: 760,
            height: 160,
            content: '“Simplicity is about subtracting the obvious and adding the meaningful.”',
            fillColor: 'transparent',
            textColor: '#F8FAFC',
            fontSize: 34,
            italic: true,
            textAlign: 'center',
          },
          {
            id: `el-${now}-2`,
            kind: 'text',
            x: 100,
            y: 340,
            width: 760,
            height: 44,
            content: '— John Maeda',
            fillColor: 'transparent',
            textColor: '#94A3B8',
            fontSize: 20,
            textAlign: 'center',
          },
        ],
      };
    } else if (kind === 'metrics') {
      newSlide = {
        id: `slide-${now}`,
        title: 'Key Metrics',
        backgroundColor: '#FFFFFF',
        notes: '',
        elements: [
          {
            id: `el-${now}-1`,
            kind: 'text',
            x: 60,
            y: 44,
            width: 840,
            height: 56,
            content: 'Quarterly Metrics',
            fillColor: 'transparent',
            textColor: '#0F172A',
            fontSize: 32,
            bold: true,
          },
          {
            id: `el-${now}-2`,
            kind: 'shape',
            shapeKind: 'rect',
            x: 60,
            y: 160,
            width: 260,
            height: 220,
            content: '99.9%\nUptime SLA',
            fillColor: '#DBEAFE',
            textColor: '#1E40AF',
            fontSize: 28,
            bold: true,
            borderRadius: 16,
            textAlign: 'center',
          },
          {
            id: `el-${now}-3`,
            kind: 'shape',
            shapeKind: 'rect',
            x: 350,
            y: 160,
            width: 260,
            height: 220,
            content: '4.8★\nUser Rating',
            fillColor: '#DCFCE7',
            textColor: '#166534',
            fontSize: 28,
            bold: true,
            borderRadius: 16,
            textAlign: 'center',
          },
          {
            id: `el-${now}-4`,
            kind: 'shape',
            shapeKind: 'rect',
            x: 640,
            y: 160,
            width: 260,
            height: 220,
            content: '100%\nLocal-First',
            fillColor: '#FEF3C7',
            textColor: '#92400E',
            fontSize: 28,
            bold: true,
            borderRadius: 16,
            textAlign: 'center',
          },
        ],
      };
    } else {
      newSlide = {
        id: `slide-${now}`,
        title: 'Pitch Cover',
        backgroundColor: '#1E293B',
        gradient: 'linear-gradient(135deg, #2563EB 0%, #1E293B 100%)',
        notes: '',
        elements: [
          {
            id: `el-${now}-1`,
            kind: 'text',
            x: 80,
            y: 160,
            width: 800,
            height: 80,
            content: 'Presentation Title',
            fillColor: 'transparent',
            textColor: '#FFFFFF',
            fontSize: 48,
            bold: true,
            textAlign: 'center',
          },
          {
            id: `el-${now}-2`,
            kind: 'text',
            x: 160,
            y: 270,
            width: 640,
            height: 50,
            content: 'Subtitle or presenter name · 2026',
            fillColor: 'transparent',
            textColor: '#CBD5E1',
            fontSize: 22,
            textAlign: 'center',
          },
        ],
      };
    }
    setDeck((prev: SlideDeck) => ({
      ...prev,
      slides: [...prev.slides, newSlide],
      updatedAt: now,
    }));
    setActiveSlideIndex(deck.slides.length);
    setShowTemplates(false);
    markDirty();
  };

  const handleFindReplaceSlides = (): void => {
    if (findText.length === 0) return;
    let count: number = 0;
    setDeck((prev: SlideDeck) => ({
      ...prev,
      slides: prev.slides.map((s: SlideItem) => ({
        ...s,
        elements: s.elements.map((el: SlideElement) => {
          if (el.kind === 'image' || !el.content.includes(findText)) return el;
          count += 1;
          return { ...el, content: el.content.split(findText).join(replaceText) };
        }),
      })),
      updatedAt: Date.now(),
    }));
    markDirty();
    setNotice(`Replaced "${findText}" in ${count} slide element(s).`);
  };

  const handleSaveSnapshot = (): void => {
    const snap: DocSnapshot = {
      id: `snap-${Date.now()}`,
      label: `Snapshot (${new Date().toLocaleTimeString()})`,
      savedAt: Date.now(),
      htmlContent: JSON.stringify(deck.slides),
    };
    setDeck((prev: SlideDeck) => ({
      ...prev,
      snapshots: [snap, ...(prev.snapshots ?? [])].slice(0, 15),
    }));
    markDirty();
    setNotice('Saved slide deck version snapshot.');
  };

  const handleAddComment = (): void => {
    if (commentInput.trim().length === 0) return;
    const nextComment: DocComment = {
      id: `cmt-${Date.now()}`,
      author: 'You',
      text: commentInput.trim(),
      createdAt: Date.now(),
      resolved: false,
    };
    setDeck((prev: SlideDeck) => ({
      ...prev,
      comments: [nextComment, ...(prev.comments ?? [])],
    }));
    setCommentInput('');
    markDirty();
  };

  const handleAddTextElement = (): void => {
    const el: SlideElement = {
      id: `el-${Date.now()}`,
      kind: 'text',
      x: 100,
      y: 180,
      width: 440,
      height: 60,
      content: 'New Text Block',
      fillColor: 'transparent',
      textColor: '#0F172A',
      fontSize: 22,
    };
    updateActiveSlide((s: SlideItem) => ({ ...s, elements: [...s.elements, el] }));
    setSelectedElementId(el.id);
    setInlineEditId(el.id);
  };

  const handleAddShapeElement = (shapeKind: SlideShapeKind = 'rect'): void => {
    const el: SlideElement = {
      id: `el-${Date.now()}`,
      kind: 'shape',
      shapeKind,
      x: 160,
      y: 220,
      width: shapeKind === 'circle' || shapeKind === 'star' || shapeKind === 'triangle' ? 140 : 240,
      height: shapeKind === 'circle' || shapeKind === 'star' || shapeKind === 'triangle' ? 140 : 120,
      content: '',
      fillColor: '#3B82F6',
      textColor: '#FFFFFF',
      fontSize: 18,
    };
    updateActiveSlide((s: SlideItem) => ({ ...s, elements: [...s.elements, el] }));
    setSelectedElementId(el.id);
  };

  const handleAddImageElement = async (): Promise<void> => {
    const res: Result<ReadonlyArray<OpenFilePayload>> = await pickImages(
      [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;
    const reader: FileReader = new FileReader();
    reader.onload = (): void => {
      if (typeof reader.result !== 'string') return;
      const el: SlideElement = {
        id: `el-${Date.now()}`,
        kind: 'image',
        x: 140,
        y: 140,
        width: 340,
        height: 220,
        content: reader.result,
        fillColor: 'transparent',
        textColor: '#000000',
        fontSize: 16,
      };
      updateActiveSlide((s: SlideItem) => ({ ...s, elements: [...s.elements, el] }));
      setSelectedElementId(el.id);
    };
    reader.readAsDataURL(new Blob([file.bytes.slice()]));
  };

  const handleExportPdf = async (): Promise<void> => {
    const pdfRes = await slidesToPdf(deck);
    if (!pdfRes.ok) {
      setNotice(pdfRes.error.message);
      return;
    }
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${deck.title || 'slides'}.pdf`,
      [{ name: 'PDF', extensions: ['pdf'] }],
      pdfRes.value,
    );
    setNotice(saved.ok ? `Exported slides to ${saved.value}` : saved.error.message);
  };

  const handleExportPngZip = async (): Promise<void> => {
    const files: NamedBinaryFile[] = [];
    for (let i: number = 0; i < deck.slides.length; i += 1) {
      const slide: SlideItem | undefined = deck.slides[i];
      if (!slide) continue;
      const canvas: HTMLCanvasElement = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 540;
      const ctx: CanvasRenderingContext2D | null = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = slide.backgroundColor;
      ctx.fillRect(0, 0, 960, 540);
      for (const el of slide.elements) {
        if (el.kind === 'shape') {
          ctx.fillStyle = el.fillColor;
          ctx.fillRect(el.x, el.y, el.width, el.height);
        } else if (el.kind === 'text') {
          ctx.fillStyle = el.textColor;
          ctx.font = `600 ${el.fontSize}px sans-serif`;
          ctx.fillText(el.content, el.x + 8, el.y + el.fontSize + 8, el.width - 16);
        }
      }
      const blob: Blob | null = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (blob) {
        const buf: ArrayBuffer = await blob.arrayBuffer();
        files.push({ name: `slide-${i + 1}.png`, bytes: new Uint8Array(buf) });
      }
    }
    const zipped = await zipNamedFiles(files);
    if (!zipped.ok) {
      setNotice(zipped.error.message);
      return;
    }
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${deck.title || 'slides'}-pngs.zip`,
      [{ name: 'ZIP', extensions: ['zip'] }],
      zipped.value,
    );
    setNotice(saved.ok ? `Exported ${files.length} slide PNGs to ${saved.value}` : saved.error.message);
  };

  const selectedElement: SlideElement | undefined = activeSlide?.elements.find(
    (el: SlideElement) => el.id === selectedElementId,
  );

  const renderSlideShapeSvg = (el: SlideElement): React.ReactNode => {
    const sk = el.shapeKind ?? 'rect';
    if (sk === 'circle') {
      return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
          <ellipse cx="50" cy="50" rx="48" ry="48" fill={el.fillColor} />
        </svg>
      );
    }
    if (sk === 'triangle') {
      return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
          <polygon points="50,4 96,96 4,96" fill={el.fillColor} />
        </svg>
      );
    }
    if (sk === 'star') {
      return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
          <polygon
            points="50,5 63,36 96,38 70,59 79,92 50,73 21,92 30,59 4,38 37,36"
            fill={el.fillColor}
          />
        </svg>
      );
    }
    if (sk === 'arrow') {
      return (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
          <polygon points="4,32 62,32 62,10 96,50 62,90 62,68 4,68" fill={el.fillColor} />
        </svg>
      );
    }
    return null;
  };

  if (isPresenting && activeSlide) {
    const transitionAnim: string =
      activeSlide.transition === 'fade'
        ? 'animate-[fadeIn_0.45s_ease-out]'
        : activeSlide.transition === 'slide'
          ? 'animate-[slideInRight_0.4s_ease-out]'
          : '';
    const nextSlide: SlideItem | undefined = deck.slides[activeSlideIndex + 1];
    const mins: string = String(Math.floor(presentSeconds / 60)).padStart(2, '0');
    const secs: string = String(presentSeconds % 60).padStart(2, '0');
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950 p-6">
        <div className="absolute right-6 top-6 flex items-center gap-2">
          <span className="rounded-full bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-200">
            {mins}:{secs}
          </span>
          <select
            aria-label="Auto-advance slideshow"
            value={autoAdvanceSec}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setAutoAdvanceSec(Number(e.target.value))}
            className="rounded-full bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200"
          >
            <option value={0}>Auto: Off</option>
            <option value={3}>Auto: 3s</option>
            <option value={5}>Auto: 5s</option>
            <option value={10}>Auto: 10s</option>
          </select>
          <button
            type="button"
            onClick={() => setLaserActive((v: boolean) => !v)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${
              laserActive
                ? 'bg-rose-600 text-white'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Laser
          </button>
          <button
            type="button"
            onClick={() => setPresenterView((v: boolean) => !v)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${
              presenterView
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Presenter View
          </button>
          <button
            type="button"
            onClick={() => setIsPresenting(false)}
            className="rounded-full bg-slate-800 p-2 text-white hover:bg-slate-700"
            aria-label="Exit Presentation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex items-start gap-6">
          <div
            key={activeSlide.id}
            onMouseMove={(e: React.MouseEvent<HTMLDivElement>) => {
              if (!laserActive) return;
              const rect: DOMRect = e.currentTarget.getBoundingClientRect();
              setLaserPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
            }}
            onMouseLeave={() => setLaserPos(null)}
            className={`relative overflow-hidden rounded-xl shadow-2xl transition-all duration-300 ${transitionAnim} ${
              laserActive ? 'cursor-none' : ''
            }`}
            style={{
              width: presenterView ? 720 : 960,
              height: presenterView ? 405 : 540,
              backgroundColor: activeSlide.backgroundColor,
              ...(activeSlide.gradient ? { backgroundImage: activeSlide.gradient } : {}),
            }}
          >
            {activeSlide.elements.map((el: SlideElement) => {
              const isSvgShape: boolean = el.kind === 'shape' && (el.shapeKind ?? 'rect') !== 'rect';
              const scaleP: number = presenterView ? 0.75 : 1;
              return (
                <div
                  key={el.id}
                  style={{
                    position: 'absolute',
                    left: el.x * scaleP,
                    top: el.y * scaleP,
                    width: el.width * scaleP,
                    height: el.height * scaleP,
                    backgroundColor:
                      el.kind === 'shape' && !isSvgShape
                        ? el.fillColor
                        : el.highlightColor ?? 'transparent',
                    color: el.textColor,
                    fontSize: el.fontSize * scaleP,
                    fontFamily: el.fontFamily ?? 'inherit',
                    lineHeight: el.lineHeight ?? 1.35,
                    fontWeight: el.bold ? 700 : 500,
                    fontStyle: el.italic ? 'italic' : 'normal',
                    textDecoration:
                      [el.underline ? 'underline' : '', el.strikethrough ? 'line-through' : '']
                        .filter(Boolean)
                        .join(' ') || 'none',
                    textAlign: el.textAlign ?? 'left',
                    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                    opacity: el.opacity ?? 1,
                    borderRadius: el.borderRadius ?? 0,
                    boxShadow: el.shadow ? '0 10px 25px rgba(15, 23, 42, 0.25)' : 'none',
                  }}
                  className="whitespace-pre-wrap p-2"
                >
                  {el.kind === 'image' ? (
                    <img
                      src={el.content}
                      alt="Slide"
                      style={{
                        filter:
                          el.imageFilter === 'grayscale'
                            ? 'grayscale(100%)'
                            : el.imageFilter === 'sepia'
                              ? 'sepia(85%)'
                              : el.imageFilter === 'blur'
                                ? 'blur(2px)'
                                : el.imageFilter === 'contrast'
                                  ? 'contrast(145%)'
                                  : undefined,
                      }}
                      className="h-full w-full object-contain"
                    />
                  ) : el.kind === 'table' && el.tableRows ? (
                    <table className="h-full w-full border-collapse border border-slate-300 bg-white/95 text-slate-900">
                      <tbody>
                        {el.tableRows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cellVal, cIdx) => (
                              <td
                                key={cIdx}
                                className={`border border-slate-300 px-2 py-1 ${
                                  rIdx === 0 ? 'bg-slate-100 font-semibold' : ''
                                }`}
                              >
                                {cellVal}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : isSvgShape ? (
                    renderSlideShapeSvg(el)
                  ) : el.href ? (
                    <a
                      href={el.href}
                      target="_blank"
                      rel="noreferrer"
                      className="underline decoration-blue-400"
                    >
                      {el.content}
                    </a>
                  ) : (
                    el.content
                  )}
                </div>
              );
            })}
            {deck.showSlideNumbers && (
              <div className="pointer-events-none absolute bottom-3 right-4 rounded bg-black/40 px-2 py-0.5 text-xs font-semibold text-white">
                {activeSlideIndex + 1} / {deck.slides.length}
              </div>
            )}
            {laserActive && laserPos && (
              <div
                style={{ left: laserPos.x - 7, top: laserPos.y - 7 }}
                className="pointer-events-none absolute z-50 h-3.5 w-3.5 rounded-full bg-rose-500 shadow-[0_0_12px_4px_rgba(244,63,94,0.85)]"
              />
            )}
          </div>
          {presenterView && (
            <div className="absolute inset-y-12 right-0 z-30 w-72 max-w-full space-y-4 overflow-auto rounded-xl bg-slate-900 p-4 text-slate-200 shadow-xl md:static">
              <div className="rounded bg-slate-100 dark:bg-slate-800 w-fit ml-auto"><SidebarCloseButton panel="presenter sidebar" onClose={(): void => setPresenterView(false)} /></div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Speaker Notes
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                  {activeSlide.notes.trim() || 'No speaker notes for this slide.'}
                </p>
              </div>
              <div className="border-t border-slate-800 pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Next Slide
                </div>
                {nextSlide ? (
                  <div
                    className="mt-2 rounded-lg border border-slate-700 p-3 text-xs"
                    style={{ backgroundColor: nextSlide.backgroundColor }}
                  >
                    <div className="font-semibold text-slate-800">{nextSlide.title}</div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {nextSlide.elements.length} element(s)
                    </div>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">End of presentation</p>
                )}
              </div>
            </div>
          )}
        </div>
        <div className="mt-4 text-xs text-slate-400">
          Slide {activeSlideIndex + 1} of {deck.slides.length} · Use Arrow keys or Esc to exit
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:flex-wrap md:gap-3 md:px-6 md:py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center gap-2 md:gap-3">
          <button
            type="button"
            aria-label="Toggle slides sidebar"
            aria-expanded={showLeftPanel}
            onClick={() => setShowLeftPanel((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <PanelLeft className="h-4 w-4" />
            <span>Slides</span>
          </button>
          {selectedElement && !showProperties && (
            <button type="button" onClick={(): void => setShowProperties(true)} className="rounded-md px-2 py-1 text-xs text-slate-700 dark:text-slate-200">Show properties</button>
          )}
          <input
            type="text"
            aria-label="Presentation Title"
            value={deck.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setDeck((prev: SlideDeck) => ({ ...prev, title: e.target.value, updatedAt: Date.now() }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <button
            type="button"
            aria-label="Star presentation"
            onClick={() => {
              setDeck((prev: SlideDeck) => ({ ...prev, starred: !prev.starred }));
              markDirty();
            }}
            className={`rounded-lg p-1.5 ${
              deck.starred ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'
            }`}
          >
            <Star className="h-4 w-4" fill={deck.starred ? 'currentColor' : 'none'} />
          </button>
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 md:flex-wrap md:gap-2">
          <button
            type="button"
            aria-label="Undo slide edit"
            disabled={!canUndo}
            onClick={() => {
              undoDeck();
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Redo slide edit"
            disabled={!canRedo}
            onClick={() => {
              redoDeck();
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleAddTextElement}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Type className="h-3.5 w-3.5" />
            Text
          </button>
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              title="Add Rectangle"
              onClick={() => handleAddShapeElement('rect')}
              className="px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Add Circle"
              onClick={() => handleAddShapeElement('circle')}
              className="border-l border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Circle className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Add Triangle"
              onClick={() => handleAddShapeElement('triangle')}
              className="border-l border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Triangle className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Add Star"
              onClick={() => handleAddShapeElement('star')}
              className="border-l border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Star className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Add Arrow"
              onClick={() => handleAddShapeElement('arrow')}
              className="border-l border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleAddImageElement()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Image
          </button>
          <button
            type="button"
            onClick={handleAddTableElement}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Table className="h-3.5 w-3.5" />
            Table
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={() => setShowTemplates((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => setShowFindReplace((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Search className="h-3.5 w-3.5" />
            Find
          </button>
          <button
            type="button"
            onClick={() => setShowComments((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Comments ({(deck.comments ?? []).length})
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v: boolean) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5" />
            History
          </button>
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-1.5 py-1 text-xs dark:border-slate-700">
            <button
              type="button"
              aria-label="Zoom out stage"
              onClick={() => setStageZoom((z: number) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
              className="p-0.5 text-slate-600 hover:text-blue-600 dark:text-slate-300"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[36px] text-center text-[11px] font-medium">
              {Math.round((stageZoom / 0.8) * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in stage"
              onClick={() => setStageZoom((z: number) => Math.min(1.2, Number((z + 0.1).toFixed(2))))}
              className="p-0.5 text-slate-600 hover:text-blue-600 dark:text-slate-300"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setGridView((v: boolean) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              gridView
                ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200'
            }`}
          >
            <Grid className="h-3.5 w-3.5" />
            Grid View
          </button>
          <button
            type="button"
            onClick={() => setIsPresenting(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
          >
            <Play className="h-3.5 w-3.5" />
            Present
          </button>
          <button
            type="button"
            onClick={() => void handleExportPngZip()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileArchive className="h-3.5 w-3.5" />
            ZIP PNGs
          </button>
          <button
            type="button"
            onClick={() => void handleExportHtmlSlideshow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            HTML
          </button>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              const res = await slidesToPptxBytes(deck);
              if (!res.ok) {
                setNotice(res.error.message);
                return;
              }
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${deck.title || 'presentation'}.pptx`,
                [{ name: 'PowerPoint', extensions: ['pptx'] }],
                res.value,
              );
              setNotice(saved.ok ? `Exported PPTX to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            PPTX
          </button>
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            Export PDF
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
        <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
          <Palette className="h-3.5 w-3.5" />
          Themes:
        </span>
        {SLIDE_THEMES.map((theme: SlideThemePreset) => (
          <button
            key={theme.name}
            type="button"
            onClick={() => handleApplyTheme(theme)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <span
              className="h-2.5 w-2.5 rounded-full border border-slate-300"
              style={{ backgroundColor: theme.bg }}
            />
            {theme.name}
          </button>
        ))}
        <span className="ml-2 text-slate-300 dark:text-slate-700">|</span>
        <span className="font-medium text-slate-600 dark:text-slate-300">Gradient:</span>
        {[
          { label: 'None', value: '' },
          { label: 'Ocean', value: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)' },
          { label: 'Sunset', value: 'linear-gradient(135deg, #f97316 0%, #db2777 100%)' },
          { label: 'Aurora', value: 'linear-gradient(135deg, #10b981 0%, #3b82f6 100%)' },
        ].map((g) => (
          <button
            key={g.label}
            type="button"
            onClick={() =>
              updateActiveSlide((s: SlideItem) => {
                if (!g.value) {
                  const { gradient: _removed, ...rest } = s;
                  return rest;
                }
                return { ...s, gradient: g.value };
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {g.value && (
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundImage: g.value }}
              />
            )}
            {g.label}
          </button>
        ))}
        <span className="ml-2 text-slate-300 dark:text-slate-700">|</span>
        <label className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
          <span>Transition:</span>
          <select
            aria-label="Slide Transition"
            value={activeSlide?.transition ?? 'none'}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
              const transition = e.target.value as SlideTransition;
              updateActiveSlide((s: SlideItem) => ({ ...s, transition }));
            }}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <option value="none">None</option>
            <option value="fade">Fade</option>
            <option value="slide">Slide</option>
          </select>
        </label>
        <span className="ml-2 text-slate-300 dark:text-slate-700">|</span>
        <button
          type="button"
          onClick={() => setShowStageGrid((v: boolean) => !v)}
          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
            showStageGrid
              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
          }`}
        >
          Guides
        </button>
        <button
          type="button"
          onClick={() => {
            setDeck((prev) => ({ ...prev, showSlideNumbers: !(prev.showSlideNumbers ?? false) }));
            markDirty();
          }}
          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
            deck.showSlideNumbers
              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
          }`}
        >
          Slide #
        </button>
      </div>

      {showTemplates && (
        <div className="grid grid-cols-2 gap-2 border-b border-slate-200 bg-slate-50 px-6 py-3 sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950">
          {([
            ['title', 'Pitch Cover', 'Hero title & subtitle'],
            ['two-col', 'Two-Column', 'Side-by-side comparison'],
            ['quote', 'Quote Slide', 'Centered quote & author'],
            ['metrics', 'KPI Metrics', '3-card highlight layout'],
          ] as const).map(([tplKind, tplName, tplDesc]) => (
            <button
              key={tplKind}
              type="button"
              onClick={() => handleApplySlideTemplate(tplKind)}
              className="rounded-lg border border-slate-200 bg-white p-2.5 text-left hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white">{tplName}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{tplDesc}</div>
            </button>
          ))}
        </div>
      )}

      {showFindReplace && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
          <input
            type="text"
            placeholder="Find across slides…"
            value={findText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFindText(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <input
            type="text"
            placeholder="Replace with…"
            value={replaceText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReplaceText(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleFindReplaceSlides}
            className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
          >
            Replace All
          </button>
        </div>
      )}

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {showLeftPanel && (
        <aside className="absolute inset-y-0 left-0 z-30 w-60 shrink-0 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3 shadow-xl md:static md:z-auto md:w-56 md:shadow-none dark:border-slate-800 dark:bg-slate-950">
            <SidebarCloseButton panel="slides sidebar" onClose={(): void => setShowLeftPanel(false)} />
          <button
            type="button"
            onClick={handleAddSlide}
            className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            New Slide
          </button>
          <div className="space-y-2">
            {deck.slides.map((slide: SlideItem, idx: number) => (
              <div
                key={slide.id}
                className={`rounded-lg border p-2 transition ${
                  idx === activeSlideIndex
                    ? 'border-blue-500 bg-blue-50/70 dark:border-sky-400 dark:bg-sky-950/40'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                  <button
                    type="button"
                    onClick={() => {
                      selectSlide(idx);
                    }}
                    className="w-full space-y-1.5 text-left"
                  >
                    <div
                      className="relative h-24 w-full overflow-hidden rounded border border-slate-200 shadow-xs dark:border-slate-700"
                      style={{
                        backgroundColor: slide.backgroundColor,
                        ...(slide.gradient ? { backgroundImage: slide.gradient } : {}),
                      }}
                    >
                      {slide.elements.slice(0, 8).map((el: SlideElement) => (
                        <div
                          key={el.id}
                          style={{
                            position: 'absolute',
                            left: `${(el.x / 960) * 100}%`,
                            top: `${(el.y / 540) * 100}%`,
                            width: `${(el.width / 960) * 100}%`,
                            height: `${(el.height / 540) * 100}%`,
                            backgroundColor: el.kind === 'shape' ? el.fillColor : 'transparent',
                            color: el.textColor,
                            fontSize: `${Math.max(4, el.fontSize * 0.17)}px`,
                            fontWeight: el.bold ? 700 : 400,
                          }}
                          className="overflow-hidden truncate"
                        >
                          {el.kind === 'image' ? '🖼' : el.content}
                        </div>
                      ))}
                    </div>
                    <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {idx + 1}. {slide.title}
                    </div>
                  </button>
                <div className="mt-2 flex items-center justify-end gap-1">
                  <button
                    type="button"
                    aria-label="Move slide up"
                    onClick={() => handleMoveSlide(idx, -1)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move slide down"
                    onClick={() => handleMoveSlide(idx, 1)}
                    className="rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Duplicate slide"
                    onClick={() => {
                      const copy: SlideItem = {
                        ...slide,
                        id: `slide-${Date.now()}`,
                        title: `${slide.title} (Copy)`,
                        elements: slide.elements.map((el: SlideElement, eIdx: number) => ({
                          ...el,
                          id: `el-${Date.now()}-${eIdx}`,
                        })),
                      };
                      setDeck((prev: SlideDeck) => {
                        const next = [...prev.slides];
                        next.splice(idx + 1, 0, copy);
                        return { ...prev, slides: next, updatedAt: Date.now() };
                      });
                      setActiveSlideIndex(idx + 1);
                      markDirty();
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete slide"
                    onClick={() => handleDeleteSlide(idx)}
                    className="rounded p-1 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
        )}

        <main ref={slideScrollRef} onScroll={gridView ? undefined : handleSlideScroll}
          aria-label="Slide canvas" className="relative min-w-0 flex-1 overflow-auto bg-slate-100 dark:bg-slate-950">
          {gridView ? (
            <div className="mx-auto grid w-full max-w-5xl grid-cols-2 gap-4 p-6 sm:grid-cols-3 lg:grid-cols-4">
              {deck.slides.map((s: SlideItem, idx: number) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    selectSlide(idx);
                    setGridView(false);
                  }}
                  style={{ backgroundColor: s.backgroundColor }}
                  className={`flex h-36 flex-col justify-between rounded-xl border p-3 text-left shadow-sm transition hover:border-blue-500 ${
                    idx === activeSlideIndex ? 'ring-2 ring-blue-500' : 'border-slate-200'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-700">
                    {idx + 1}. {s.title}
                  </div>
                  <div className="text-[11px] text-slate-400">{s.elements.length} element(s)</div>
                </button>
              ))}
            </div>
          ) : (
            deck.slides.map((slide: SlideItem, index: number): React.JSX.Element => (
            <section
              key={slide.id}
              data-slide-index={index}
              aria-label={`Slide ${index + 1}`}
              aria-current={index === activeSlideIndex ? 'true' : undefined}
              ref={(section: HTMLElement | null): void => {
                if (section) slideSections.current.set(index, section);
                else slideSections.current.delete(index);
              }}
              onClick={(): void => { if (index !== activeSlideIndex) selectSlide(index); }}
              className="flex min-h-full w-max min-w-full flex-col items-center gap-4 p-6"
            >
              <div
                inert={index !== activeSlideIndex}
                onMouseMove={(e: React.MouseEvent<HTMLDivElement>) => {
                  const resz = resizeRef.current;
                  if (resz) {
                    const dw: number = (e.clientX - resz.startMouseX) / stageZoom;
                    const dh: number = (e.clientY - resz.startMouseY) / stageZoom;
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === resz.elementId
                          ? {
                              ...el,
                              width: Math.max(30, Math.round(resz.origW + dw)),
                              height: Math.max(24, Math.round(resz.origH + dh)),
                            }
                          : el,
                      ),
                    }));
                    return;
                  }
                  const drag = dragRef.current;
                  if (!drag) return;
                  const dx: number = (e.clientX - drag.startMouseX) / stageZoom;
                  const dy: number = (e.clientY - drag.startMouseY) / stageZoom;
                  let nextX: number = Math.round(drag.origX + dx);
                  let nextY: number = Math.round(drag.origY + dy);
                  const draggedEl = slide.elements.find((item) => item.id === drag.elementId);
                  if (draggedEl) {
                    const centerX: number = nextX + draggedEl.width / 2;
                    const centerY: number = nextY + draggedEl.height / 2;
                    if (Math.abs(centerX - 480) <= 10) {
                      nextX = Math.round(480 - draggedEl.width / 2);
                      setSnapGuideX(true);
                    } else {
                      setSnapGuideX(false);
                    }
                    if (Math.abs(centerY - 270) <= 10) {
                      nextY = Math.round(270 - draggedEl.height / 2);
                      setSnapGuideY(true);
                    } else {
                      setSnapGuideY(false);
                    }
                  }
                  updateActiveSlide((s: SlideItem) => ({
                    ...s,
                    elements: s.elements.map((el: SlideElement) =>
                      el.id === drag.elementId ? { ...el, x: nextX, y: nextY } : el,
                    ),
                  }));
                }}
                onMouseUp={() => {
                  dragRef.current = null;
                  resizeRef.current = null;
                  setSnapGuideX(false);
                  setSnapGuideY(false);
                }}
                className="relative my-auto shrink-0 overflow-hidden rounded-xl border border-slate-300 shadow-lg dark:border-slate-700"
                style={{
                  width: Math.round(960 * stageZoom),
                  height: Math.round(540 * stageZoom),
                  backgroundColor: slide.backgroundColor,
                  ...(slide.gradient ? { backgroundImage: slide.gradient } : {}),
                }}
              >
                {snapGuideX && (
                  <div className="pointer-events-none absolute bottom-0 top-0 left-1/2 z-20 w-px -translate-x-1/2 bg-rose-500/80" />
                )}
                {snapGuideY && (
                  <div className="pointer-events-none absolute left-0 right-0 top-1/2 z-20 h-px -translate-y-1/2 bg-rose-500/80" />
                )}
                {showStageGrid && (
                  <div className="pointer-events-none absolute inset-0 z-10 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }, (_v, gi: number) => (
                      <div key={gi} className="border border-dashed border-sky-400/40" />
                    ))}
                  </div>
                )}
                {deck.showSlideNumbers && (
                  <div className="pointer-events-none absolute bottom-2 right-3 z-20 rounded bg-black/35 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {index + 1} / {deck.slides.length}
                  </div>
                )}
                {slide.elements.map((el: SlideElement) => {
                  const isSvgShape: boolean = el.kind === 'shape' && (el.shapeKind ?? 'rect') !== 'rect';
                  return (
                  <div
                    key={el.id}
                    role="button"
                    tabIndex={0}
                    onMouseDown={(e: React.MouseEvent<HTMLDivElement>) => {
                      if (e.shiftKey) {
                        setSelectedElementIds((prev) => {
                          const next = new Set<string>(prev);
                          if (next.has(el.id)) next.delete(el.id);
                          else next.add(el.id);
                          return next;
                        });
                        return;
                      }
                      if (!selectedElementIds.has(el.id)) {
                        setSelectedElementId(el.id);
                      }
                      if (el.locked) return;
                      dragRef.current = {
                        elementId: el.id,
                        startMouseX: e.clientX,
                        startMouseY: e.clientY,
                        origX: el.x,
                        origY: el.y,
                      };
                    }}
                    onDoubleClick={() => {
                      if ((el.kind === 'text' || el.kind === 'shape') && !el.locked) {
                        setInlineEditId(el.id);
                      }
                    }}
                    onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                      if (e.key === 'Enter') setSelectedElementId(el.id);
                    }}
                    style={{
                      position: 'absolute',
                      left: el.x * stageZoom,
                      top: el.y * stageZoom,
                      width: el.width * stageZoom,
                      height: el.height * stageZoom,
                      backgroundColor:
                        el.kind === 'shape' && !isSvgShape
                          ? el.fillColor
                          : el.highlightColor ?? 'transparent',
                      color: el.textColor,
                      fontSize: el.fontSize * stageZoom,
                      fontFamily: el.fontFamily ?? 'inherit',
                      lineHeight: el.lineHeight ?? 1.35,
                      fontWeight: el.bold ? 700 : 400,
                      fontStyle: el.italic ? 'italic' : 'normal',
                      textDecoration:
                        [el.underline ? 'underline' : '', el.strikethrough ? 'line-through' : '']
                          .filter(Boolean)
                          .join(' ') || 'none',
                      textAlign: el.textAlign ?? 'left',
                      transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                      opacity: el.opacity ?? 1,
                      borderRadius: el.borderRadius ?? 0,
                      borderWidth: el.borderWidth ?? 0,
                      borderStyle: (el.borderWidth ?? 0) > 0 ? 'solid' : 'none',
                      borderColor: el.borderColor ?? '#0F172A',
                      boxShadow: el.shadow ? '0 8px 20px rgba(15, 23, 42, 0.25)' : 'none',
                    }}
                    className={`${el.locked ? 'cursor-default' : 'cursor-move'} whitespace-pre-wrap select-none p-1.5 ${
                      selectedElementIds.has(el.id)
                        ? 'ring-2 ring-blue-500'
                        : 'hover:ring-1 hover:ring-slate-300'
                    }`}
                  >
                    {el.kind === 'image' ? (
                      <img
                        src={el.content}
                        alt="Slide element"
                        style={{
                          filter:
                            el.imageFilter === 'grayscale'
                              ? 'grayscale(100%)'
                              : el.imageFilter === 'sepia'
                                ? 'sepia(85%)'
                                : el.imageFilter === 'blur'
                                  ? 'blur(2px)'
                                  : el.imageFilter === 'contrast'
                                    ? 'contrast(145%)'
                                    : undefined,
                        }}
                        className="h-full w-full object-contain pointer-events-none"
                      />
                    ) : el.kind === 'table' && el.tableRows ? (
                      <table className="h-full w-full border-collapse border border-slate-300 bg-white/95 text-[11px] text-slate-900">
                        <tbody>
                          {el.tableRows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cellVal, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`border border-slate-300 p-0 ${
                                    rIdx === 0 ? 'bg-slate-100 font-semibold' : ''
                                  }`}
                                >
                                  <input
                                    type="text"
                                    value={cellVal}
                                    onMouseDown={(e: React.MouseEvent<HTMLInputElement>) => e.stopPropagation()}
                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                      const nextVal: string = e.target.value;
                                      updateActiveSlide((s: SlideItem) => ({
                                        ...s,
                                        elements: s.elements.map((item) => {
                                          if (item.id !== el.id || !item.tableRows) return item;
                                          const nextRows = item.tableRows.map((rw, ri) =>
                                            ri === rIdx
                                              ? rw.map((cv, ci) => (ci === cIdx ? nextVal : cv))
                                              : rw,
                                          );
                                          return { ...item, tableRows: nextRows };
                                        }),
                                      }));
                                    }}
                                    className="h-full w-full bg-transparent px-1.5 py-0.5 text-[11px] focus:outline-none"
                                  />
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : inlineEditId === el.id && (el.kind === 'text' || el.kind === 'shape') ? (
                      <textarea
                        autoFocus
                        value={el.content}
                        onMouseDown={(e: React.MouseEvent<HTMLTextAreaElement>) => e.stopPropagation()}
                        onBlur={() => setInlineEditId(null)}
                        onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
                          if (e.key === 'Escape') setInlineEditId(null);
                        }}
                        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                          const txt: string = e.target.value;
                          updateActiveSlide((s: SlideItem) => ({
                            ...s,
                            elements: s.elements.map((item) =>
                              item.id === el.id ? { ...item, content: txt } : item,
                            ),
                          }));
                        }}
                        style={{ textAlign: el.textAlign ?? 'left' }}
                        className="relative z-10 h-full w-full resize-none bg-transparent focus:outline-none"
                      />
                    ) : isSvgShape ? (
                      renderSlideShapeSvg(el)
                    ) : (
                      el.content
                    )}
                    {selectedElementId === el.id && (
                      <span
                        role="presentation"
                        onMouseDown={(e: React.MouseEvent<HTMLSpanElement>) => {
                          e.stopPropagation();
                          resizeRef.current = {
                            elementId: el.id,
                            startMouseX: e.clientX,
                            startMouseY: e.clientY,
                            origW: el.width,
                            origH: el.height,
                          };
                        }}
                        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
                      />
                    )}
                  </div>
                  );
                })}
              </div>

              <div className="w-full max-w-3xl" inert={index !== activeSlideIndex}>
                <textarea
                  rows={2}
                  placeholder="Speaker notes for this slide…"
                  value={slide.notes}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                    const notes: string = e.target.value;
                    updateActiveSlide((s: SlideItem) => ({ ...s, notes }));
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                />
              </div>
            </section>
            ))
          )}
        </main>

        {selectedElement && showProperties && (
          <aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="element properties" onClose={(): void => setShowProperties(false)} />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Element Properties
            </h3>
            {selectedElement.kind === 'text' && (
              <>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Text</span>
                  <textarea
                    rows={3}
                    value={selectedElement.content}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                      const text: string = e.target.value;
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, content: text } : el,
                        ),
                      }));
                    }}
                    className="w-full rounded-md border border-slate-200 p-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Bold text"
                    onClick={() =>
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, bold: !el.bold } : el,
                        ),
                      }))
                    }
                    className={`flex-1 rounded border py-1 flex justify-center ${
                      selectedElement.bold
                        ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Italic text"
                    onClick={() =>
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, italic: !el.italic } : el,
                        ),
                      }))
                    }
                    className={`flex-1 rounded border py-1 flex justify-center ${
                      selectedElement.italic
                        ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Underline text"
                    onClick={() =>
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, underline: !el.underline } : el,
                        ),
                      }))
                    }
                    className={`flex-1 rounded border py-1 flex justify-center ${
                      selectedElement.underline
                        ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Underline className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Strikethrough text"
                    onClick={() =>
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id
                            ? { ...el, strikethrough: !el.strikethrough }
                            : el,
                        ),
                      }))
                    }
                    className={`flex-1 rounded border py-1 flex justify-center ${
                      selectedElement.strikethrough
                        ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <Strikethrough className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  {([
                    ['left', <AlignLeft key="l" className="h-3.5 w-3.5" />],
                    ['center', <AlignCenter key="c" className="h-3.5 w-3.5" />],
                    ['right', <AlignRight key="r" className="h-3.5 w-3.5" />],
                  ] as const).map(([alignVal, iconNode]) => (
                    <button
                      key={alignVal}
                      type="button"
                      aria-label={`Align ${alignVal}`}
                      onClick={() =>
                        updateActiveSlide((s: SlideItem) => ({
                          ...s,
                          elements: s.elements.map((el: SlideElement) =>
                            el.id === selectedElement.id ? { ...el, textAlign: alignVal } : el,
                          ),
                        }))
                      }
                      className={`flex-1 rounded border py-1 flex justify-center ${
                        (selectedElement.textAlign ?? 'left') === alignVal
                          ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {iconNode}
                    </button>
                  ))}
                </div>
                <div className="space-y-1 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Text Style</span>
                  <select
                    aria-label="Slide element text style"
                    defaultValue=""
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                      const preset = TEXT_STYLE_PRESETS.find((p) => p.id === e.target.value);
                      if (!preset) return;
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id
                            ? { ...el, fontSize: preset.fontSize, bold: preset.bold }
                            : el,
                        ),
                      }));
                    }}
                    className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">Choose style preset…</option>
                    {TEXT_STYLE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} ({p.fontSize}px)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 text-xs">
                  <span className="block font-medium text-slate-700 dark:text-slate-300">Font Family</span>
                  <FontPicker
                    value={selectedElement.fontFamily ?? 'Arial, Helvetica, sans-serif'}
                    onChange={(fontFamily: string) => {
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, fontFamily } : el,
                        ),
                      }));
                    }}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const lines: string[] = selectedElement.content.split('\n');
                      const bulleted: string = lines
                        .map((l: string) => (l.startsWith('• ') ? l.slice(2) : `• ${l}`))
                        .join('\n');
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, content: bulleted } : el,
                        ),
                      }));
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                  >
                    <List className="h-3 w-3" />
                    Bullets
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const lines: string[] = selectedElement.content.split('\n');
                      const numbered: string = lines
                        .map((l: string, i: number) =>
                          /^\d+\.\s/.test(l) ? l.replace(/^\d+\.\s/, '') : `${i + 1}. ${l}`,
                        )
                        .join('\n');
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, content: numbered } : el,
                        ),
                      }));
                    }}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                  >
                    <ListOrdered className="h-3 w-3" />
                    Numbered
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="block space-y-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Line Height</span>
                    <select
                      value={selectedElement.lineHeight ?? 1.35}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                        const lineHeight: number = Number(e.target.value);
                        updateActiveSlide((s: SlideItem) => ({
                          ...s,
                          elements: s.elements.map((el: SlideElement) =>
                            el.id === selectedElement.id ? { ...el, lineHeight } : el,
                          ),
                        }));
                      }}
                      className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value={1.15}>1.15</option>
                      <option value={1.35}>1.35</option>
                      <option value={1.6}>1.6</option>
                      <option value={2}>2.0</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                      <Highlighter className="h-3 w-3" />
                      Highlight
                    </span>
                    <input
                      type="color"
                      value={selectedElement.highlightColor ?? '#ffffff'}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const highlightColor: string = e.target.value;
                        updateActiveSlide((s: SlideItem) => ({
                          ...s,
                          elements: s.elements.map((el: SlideElement) =>
                            el.id === selectedElement.id ? { ...el, highlightColor } : el,
                          ),
                        }));
                      }}
                      className="h-7 w-full cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                    />
                  </label>
                </div>
                <label className="block space-y-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                    <Link2 className="h-3 w-3" />
                    Hyperlink URL
                  </span>
                  <input
                    type="url"
                    placeholder="https://…"
                    value={selectedElement.href ?? ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const href: string = e.target.value;
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) => {
                          if (el.id !== selectedElement.id) return el;
                          if (!href.trim()) {
                            const { href: _removed, ...rest } = el;
                            return rest;
                          }
                          return { ...el, href };
                        }),
                      }));
                    }}
                    className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Font Size</span>
                  <input
                    type="number"
                    min={10}
                    max={96}
                    value={selectedElement.fontSize}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const fontSize: number = Number(e.target.value) || 18;
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, fontSize } : el,
                        ),
                      }));
                    }}
                    className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <label className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Text Color</span>
                  <input
                    type="color"
                    value={selectedElement.textColor}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const textColor: string = e.target.value;
                      updateActiveSlide((s: SlideItem) => ({
                        ...s,
                        elements: s.elements.map((el: SlideElement) =>
                          el.id === selectedElement.id ? { ...el, textColor } : el,
                        ),
                      }));
                    }}
                    className="h-6 w-10 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                  />
                </label>
              </>
            )}
            {selectedElement.kind === 'shape' && (
              <label className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Fill Color</span>
                <input
                  type="color"
                  value={selectedElement.fillColor}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const fillColor: string = e.target.value;
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, fillColor } : el,
                      ),
                    }));
                  }}
                  className="h-6 w-10 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                />
              </label>
            )}
            {selectedElement.kind === 'image' && (
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Image Filter</span>
                <select
                  value={selectedElement.imageFilter ?? 'none'}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    const imageFilter = e.target.value as 'none' | 'grayscale' | 'sepia' | 'blur' | 'contrast';
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, imageFilter } : el,
                      ),
                    }));
                  }}
                  className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="none">None</option>
                  <option value="grayscale">Grayscale</option>
                  <option value="sepia">Sepia</option>
                  <option value="blur">Soft Blur</option>
                  <option value="contrast">High Contrast</option>
                </select>
              </label>
            )}
            <div className="space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Align {selectedElementIds.size > 1 ? `(${selectedElementIds.size} selected)` : 'on Slide'}
              </span>
              <div className="grid grid-cols-6 gap-1">
                {([
                  ['left', 'L'],
                  ['center', 'C'],
                  ['right', 'R'],
                  ['top', 'T'],
                  ['middle', 'M'],
                  ['bottom', 'B'],
                ] as const).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleAlignSelectedElements(m)}
                    className="rounded border border-slate-200 py-1 text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Border px</span>
                <input
                  type="number"
                  min={0}
                  max={16}
                  value={selectedElement.borderWidth ?? 0}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const borderWidth: number = Math.max(0, Number(e.target.value) || 0);
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, borderWidth } : el,
                      ),
                    }));
                  }}
                  className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Border Color</span>
                <input
                  type="color"
                  value={selectedElement.borderColor ?? '#0F172A'}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const borderColor: string = e.target.value;
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, borderColor } : el,
                      ),
                    }));
                  }}
                  className="h-7 w-full cursor-pointer rounded border border-slate-200 bg-transparent p-0"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Width</span>
                <input
                  type="number"
                  value={selectedElement.width}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const width: number = Math.max(20, Number(e.target.value) || 40);
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, width } : el,
                      ),
                    }));
                  }}
                  className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Height</span>
                <input
                  type="number"
                  value={selectedElement.height}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const height: number = Math.max(20, Number(e.target.value) || 40);
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, height } : el,
                      ),
                    }));
                  }}
                  className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Opacity ({Math.round((selectedElement.opacity ?? 1) * 100)}%)
              </span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.1}
                value={selectedElement.opacity ?? 1}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const opacity: number = Number(e.target.value);
                  updateActiveSlide((s: SlideItem) => ({
                    ...s,
                    elements: s.elements.map((el: SlideElement) =>
                      el.id === selectedElement.id ? { ...el, opacity } : el,
                    ),
                  }));
                }}
                className="w-full"
              />
            </label>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700 dark:text-slate-300">Radius</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={selectedElement.borderRadius ?? 0}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const borderRadius: number = Math.max(0, Number(e.target.value) || 0);
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, borderRadius } : el,
                      ),
                    }));
                  }}
                  className="w-full rounded-md border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </label>
              <label className="flex items-end gap-1.5 pb-1.5 font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={selectedElement.shadow ?? false}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const shadow: boolean = e.target.checked;
                    updateActiveSlide((s: SlideItem) => ({
                      ...s,
                      elements: s.elements.map((el: SlideElement) =>
                        el.id === selectedElement.id ? { ...el, shadow } : el,
                      ),
                    }));
                  }}
                />
                Shadow
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                <RotateCw className="h-3 w-3" />
                Rotation ({selectedElement.rotation ?? 0}°)
              </span>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={selectedElement.rotation ?? 0}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const rotation: number = Number(e.target.value);
                  updateActiveSlide((s: SlideItem) => ({
                    ...s,
                    elements: s.elements.map((el: SlideElement) =>
                      el.id === selectedElement.id ? { ...el, rotation } : el,
                    ),
                  }));
                }}
                className="w-full"
              />
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const dup: SlideElement = {
                    ...selectedElement,
                    id: `el-${Date.now()}`,
                    x: selectedElement.x + 24,
                    y: selectedElement.y + 24,
                  };
                  updateActiveSlide((s: SlideItem) => ({ ...s, elements: [...s.elements, dup] }));
                  setSelectedElementId(dup.id);
                }}
                className="flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
              >
                <Copy className="h-3 w-3" />
                Duplicate
              </button>
              <button
                type="button"
                aria-label="Bring Forward"
                onClick={() => {
                  updateActiveSlide((s: SlideItem) => {
                    const idx: number = s.elements.findIndex((e) => e.id === selectedElement.id);
                    if (idx < 0 || idx >= s.elements.length - 1) return s;
                    const arr = [...s.elements];
                    const a = arr[idx];
                    const b = arr[idx + 1];
                    if (!a || !b) return s;
                    arr[idx] = b;
                    arr[idx + 1] = a;
                    return { ...s, elements: arr };
                  });
                }}
                className="rounded-md border border-slate-200 px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Send Backward"
                onClick={() => {
                  updateActiveSlide((s: SlideItem) => {
                    const idx: number = s.elements.findIndex((e) => e.id === selectedElement.id);
                    if (idx <= 0) return s;
                    const arr = [...s.elements];
                    const a = arr[idx];
                    const b = arr[idx - 1];
                    if (!a || !b) return s;
                    arr[idx] = b;
                    arr[idx - 1] = a;
                    return { ...s, elements: arr };
                  });
                }}
                className="rounded-md border border-slate-200 px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                updateActiveSlide((s: SlideItem) => ({
                  ...s,
                  elements: s.elements.map((el: SlideElement) =>
                    el.id === selectedElement.id ? { ...el, locked: !el.locked } : el,
                  ),
                }))
              }
              className="flex w-full items-center justify-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
            >
              {selectedElement.locked ? (
                <>
                  <Unlock className="h-3.5 w-3.5" />
                  Unlock Element
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  Lock Element
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                updateActiveSlide((s: SlideItem) => ({
                  ...s,
                  elements: s.elements.filter((el: SlideElement) => el.id !== selectedElement.id),
                }));
                setSelectedElementId(null);
              }}
              className="w-full rounded-md bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-400"
            >
              Remove Element
            </button>
          </aside>
        )}

        {showComments && (
          <aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="deck comments" onClose={(): void => setShowComments(false)} />
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Deck Comments
            </div>
            <div className="space-y-2">
              <textarea
                rows={2}
                placeholder="Add a comment…"
                value={commentInput}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCommentInput(e.target.value)}
                className="w-full rounded border border-slate-200 p-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={handleAddComment}
                className="w-full rounded bg-blue-600 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Post Comment
              </button>
            </div>
            <div className="space-y-2">
              {(deck.comments ?? []).map((c: DocComment) => (
                <div
                  key={c.id}
                  className={`rounded-lg border p-2.5 text-xs ${
                    c.resolved
                      ? 'border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-950'
                      : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/20'
                  }`}
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-200">{c.author}</div>
                  <p className="mt-1 text-slate-700 dark:text-slate-300">{c.text}</p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDeck((prev: SlideDeck) => ({
                          ...prev,
                          comments: (prev.comments ?? []).map((item: DocComment) =>
                            item.id === c.id ? { ...item, resolved: !item.resolved } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      {c.resolved ? 'Reopen' : 'Resolve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeck((prev: SlideDeck) => ({
                          ...prev,
                          comments: (prev.comments ?? []).filter((item: DocComment) => item.id !== c.id),
                        }));
                        markDirty();
                      }}
                      className="text-[11px] font-medium text-rose-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}

        {showHistory && (
          <aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="deck history" onClose={(): void => setShowHistory(false)} />
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Version History
              </span>
              <button
                type="button"
                onClick={handleSaveSnapshot}
                className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
              >
                Save Snapshot
              </button>
            </div>
            {(deck.snapshots ?? []).length === 0 ? (
              <p className="text-xs text-slate-400">No snapshots yet.</p>
            ) : (
              <div className="space-y-2">
                {(deck.snapshots ?? []).map((snap: DocSnapshot) => (
                  <div
                    key={snap.id}
                    className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                  >
                    <div className="font-medium text-slate-800 dark:text-slate-200">{snap.label}</div>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const restored = JSON.parse(snap.htmlContent) as ReadonlyArray<SlideItem>;
                          setDeck((prev: SlideDeck) => ({
                            ...prev,
                            slides: restored,
                            updatedAt: Date.now(),
                          }));
                          setActiveSlideIndex(0);
                          markDirty();
                          setNotice(`Restored "${snap.label}".`);
                        } catch {
                          setNotice('Failed to restore slide snapshot.');
                        }
                      }}
                      className="mt-1.5 text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      Restore this version
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
