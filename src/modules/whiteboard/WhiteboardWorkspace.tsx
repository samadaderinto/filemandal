import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignLeft,
  AlignRight,
  ArrowUpRight,
  Bold,
  Circle,
  Copy,
  Diamond,
  Eraser,
  FileDown,
  FlipHorizontal,
  Frame,
  Grid,
  Group,
  Hand,
  ImagePlus,
  Italic,
  Maximize2,
  Minus,
  MousePointer,
  PanelLeft,
  Pen,
  Redo2,
  RotateCw,
  Sparkles,
  Square,
  StickyNote,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  Ungroup,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FontPicker, TEXT_STYLE_PRESETS } from '../../components/FontPicker';
import { SaveIndicator } from '../../components/SaveIndicator';
import { imagesToPdf } from '../../engines/pdfEngine';
import {
  getContentBounds,
  getElementBounds,
  hitTestElement,
  normalizeShapeBounds,
  rectIntersectsElement,
  renderWhiteboardToCanvas,
  whiteboardToSvg,
  type MarqueeRect,
} from '../../engines/whiteboardEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { getFilemanApi } from '../../services/ipcClient';
import {
  type WhiteboardDocument,
  type WhiteboardElement,
  type WhiteboardPoint,
} from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';
import { type WhiteboardTool } from '../../shared/stateMachines';

import { anchoredOffset, edgeSpeed } from '../../engines/whiteboardViewport';

type BoardMove = Pick<React.MouseEvent<HTMLCanvasElement>, 'clientX' | 'clientY' | 'currentTarget' | 'shiftKey'>;

export interface WhiteboardWorkspaceProps {
  readonly initialFilePath?: string | null;
}

const STROKE_PRESETS: ReadonlyArray<string> = [
  '#1E293B',
  '#DC2626',
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
];

const FILL_PRESETS: ReadonlyArray<string> = [
  'transparent',
  '#FEE2E2',
  '#DBEAFE',
  '#D1FAE5',
  '#FEF3C7',
  '#EDE9FE',
];

function createInitialBoard(): WhiteboardDocument {
  return {
    id: `board-${crypto.randomUUID()}`,
    title: 'Untitled Whiteboard',
    backgroundColor: '#FFFFFF',
    gridEnabled: true,
    elements: [],
    updatedAt: Date.now(),
  };
}

function toBoardFileName(doc: WhiteboardDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmboard.json`;
}

export const WhiteboardWorkspace: React.FC<WhiteboardWorkspaceProps> = ({
  initialFilePath = null,
}) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const history: UseUndoRedoResult<WhiteboardDocument> = useUndoRedo<WhiteboardDocument>(createInitialBoard());
  const {
    value: board,
    set: setBoard,
    canUndo,
    canRedo,
    undo,
    redo,
    reset: resetDocument,
  } = history;

  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toBoardFileName(board),
  );
  const [tool, setTool] = useState<WhiteboardTool>('select');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const selectedId: string | null = selectedIds.size === 1 ? (Array.from(selectedIds)[0] ?? null) : null;
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [strokeColor, setStrokeColor] = useState<string>('#1E293B');
  const [fillColor, setFillColor] = useState<string>('transparent');
  const [strokeWidth, setStrokeWidth] = useState<number>(2);
  const [strokeStyle, setStrokeStyle] = useState<'solid' | 'dashed' | 'dotted'>('solid');
  const [roughness, setRoughness] = useState<0 | 1>(1);
  const [opacity, setOpacity] = useState<number>(1);
  const [fontSize, setFontSize] = useState<number>(20);
  const [fontFamily, setFontFamily] = useState<string>('"Comic Sans MS", "Comic Sans", cursive');
  const [laserTrail, setLaserTrail] = useState<ReadonlyArray<WhiteboardPoint>>([]);
  const [zoom, setZoom] = useState<number>(1);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(false);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(() => window.innerWidth >= 768);
  const [pan, setPan] = useState<WhiteboardPoint>({ x: 0, y: 0 });
  const [draftElement, setDraftElement] = useState<WhiteboardElement | null>(null);
  const [textPromptPos, setTextPromptPos] = useState<WhiteboardPoint | null>(null);
  const [editingShapeId, setEditingShapeId] = useState<string | null>(null);
  const [textPromptValue, setTextPromptValue] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);

  const spaceHeld = useRef<boolean>(false);
  const pointer = useRef<number | null>(null);
  const sample = useRef<BoardMove | null>(null);
  const finishGesture = useRef<() => void>(() => undefined);
  const scheduleScroll = useRef<() => void>(() => undefined);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textOpenedAtRef = useRef<number>(0);

  useEffect(() => {
    if (!textPromptPos) return;
    textOpenedAtRef.current = Date.now();
    const focusNow = (): void => {
      const el = textInputRef.current;
      if (el) {
        el.focus();
      }
    };
    const raf = window.requestAnimationFrame(focusNow);
    const timer = window.setTimeout(focusNow, 30);
    return (): void => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [textPromptPos]);
  const clipboardRef = useRef<ReadonlyArray<WhiteboardElement>>([]);
  const interactionRef = useRef<{
    readonly mode: 'draw' | 'move' | 'resize' | 'pan' | 'marquee';
    readonly startWorld: WhiteboardPoint;
    readonly startScreen: WhiteboardPoint;
    readonly origPan: WhiteboardPoint;
    readonly origElement?: WhiteboardElement;
    readonly origElements?: ReadonlyArray<WhiteboardElement>;
  } | null>(null);

  const handleSave = useCallback(
    async (value: WhiteboardDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toBoardFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<WhiteboardDocument>({
    data: board,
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
          if (typeof parsed === 'object' && parsed !== null && 'elements' in parsed) {
            resetDocument(parsed as WhiteboardDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse whiteboard file.');
        }
      }
    })();
  }, [initialFilePath, setBoard]);

  const [canvasSize, setCanvasSize] = useState<{ readonly width: number; readonly height: number }>({ width: 0, height: 0 });

  useEffect((): (() => void) | undefined => {
    const container: HTMLDivElement | null = containerRef.current;
    if (!container) return undefined;
    const syncSize = (): void => {
      const width: number = container.clientWidth;
      const height: number = container.clientHeight;
      if (width && height) setCanvasSize((previous: typeof canvasSize): typeof canvasSize =>
        previous.width === width && previous.height === height ? previous : { width, height });
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', syncSize);
      return (): void => window.removeEventListener('resize', syncSize);
    }
    const observer: ResizeObserver = new ResizeObserver(syncSize);
    observer.observe(container);
    return (): void => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (canvasSize.width && canvasRef.current.width !== canvasSize.width) canvasRef.current.width = canvasSize.width;
    if (canvasSize.height && canvasRef.current.height !== canvasSize.height) canvasRef.current.height = canvasSize.height;
    const renderDoc: WhiteboardDocument = draftElement
      ? { ...board, elements: [...board.elements, draftElement] }
      : board;
    renderWhiteboardToCanvas(
      canvasRef.current,
      renderDoc,
      selectedIds,
      pan,
      zoom,
      marqueeRect,
      laserTrail,
    );
  }, [canvasSize, board, draftElement, selectedIds, pan, zoom, marqueeRect, laserTrail]);

  const handleGroupSelected = useCallback((): void => {
    if (selectedIds.size < 2) return;
    const newGroupId: string = `grp-${Date.now()}`;
    setBoard((prev: WhiteboardDocument) => ({
      ...prev,
      elements: prev.elements.map((el) =>
        selectedIds.has(el.id) ? { ...el, groupId: newGroupId } : el,
      ),
    }));
    markDirty();
  }, [selectedIds, setBoard, markDirty]);

  const handleUngroupSelected = useCallback((): void => {
    if (selectedIds.size === 0) return;
    setBoard((prev: WhiteboardDocument) => ({
      ...prev,
      elements: prev.elements.map((el) => {
        if (!selectedIds.has(el.id) || el.groupId === undefined) return el;
        const { groupId: _removed, ...rest } = el;
        return rest;
      }),
    }));
    markDirty();
  }, [selectedIds, setBoard, markDirty]);

  useEffect(() => {
    if (!workspaceActive) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !(e.target instanceof HTMLElement && e.target.isContentEditable)) {
        spaceHeld.current = true;
        if (!(e.target instanceof HTMLButtonElement)) e.preventDefault();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) handleUngroupSelected();
        else handleGroupSelected();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selectedIds.size > 0) {
        e.preventDefault();
        clipboardRef.current = board.elements.filter((el) => selectedIds.has(el.id));
        setNotice(`Copied ${clipboardRef.current.length} element(s).`);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && clipboardRef.current.length > 0) {
        e.preventDefault();
        const now: number = Date.now();
        const pasted: WhiteboardElement[] = clipboardRef.current.map((el, idx) => ({
          ...el,
          id: `wb-${now}-${idx}`,
          x: el.x + 28,
          y: el.y + 28,
          ...(el.endX !== undefined ? { endX: el.endX + 28 } : {}),
          ...(el.endY !== undefined ? { endY: el.endY + 28 } : {}),
          ...(el.points ? { points: el.points.map((pt) => ({ x: pt.x + 28, y: pt.y + 28 })) } : {}),
        }));
        setBoard((prev: WhiteboardDocument) => ({
          ...prev,
          elements: [...prev.elements, ...pasted],
        }));
        setSelectedIds(new Set<string>(pasted.map((el) => el.id)));
        clipboardRef.current = pasted;
        markDirty();
        return;
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && selectedIds.size > 0) {
        setBoard((prev: WhiteboardDocument) => ({
          ...prev,
          elements: prev.elements.filter((el: WhiteboardElement) => !selectedIds.has(el.id)),
        }));
        setSelectedIds(new Set<string>());
        markDirty();
        return;
      }
      if (e.key === 'Enter' && selectedIds.size === 1) {
        const onlyId = Array.from(selectedIds)[0];
        const hit = board.elements.find((el) => el.id === onlyId);
        if (hit) {
          e.preventDefault();
          setEditingShapeId(hit.id);
          setTextPromptValue(hit.text ?? '');
          setTextPromptPos({ x: hit.x, y: hit.y });
          return;
        }
      }
      const keyMap: Record<string, WhiteboardTool> = {
        v: 'select',
        h: 'pan',
        r: 'rectangle',
        d: 'diamond',
        o: 'ellipse',
        a: 'arrow',
        l: 'line',
        p: 'pen',
        t: 'text',
        f: 'frame',
        k: 'laser',
        e: 'eraser',
      };
      const mapped: WhiteboardTool | undefined = keyMap[e.key.toLowerCase()];
      if (mapped) setTool(mapped);
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [workspaceActive, selectedIds, board.elements, setBoard, markDirty, handleGroupSelected, handleUngroupSelected]);

  const toWorldPoint = (e: BoardMove, offset: WhiteboardPoint = pan): WhiteboardPoint => {
    const rect: DOMRect = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / zoom - offset.x,
      y: (e.clientY - rect.top) / zoom - offset.y,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const world: WhiteboardPoint = toWorldPoint(e);

    if (tool === 'pan' || spaceHeld.current || e.button === 1) {
      interactionRef.current = {
        mode: 'pan',
        startWorld: world,
        startScreen: { x: e.clientX, y: e.clientY },
        origPan: pan,
      };
      return;
    }

    if (tool === 'text') {
      e.preventDefault();
      if (textPromptPos) {
        handleCommitText();
        return;
      }
      setEditingShapeId(null);
      setTextPromptPos(world);
      setTextPromptValue('');
      return;
    }

    if (tool === 'eraser') {
      const hit = [...board.elements].reverse().find((el) => hitTestElement(el, world.x, world.y));
      if (hit) {
        setBoard((prev: WhiteboardDocument) => ({
          ...prev,
          elements: prev.elements.filter((el) => el.id !== hit.id),
        }));
        markDirty();
      }
      return;
    }

    if (tool === 'select') {
      const currentSel = selectedId ? board.elements.find((el) => el.id === selectedId) : undefined;
      if (
        currentSel &&
        world.x >= currentSel.x + currentSel.width - 4 &&
        world.x <= currentSel.x + currentSel.width + 18 &&
        world.y >= currentSel.y + currentSel.height - 4 &&
        world.y <= currentSel.y + currentSel.height + 18
      ) {
        interactionRef.current = {
          mode: 'resize',
          startWorld: world,
          startScreen: { x: e.clientX, y: e.clientY },
          origPan: pan,
          origElement: currentSel,
        };
        return;
      }
      const hit = [...board.elements].reverse().find((el) => hitTestElement(el, world.x, world.y));
      if (hit) {
        const hitGroupIds: string[] = hit.groupId
          ? board.elements.filter((el) => el.groupId === hit.groupId).map((el) => el.id)
          : [hit.id];
        let nextSet: Set<string>;
        if (e.shiftKey) {
          nextSet = new Set<string>(selectedIds);
          for (const gid of hitGroupIds) {
            if (nextSet.has(gid)) nextSet.delete(gid);
            else nextSet.add(gid);
          }
        } else if (selectedIds.has(hit.id)) {
          nextSet = new Set<string>(selectedIds);
        } else {
          nextSet = new Set<string>(hitGroupIds);
        }
        setSelectedIds(nextSet);
        const origElements = board.elements.filter((el) => nextSet.has(el.id) && !el.locked);
        if (origElements.length > 0) {
          interactionRef.current = {
            mode: 'move',
            startWorld: world,
            startScreen: { x: e.clientX, y: e.clientY },
            origPan: pan,
            origElement: hit,
            origElements,
          };
        }
      } else {
        if (!e.shiftKey) {
          setSelectedIds(new Set<string>());
        }
        setMarqueeRect({ x: world.x, y: world.y, width: 0, height: 0 });
        interactionRef.current = {
          mode: 'marquee',
          startWorld: world,
          startScreen: { x: e.clientX, y: e.clientY },
          origPan: pan,
        };
      }
      return;
    }

    if (tool === 'laser') {
      setLaserTrail([world]);
      interactionRef.current = {
        mode: 'draw',
        startWorld: world,
        startScreen: { x: e.clientX, y: e.clientY },
        origPan: pan,
      };
      return;
    }

    const baseEl: WhiteboardElement = {
      id: `wb-${Date.now()}`,
      kind: tool,
      x: world.x,
      y: world.y,
      width: 0,
      height: 0,
      endX: world.x,
      endY: world.y,
      strokeColor,
      fillColor,
      strokeWidth,
      strokeStyle,
      roughness,
      opacity,
      fontSize,
      fontFamily,
      ...(tool === 'frame' ? { text: 'Frame' } : {}),
    };
    const newEl: WhiteboardElement = tool === 'pen' ? { ...baseEl, points: [world] } : baseEl;
    setDraftElement(newEl);
    interactionRef.current = {
      mode: 'draw',
      startWorld: world,
      startScreen: { x: e.clientX, y: e.clientY },
      origPan: pan,
    };
  };

  const handleMouseMove = (e: BoardMove, offset: WhiteboardPoint = pan): void => {
    const act = interactionRef.current;
    if (!act) return;

    if (act.mode === 'pan') {
      setPan({
        x: act.origPan.x + (e.clientX - act.startScreen.x) / zoom,
        y: act.origPan.y + (e.clientY - act.startScreen.y) / zoom,
      });
      return;
    }

    const world: WhiteboardPoint = toWorldPoint(e, offset);

    if (tool === 'laser' && act.mode === 'draw') {
      setLaserTrail((prev) => [...prev.slice(-30), world]);
      return;
    }

    if (act.mode === 'resize' && act.origElement) {
      const orig = act.origElement;
      const rawW: number = Math.max(16, orig.width + (world.x - act.startWorld.x));
      const rawH: number = Math.max(16, orig.height + (world.y - act.startWorld.y));
      const nextW: number = snapToGrid ? Math.round(rawW / 20) * 20 : rawW;
      const nextH: number = snapToGrid ? Math.round(rawH / 20) * 20 : rawH;
      setBoard((prev: WhiteboardDocument) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === orig.id ? { ...orig, width: nextW, height: nextH } : el,
        ),
      }));
      return;
    }

    if (act.mode === 'marquee') {
      const rw: number = world.x - act.startWorld.x;
      const rh: number = world.y - act.startWorld.y;
      setMarqueeRect({ x: act.startWorld.x, y: act.startWorld.y, width: rw, height: rh });
      return;
    }

    if (act.mode === 'move' && act.origElements && act.origElements.length > 0) {
      const rawDx: number = world.x - act.startWorld.x;
      const rawDy: number = world.y - act.startWorld.y;
      const dx: number = snapToGrid ? Math.round(rawDx / 20) * 20 : rawDx;
      const dy: number = snapToGrid ? Math.round(rawDy / 20) * 20 : rawDy;
      const origById: Map<string, WhiteboardElement> = new Map<string, WhiteboardElement>();
      for (const origEl of act.origElements) {
        origById.set(origEl.id, origEl);
      }
      setBoard((prev: WhiteboardDocument) => ({
        ...prev,
        elements: prev.elements.map((el): WhiteboardElement => {
          const orig = origById.get(el.id);
          if (!orig) return el;
          const moved: WhiteboardElement = {
            ...orig,
            x: orig.x + dx,
            y: orig.y + dy,
            ...(orig.endX !== undefined ? { endX: orig.endX + dx } : {}),
            ...(orig.endY !== undefined ? { endY: orig.endY + dy } : {}),
            ...(orig.points ? { points: orig.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) } : {}),
          };
          return moved;
        }),
      }));
      return;
    }

    if (act.mode === 'draw' && draftElement) {
      if (draftElement.kind === 'pen') {
        setDraftElement((prev) =>
          prev ? { ...prev, points: [...(prev.points ?? []), world] } : null,
        );
      } else if (draftElement.kind === 'line' || draftElement.kind === 'arrow') {
        setDraftElement((prev) => (prev ? { ...prev, endX: world.x, endY: world.y } : null));
      } else {
        let endX: number = world.x;
        let endY: number = world.y;
        if (e.shiftKey) {
          const size: number = Math.max(
            Math.abs(world.x - act.startWorld.x),
            Math.abs(world.y - act.startWorld.y),
          );
          endX = act.startWorld.x + Math.sign(world.x - act.startWorld.x || 1) * size;
          endY = act.startWorld.y + Math.sign(world.y - act.startWorld.y || 1) * size;
        }
        const bounds = normalizeShapeBounds(act.startWorld.x, act.startWorld.y, endX, endY);
        setDraftElement((prev) =>
          prev
            ? {
                ...prev,
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
              }
            : null,
        );
      }
    }
  };

  const handleMouseUp = (): void => {
    const act = interactionRef.current;
    interactionRef.current = null;
    if (tool === 'laser') {
      window.setTimeout(() => setLaserTrail([]), 450);
      return;
    }
    if (act?.mode === 'marquee') {
      if (marqueeRect && (Math.abs(marqueeRect.width) > 4 || Math.abs(marqueeRect.height) > 4)) {
        const matched = board.elements
          .filter((el) =>
            rectIntersectsElement(
              el,
              marqueeRect.x,
              marqueeRect.y,
              marqueeRect.width,
              marqueeRect.height,
            ),
          )
          .map((el) => el.id);
        setSelectedIds(new Set<string>(matched));
      }
      setMarqueeRect(null);
      return;
    }
    if (act?.mode === 'move' || act?.mode === 'resize') {
      markDirty();
      return;
    }
    if (act?.mode === 'draw' && draftElement) {
      const isTooSmall: boolean =
        draftElement.kind !== 'pen' &&
        draftElement.kind !== 'line' &&
        draftElement.kind !== 'arrow' &&
        draftElement.width < 4 &&
        draftElement.height < 4;

      if (!isTooSmall) {
        setBoard((prev: WhiteboardDocument) => ({
          ...prev,
          elements: [...prev.elements, draftElement],
        }));
        setSelectedIds(new Set<string>([draftElement.id]));
        markDirty();
      }
      setDraftElement(null);
    }
  };

  // Keep the latest gesture handlers available between animation frames.
  const handlers = useRef({ move: handleMouseMove, finish: handleMouseUp, tool, zoom, pan });
  React.useLayoutEffect((): void => {
    handlers.current = { move: handleMouseMove, finish: handleMouseUp, tool, zoom, pan };
  });

  useEffect((): (() => void) | undefined => {
    const canvas: HTMLCanvasElement | null = canvasRef.current;
    if (!workspaceActive || !canvas) return;
    let frame: number | null = null;
    let previous: number = 0;
    const finish = (): void => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      sample.current = null;
      pointer.current = null;
      if (interactionRef.current) handlers.current.finish();
    };
    finishGesture.current = finish;
    const reset = (): void => {
      spaceHeld.current = false;
      finish();
    };
    const release = (event: KeyboardEvent): void => {
      if (event.code === 'Space') spaceHeld.current = false;
    };
    const tick = (now: number): void => {
      frame = null;
      const event: BoardMove | null = sample.current;
      const active = interactionRef.current;
      const view = handlers.current;
      if (!event || !active || active.mode === 'pan' || view.tool === 'laser') return;
      const rect: DOMRect = canvas.getBoundingClientRect();
      const dx: number = edgeSpeed(event.clientX - rect.left, rect.width);
      const dy: number = edgeSpeed(event.clientY - rect.top, rect.height);
      if (!dx && !dy) return;
      const scale: number = Math.min(50, Math.max(0, now - previous)) / (1000 * view.zoom);
      previous = now;
      const next: WhiteboardPoint = { x: view.pan.x + dx * scale, y: view.pan.y + dy * scale };
      view.pan = next;
      setPan(next);
      view.move(event, next);
      frame = requestAnimationFrame(tick);
    };
    scheduleScroll.current = (): void => {
      if (frame === null) {
        previous = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (interactionRef.current) return;
      const view = handlers.current;
      const rect: DOMRect = canvas.getBoundingClientRect();
      const unit: number = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const dy: number = event.deltaY * unit;
      if (event.ctrlKey || event.metaKey) {
        const next: number = Math.max(0.25, Math.min(3, view.zoom * Math.exp(-dy * 0.002)));
        view.pan = {
          x: anchoredOffset(view.pan.x, event.clientX - rect.left, view.zoom, next),
          y: anchoredOffset(view.pan.y, event.clientY - rect.top, view.zoom, next),
        };
        view.zoom = next;
        setZoom(next);
      } else {
        const horizontal: boolean = event.shiftKey && !event.deltaX;
        view.pan = {
          x: view.pan.x - (horizontal ? dy : event.deltaX * unit) / view.zoom,
          y: view.pan.y - (horizontal ? 0 : dy) / view.zoom,
        };
      }
      setPan(view.pan);
    };
    canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keyup', release);
    window.addEventListener('blur', reset);
    return (): void => {
      reset();
      canvas.removeEventListener('wheel', wheel);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', reset);
    };
  }, [workspaceActive]);

  const endPointer = (event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (event.pointerId === pointer.current) finishGesture.current();
  };

  const handleCommitText = (fromBlur = false): void => {
    if (fromBlur && Date.now() - textOpenedAtRef.current < 350) {
      textInputRef.current?.focus();
      return;
    }
    const trimmed = textPromptValue.trim();
    const lines = trimmed.split('\n');
    const maxLineLen = Math.max(1, ...lines.map((l) => l.length));
    const estW = Math.max(80, Math.round(maxLineLen * fontSize * 0.65));
    const estH = Math.max(36, Math.round(lines.length * fontSize * 1.35));
    if (editingShapeId) {
      setBoard((prev: WhiteboardDocument) => ({
        ...prev,
        elements: prev.elements.map((el) =>
          el.id === editingShapeId
            ? {
                ...el,
                text: trimmed,
                ...(el.kind === 'text' ? { width: estW, height: estH } : {}),
              }
            : el,
        ),
      }));
      setEditingShapeId(null);
      setTextPromptPos(null);
      setTextPromptValue('');
      markDirty();
      return;
    }
    if (!textPromptPos || trimmed.length === 0) {
      setTextPromptPos(null);
      return;
    }
    const textEl: WhiteboardElement = {
      id: `wb-${Date.now()}`,
      kind: 'text',
      x: textPromptPos.x,
      y: textPromptPos.y,
      width: estW,
      height: estH,
      text: trimmed,
      strokeColor,
      fillColor: 'transparent',
      strokeWidth,
      roughness,
      opacity,
      fontSize,
      fontFamily,
    };
    setBoard((prev: WhiteboardDocument) => ({
      ...prev,
      elements: [...prev.elements, textEl],
    }));
    setTextPromptPos(null);
    setTextPromptValue('');
    setTool('select');
    markDirty();
  };

  const handleExport = async (format: 'svg' | 'png' | 'pdf'): Promise<void> => {
    const api = getFilemanApi();
    if (format === 'svg') {
      const svgBytes = new TextEncoder().encode(whiteboardToSvg(board));
      const saved = await api.saveExternalFileDialog(
        `${board.title || 'whiteboard'}.svg`,
        [{ name: 'SVG', extensions: ['svg'] }],
        svgBytes,
      );
      setNotice(saved.ok ? `Exported SVG to ${saved.value}` : saved.error.message);
      return;
    }

    if (!canvasRef.current) return;
    const blob: Blob | null = await new Promise<Blob | null>((resolve) =>
      canvasRef.current?.toBlob(resolve, 'image/png'),
    );
    if (!blob) return;
    const pngBytes = new Uint8Array(await blob.arrayBuffer());

    if (format === 'png') {
      const saved = await api.saveExternalFileDialog(
        `${board.title || 'whiteboard'}.png`,
        [{ name: 'PNG', extensions: ['png'] }],
        pngBytes,
      );
      setNotice(saved.ok ? `Exported PNG to ${saved.value}` : saved.error.message);
    } else {
      const pdfRes = await imagesToPdf([
        { name: 'whiteboard.png', mimeType: 'image/png', bytes: pngBytes },
      ]);
      if (!pdfRes.ok) {
        setNotice(pdfRes.error.message);
        return;
      }
      const saved = await api.saveExternalFileDialog(
        `${board.title || 'whiteboard'}.pdf`,
        [{ name: 'PDF', extensions: ['pdf'] }],
        pdfRes.value,
      );
      setNotice(saved.ok ? `Exported PDF to ${saved.value}` : saved.error.message);
    }
  };

  const selectedElement: WhiteboardElement | undefined = board.elements.find(
    (el) => el.id === selectedId,
  );

  const updateSelected = (updater: (el: WhiteboardElement) => WhiteboardElement): void => {
    if (selectedIds.size === 0) return;
    setBoard((prev: WhiteboardDocument) => ({
      ...prev,
      elements: prev.elements.map((el) => (selectedIds.has(el.id) ? updater(el) : el)),
    }));
    markDirty();
  };

  const handleAlignSelected = (mode: 'left' | 'center' | 'right'): void => {
    const selectedEls = board.elements.filter((el) => selectedIds.has(el.id));
    if (selectedEls.length < 2) return;
    const boundsList = selectedEls.map((el) => ({ el, b: getElementBounds(el) }));
    const minX: number = Math.min(...boundsList.map((item) => item.b.x));
    const maxX: number = Math.max(...boundsList.map((item) => item.b.x + item.b.width));
    const midX: number = (minX + maxX) / 2;
    setBoard((prev: WhiteboardDocument) => ({
      ...prev,
      elements: prev.elements.map((el): WhiteboardElement => {
        if (!selectedIds.has(el.id)) return el;
        const b = getElementBounds(el);
        let nextX: number = el.x;
        if (mode === 'left') nextX = minX;
        else if (mode === 'center') nextX = midX - b.width / 2;
        else nextX = maxX - b.width;
        const dx: number = nextX - el.x;
        return {
          ...el,
          x: nextX,
          ...(el.endX !== undefined ? { endX: el.endX + dx } : {}),
        };
      }),
    }));
    markDirty();
  };

  const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file: File | undefined = e.target.files?.[0];
    if (!file) return;
    const reader: FileReader = new FileReader();
    reader.onload = (): void => {
      if (typeof reader.result !== 'string') return;
      const imgEl: WhiteboardElement = {
        id: `wb-img-${Date.now()}`,
        kind: 'image',
        x: 160 - pan.x,
        y: 120 - pan.y,
        width: 260,
        height: 180,
        imageDataUrl: reader.result,
        strokeColor: '#1E293B',
        fillColor: 'transparent',
        strokeWidth: 1,
        roughness: 0,
        opacity: 1,
        fontSize: 16,
      };
      setBoard((prev: WhiteboardDocument) => ({
        ...prev,
        elements: [...prev.elements, imgEl],
      }));
      setSelectedIds(new Set<string>([imgEl.id]));
      markDirty();
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const tools: ReadonlyArray<{
    readonly id: WhiteboardTool;
    readonly label: string;
    readonly icon: React.ReactNode;
  }> = [
    { id: 'select', label: 'Select (V)', icon: <MousePointer className="h-4 w-4" /> },
    { id: 'pan', label: 'Hand / Pan (H)', icon: <Hand className="h-4 w-4" /> },
    { id: 'rectangle', label: 'Rectangle (R)', icon: <Square className="h-4 w-4" /> },
    { id: 'diamond', label: 'Diamond (D)', icon: <Diamond className="h-4 w-4" /> },
    { id: 'ellipse', label: 'Ellipse (O)', icon: <Circle className="h-4 w-4" /> },
    { id: 'arrow', label: 'Arrow (A)', icon: <ArrowUpRight className="h-4 w-4" /> },
    { id: 'line', label: 'Line (L)', icon: <Minus className="h-4 w-4" /> },
    { id: 'pen', label: 'Pen (P)', icon: <Pen className="h-4 w-4" /> },
    { id: 'text', label: 'Text (T)', icon: <Type className="h-4 w-4" /> },
    { id: 'frame', label: 'Frame (F)', icon: <Frame className="h-4 w-4" /> },
    { id: 'laser', label: 'Laser Pointer (K)', icon: <Sparkles className="h-4 w-4" /> },
    { id: 'eraser', label: 'Eraser (E)', icon: <Eraser className="h-4 w-4" /> },
  ];

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Toggle whiteboard sidebar"
            aria-expanded={showLeftPanel}
            onClick={() => setShowLeftPanel((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <PanelLeft className="h-4 w-4" />
            <span>Tools</span>
          </button>
          <input
            type="text"
            aria-label="Whiteboard Title"
            value={board.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setBoard((prev) => ({ ...prev, title: e.target.value }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label="Undo whiteboard"
            disabled={!canUndo}
            onClick={() => {
              undo();
              markDirty();
            }}
            className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40 dark:border-slate-700"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Redo whiteboard"
            disabled={!canRedo}
            onClick={() => {
              redo();
              markDirty();
            }}
            className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40 dark:border-slate-700"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setBoard((prev) => ({ ...prev, gridEnabled: !prev.gridEnabled }))
            }
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
              board.gridEnabled
                ? 'border-blue-400 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <Grid className="h-3.5 w-3.5" />
            Grid
          </button>
          <button
            type="button"
            onClick={() => setSnapToGrid((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
              snapToGrid
                ? 'border-blue-400 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            Snap {snapToGrid ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            onClick={() => {
              const note: WhiteboardElement = {
                id: `wb-note-${Date.now()}`,
                kind: 'rectangle',
                x: 200 - pan.x,
                y: 180 - pan.y,
                width: 180,
                height: 150,
                text: '',
                strokeColor: '#92400E',
                fillColor: '#FEF3C7',
                strokeWidth: 2,
                roughness: 1,
                opacity: 1,
                fontSize: 18,
              };
              setBoard((prev) => ({ ...prev, elements: [...prev.elements, note] }));
              setSelectedIds(new Set<string>([note.id]));
              setEditingShapeId(note.id);
              setTextPromptValue('');
              setTextPromptPos({ x: note.x + 12, y: note.y + 12 });
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
          >
            <StickyNote className="h-3.5 w-3.5" />
            Sticky Note
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={handleInsertImageFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Image
          </button>
          <select
            aria-label="Insert stencil"
            value=""
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
              const kind = e.target.value;
              if (!kind) return;
              const now: number = Date.now();
              const stencilMap: Record<string, WhiteboardElement> = {
                database: {
                  id: `wb-${now}`,
                  kind: 'ellipse',
                  x: 220 - pan.x,
                  y: 160 - pan.y,
                  width: 140,
                  height: 90,
                  text: 'Database',
                  strokeColor: '#1D4ED8',
                  fillColor: '#DBEAFE',
                  strokeWidth: 2,
                  roughness: 0,
                  opacity: 1,
                  fontSize: 16,
                },
                server: {
                  id: `wb-${now}`,
                  kind: 'rectangle',
                  rounded: true,
                  x: 220 - pan.x,
                  y: 160 - pan.y,
                  width: 160,
                  height: 90,
                  text: 'API Server',
                  strokeColor: '#047857',
                  fillColor: '#D1FAE5',
                  strokeWidth: 2,
                  roughness: 0,
                  opacity: 1,
                  fontSize: 16,
                },
                decision: {
                  id: `wb-${now}`,
                  kind: 'diamond',
                  x: 220 - pan.x,
                  y: 160 - pan.y,
                  width: 150,
                  height: 110,
                  text: 'Decision?',
                  strokeColor: '#B45309',
                  fillColor: '#FEF3C7',
                  strokeWidth: 2,
                  roughness: 0,
                  opacity: 1,
                  fontSize: 16,
                },
                user: {
                  id: `wb-${now}`,
                  kind: 'ellipse',
                  x: 220 - pan.x,
                  y: 160 - pan.y,
                  width: 100,
                  height: 100,
                  text: 'User',
                  strokeColor: '#6D28D9',
                  fillColor: '#EDE9FE',
                  strokeWidth: 2,
                  roughness: 0,
                  opacity: 1,
                  fontSize: 16,
                },
              };
              const created: WhiteboardElement | undefined = stencilMap[kind];
              if (created) {
                setBoard((prev) => ({ ...prev, elements: [...prev.elements, created] }));
                setSelectedIds(new Set<string>([created.id]));
                markDirty();
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">+ Stencil</option>
            <option value="database">Database</option>
            <option value="server">API Server</option>
            <option value="decision">Decision</option>
            <option value="user">User Actor</option>
          </select>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              const excalidrawJson = JSON.stringify(
                {
                  type: 'excalidraw',
                  version: 2,
                  source: 'filemanDAL',
                  elements: board.elements,
                  appState: { viewBackgroundColor: board.backgroundColor },
                },
                null,
                2,
              );
              const bytes = new TextEncoder().encode(excalidrawJson);
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${board.title || 'whiteboard'}.excalidraw`,
                [{ name: 'Excalidraw', extensions: ['excalidraw', 'json'] }],
                bytes,
              );
              setNotice(saved.ok ? `Exported .excalidraw to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
          >
            .excalidraw
          </button>
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 px-1.5 py-1 dark:border-slate-700">
            {(['#FFFFFF', '#FFFBEB', '#F8FAFC', '#0F172A'] as const).map((bg) => (
              <button
                key={bg}
                type="button"
                title={`Background ${bg}`}
                onClick={() => {
                  setBoard((prev) => ({ ...prev, backgroundColor: bg }));
                  markDirty();
                }}
                style={{ backgroundColor: bg }}
                className={`h-4 w-4 rounded-full border ${
                  board.backgroundColor === bg ? 'ring-2 ring-blue-500' : 'border-slate-300'
                }`}
              />
            ))}
          </div>
          <button
            type="button"
            title="Zoom to fit content"
            onClick={() => {
              const bounds = getContentBounds(board.elements);
              if (!bounds) {
                setPan({ x: 0, y: 0 });
                setZoom(1);
                return;
              }
              if (!containerRef.current) return;
              const cw: number = containerRef.current.clientWidth;
              const ch: number = containerRef.current.clientHeight;
              const nextZoom: number = Math.max(
                0.25,
                Math.min(2, Math.min((cw - 80) / bounds.width, (ch - 80) / bounds.height)),
              );
              setZoom(Number(nextZoom.toFixed(2)));
              setPan({
                x: Math.round(cw / (2 * nextZoom) - (bounds.x + bounds.width / 2)),
                y: Math.round(ch / (2 * nextZoom) - (bounds.y + bounds.height / 2)),
              });
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit
          </button>
          <button
            type="button"
            onClick={() => setZoom((z: number) => Math.max(0.25, Number((z - 0.15).toFixed(2))))}
            className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="text-xs font-medium">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z: number) => Math.min(3, Number((z + 0.15).toFixed(2))))}
            className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleExport('svg')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            SVG
          </button>
          <button
            type="button"
            onClick={() => void handleExport('png')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            PNG
          </button>
          <button
            type="button"
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            PDF
          </button>
        </div>
      </header>

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {showLeftPanel && (
        <aside className="absolute inset-y-0 left-0 z-30 md:static w-56 shrink-0 space-y-4 overflow-y-auto border-r border-slate-200 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="whiteboard sidebar" onClose={(): void => setShowLeftPanel(false)} />
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-500 uppercase">Stroke</div>
            <div className="flex flex-wrap gap-1.5">
              {STROKE_PRESETS.map((c: string) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setStrokeColor(c);
                    updateSelected((el) => ({ ...el, strokeColor: c }));
                  }}
                  style={{ backgroundColor: c }}
                  className={`h-5 w-5 rounded-md border ${
                    (selectedElement?.strokeColor ?? strokeColor) === c
                      ? 'ring-2 ring-blue-500 ring-offset-1'
                      : 'border-slate-300'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-500 uppercase">Background Fill</div>
            <div className="flex flex-wrap gap-1.5">
              {FILL_PRESETS.map((c: string) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setFillColor(c);
                    updateSelected((el) => ({ ...el, fillColor: c }));
                  }}
                  style={{
                    backgroundColor: c === 'transparent' ? '#ffffff' : c,
                  }}
                  className={`h-5 w-5 rounded-md border ${
                    (selectedElement?.fillColor ?? fillColor) === c
                      ? 'ring-2 ring-blue-500 ring-offset-1'
                      : 'border-slate-300'
                  }`}
                >
                  {c === 'transparent' && <span className="text-[9px] text-slate-400">∅</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-500 uppercase">Stroke Width</div>
            <div className="grid grid-cols-3 gap-1">
              {[2, 4, 6].map((w: number) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setStrokeWidth(w);
                    updateSelected((el) => ({ ...el, strokeWidth: w }));
                  }}
                  className={`rounded border py-1 font-medium ${
                    (selectedElement?.strokeWidth ?? strokeWidth) === w
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {w}px
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-500 uppercase">Stroke Style</div>
            <div className="grid grid-cols-3 gap-1">
              {(['solid', 'dashed', 'dotted'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStrokeStyle(st);
                    updateSelected((el) => ({ ...el, strokeStyle: st }));
                  }}
                  className={`rounded border py-1 capitalize font-medium ${
                    (selectedElement?.strokeStyle ?? strokeStyle) === st
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-500 uppercase">Sloppiness</div>
            <div className="grid grid-cols-2 gap-1">
              {([
                [1, 'Sketchy'],
                [0, 'Clean'],
              ] as const).map(([val, label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setRoughness(val);
                    updateSelected((el) => ({ ...el, roughness: val }));
                  }}
                  className={`rounded border py-1 font-medium ${
                    (selectedElement?.roughness ?? roughness) === val
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="font-semibold text-slate-500 uppercase">Typography</div>
            <select
              aria-label="Whiteboard text style"
              defaultValue=""
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                const preset = TEXT_STYLE_PRESETS.find((p) => p.id === e.target.value);
                if (!preset) return;
                setFontSize(preset.fontSize);
                updateSelected((el) => ({ ...el, fontSize: preset.fontSize, bold: preset.bold }));
              }}
              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">Text Style…</option>
              {TEXT_STYLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} ({p.fontSize}px)
                </option>
              ))}
            </select>
            <FontPicker
              compact
              value={selectedElement?.fontFamily ?? fontFamily}
              onChange={(nextFam: string) => {
                setFontFamily(nextFam);
                updateSelected((el) => ({ ...el, fontFamily: nextFam }));
              }}
            />
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Size</span>
              <div className="flex items-center rounded border border-slate-200 bg-white px-1 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  aria-label="Decrease whiteboard font size"
                  onClick={() => {
                    const nextSz: number = Math.max(10, (selectedElement?.fontSize ?? fontSize) - 2);
                    setFontSize(nextSz);
                    updateSelected((el) => ({ ...el, fontSize: nextSz }));
                  }}
                  className="px-1.5 py-0.5 font-bold"
                >
                  −
                </button>
                <span className="px-1.5 text-[11px]">{selectedElement?.fontSize ?? fontSize}px</span>
                <button
                  type="button"
                  aria-label="Increase whiteboard font size"
                  onClick={() => {
                    const nextSz: number = Math.min(72, (selectedElement?.fontSize ?? fontSize) + 2);
                    setFontSize(nextSz);
                    updateSelected((el) => ({ ...el, fontSize: nextSz }));
                  }}
                  className="px-1.5 py-0.5 font-bold"
                >
                  +
                </button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                aria-label="Bold whiteboard text"
                onClick={() =>
                  updateSelected((el) => ({ ...el, bold: !(el.bold ?? true) }))
                }
                className={`flex items-center justify-center rounded border py-1 ${
                  selectedElement?.bold
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Italic whiteboard text"
                onClick={() =>
                  updateSelected((el) => ({ ...el, italic: !(el.italic ?? false) }))
                }
                className={`flex items-center justify-center rounded border py-1 ${
                  selectedElement?.italic
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Underline whiteboard text"
                onClick={() =>
                  updateSelected((el) => ({ ...el, underline: !(el.underline ?? false) }))
                }
                className={`flex items-center justify-center rounded border py-1 ${
                  selectedElement?.underline
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Strikethrough whiteboard text"
                onClick={() =>
                  updateSelected((el) => ({ ...el, strikethrough: !(el.strikethrough ?? false) }))
                }
                className={`flex items-center justify-center rounded border py-1 ${
                  selectedElement?.strikethrough
                    ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(['left', 'center', 'right'] as const).map((al) => (
                <button
                  key={al}
                  type="button"
                  onClick={() => updateSelected((el) => ({ ...el, textAlign: al }))}
                  className={`rounded border py-1 text-[11px] font-medium capitalize ${
                    selectedElement?.textAlign === al
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {al}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-slate-500 uppercase">
              Opacity ({Math.round((selectedElement?.opacity ?? opacity) * 100)}%)
            </span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.1}
              value={selectedElement?.opacity ?? opacity}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const nextOp: number = Number(e.target.value);
                setOpacity(nextOp);
                updateSelected((el) => ({ ...el, opacity: nextOp }));
              }}
              className="w-full"
            />
          </label>

          {selectedIds.size > 0 && (
            <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() =>
                    updateSelected((el) => ({ ...el, rounded: !(el.rounded ?? false) }))
                  }
                  className={`flex-1 rounded border py-1 text-[11px] font-medium ${
                    selectedElement?.rounded
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Rounded
                </button>
                <button
                  type="button"
                  title="Flip Horizontal"
                  onClick={() =>
                    updateSelected((el) => ({ ...el, flippedH: !(el.flippedH ?? false) }))
                  }
                  className={`inline-flex flex-1 items-center justify-center gap-1 rounded border py-1 text-[11px] font-medium ${
                    selectedElement?.flippedH
                      ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <FlipHorizontal className="h-3 w-3" />
                  Flip
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateSelected((el) => ({
                      ...el,
                      rotation: ((el.rotation ?? 0) + Math.PI / 12) % (Math.PI * 2),
                    }))
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                >
                  <RotateCw className="h-3 w-3" />
                  Rotate 15°
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateSelected((el) => ({ ...el, locked: !(el.locked ?? false) }))
                  }
                  className={`flex-1 rounded border py-1 text-[11px] font-medium ${
                    selectedElement?.locked
                      ? 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/50'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {selectedElement?.locked ? 'Locked' : 'Lock'}
                </button>
              </div>
              {selectedIds.size >= 2 && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      title="Align Left"
                      onClick={() => handleAlignSelected('left')}
                      className="flex items-center justify-center rounded border border-slate-200 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                    >
                      <AlignLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Align Center"
                      onClick={() => handleAlignSelected('center')}
                      className="flex items-center justify-center rounded border border-slate-200 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                    >
                      <AlignCenterHorizontal className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Align Right"
                      onClick={() => handleAlignSelected('right')}
                      className="flex items-center justify-center rounded border border-slate-200 py-1 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                    >
                      <AlignRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={handleGroupSelected}
                      className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                    >
                      <Group className="h-3 w-3" />
                      Group
                    </button>
                    <button
                      type="button"
                      onClick={handleUngroupSelected}
                      className="inline-flex items-center justify-center gap-1 rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                    >
                      <Ungroup className="h-3 w-3" />
                      Ungroup
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {selectedElement && (
            <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setBoard((prev) => ({
                      ...prev,
                      elements: [
                        ...prev.elements.filter((el) => el.id !== selectedElement.id),
                        selectedElement,
                      ],
                    }));
                    markDirty();
                  }}
                  className="rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                >
                  To Front
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBoard((prev) => ({
                      ...prev,
                      elements: [
                        selectedElement,
                        ...prev.elements.filter((el) => el.id !== selectedElement.id),
                      ],
                    }));
                    markDirty();
                  }}
                  className="rounded border border-slate-200 py-1 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
                >
                  To Back
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  const dup: WhiteboardElement = {
                    ...selectedElement,
                    id: `wb-${Date.now()}`,
                    x: selectedElement.x + 24,
                    y: selectedElement.y + 24,
                  };
                  setBoard((prev) => ({ ...prev, elements: [...prev.elements, dup] }));
                  setSelectedIds(new Set<string>([dup.id]));
                  markDirty();
                }}
                className="flex w-full items-center justify-center gap-1 rounded border border-slate-200 py-1.5 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
              >
                <Copy className="h-3.5 w-3.5" />
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => {
                  setBoard((prev) => ({
                    ...prev,
                    elements: prev.elements.filter((el) => el.id !== selectedElement.id),
                  }));
                  setSelectedIds(new Set<string>());
                  markDirty();
                }}
                className="flex w-full items-center justify-center gap-1 rounded bg-rose-50 py-1.5 font-medium text-rose-600 hover:bg-rose-100 dark:bg-rose-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </div>
          )}
        </aside>
        )}

        <div ref={containerRef} className="relative flex-1 overflow-hidden">
          <div className="absolute left-1/2 top-4 z-10 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-slate-200 bg-white/95 p-1.5 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
            {tools.map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.label}
                aria-label={t.label}
                onClick={() => setTool(t.id)}
                className={`rounded-lg p-2 transition ${
                  tool === t.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {t.icon}
              </button>
            ))}
          </div>

          {textPromptPos && (
            <textarea
              ref={textInputRef}
              autoFocus
              rows={2}
              placeholder="Type text… (Enter to save, Shift+Enter newline)"
              value={textPromptValue}
              style={{
                left: Math.max(12, (textPromptPos.x + pan.x) * zoom),
                top: Math.max(12, (textPromptPos.y + pan.y) * zoom),
                fontSize: `${Math.max(14, fontSize * zoom)}px`,
                fontFamily,
              }}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setTextPromptValue(e.target.value)}
              onBlur={() => handleCommitText(true)}
              onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleCommitText(false);
                } else if (e.key === 'Escape') {
                  setEditingShapeId(null);
                  setTextPromptPos(null);
                }
              }}
              className="absolute z-20 min-w-[180px] resize rounded border border-dashed border-blue-500 bg-white/95 px-2 py-1 font-medium text-slate-900 shadow-md focus:outline-none dark:bg-slate-900/95 dark:text-white"
            />
          )}

          <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg border border-slate-200/80 bg-white/85 px-3 py-1 text-[11px] text-slate-500 shadow-xs backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/85 dark:text-slate-400">
            Drag to draw · Press <kbd className="font-semibold">T</kbd> or double-click to type · Scroll or Space+drag to pan · <kbd className="font-semibold">⌘Z</kbd> Undo
          </div>
          <canvas
            ref={canvasRef}
            aria-label="Whiteboard canvas"
            data-pan-x={pan.x}
            data-pan-y={pan.y}
            onPointerDown={(e: React.PointerEvent<HTMLCanvasElement>): void => {
              if (pointer.current !== null || e.button > 1) return;
              if (e.button === 1) e.preventDefault();
              handleMouseDown(e);
              if (!interactionRef.current) return;
              pointer.current = e.pointerId;
              if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e: React.PointerEvent<HTMLCanvasElement>): void => {
              if (pointer.current !== e.pointerId) return;
              const { clientX, clientY, currentTarget, shiftKey } = e;
              sample.current = { clientX, clientY, currentTarget, shiftKey };
              handleMouseMove(e);
              scheduleScroll.current();
            }}
            onPointerUp={endPointer}
            onPointerCancel={endPointer}
            onLostPointerCapture={endPointer}
            onDoubleClick={(e: React.MouseEvent<HTMLCanvasElement>) => {
              const world = toWorldPoint(e);
              const hit = [...board.elements].reverse().find((el) => hitTestElement(el, world.x, world.y));
              if (hit) {
                setEditingShapeId(hit.id);
                setTextPromptValue(hit.text ?? '');
                setTextPromptPos({ x: hit.x, y: hit.y });
              } else {
                setEditingShapeId(null);
                setTextPromptValue('');
                setTextPromptPos(world);
              }
            }}
            className={`h-full w-full touch-none ${
              tool === 'pan' ? 'cursor-grab' : tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
            }`}
          />
        </div>
      </div>
    </div>
  );
};
