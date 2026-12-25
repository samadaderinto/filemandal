import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { useWorkspaceActivity } from '../../components/WorkspaceActivity';
import { decodeSheetClipboard, encodeSheetClipboard, readRichClipboardHtml, SHEET_CLIPBOARD_TYPE, type ClipboardCells } from '../../engines/sheetClipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowUpZA,
  BarChart2,
  Bold,
  Check,
  Eraser,
  ExternalLink,
  FileCode2,
  FileDown,
  FilePlus,
  FileUp,
  History,
  Italic,
  LayoutTemplate,
  Link2,
  Lock,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plus,
  Printer,
  Redo2,
  Search,
  Sparkles,
  Star,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react';
import { FontPicker, TEXT_STYLE_PRESETS } from '../../components/FontPicker';
import { SaveIndicator } from '../../components/SaveIndicator';
import {
  cellKey,
  colIndexToLabel,
  computeAutoFitColWidth,
  computeRangeStats,
  csvToSheet,
  deleteColAt,
  deleteRowAt,
  evaluateCellDisplay,
  expandRange,
  extractHyperlink,
  formatCellValue,
  insertColAt,
  insertRowAt,
  parseCellRef,
  removeDuplicateSheetRows,
  SHEET_TEMPLATES,
  type SheetTemplate,
  sheetToCsv,
  sheetToHtmlTable,
  sheetToPdf,
  sheetToXlsxBytes,
  sheetsToMarkdownTable,
  shiftFormulaReferences,
  sortSheetRowsByColumn,
} from '../../engines/sheetsEngine';
import { buildXlsxFromSheets, parseXlsxToSheets } from '../../engines/xlsxEngine';
import {
  buildPivotTable,
  extractSheetTable,
  type PivotAggregation,
} from '../../engines/pivotEngine';
import { legacyXlsToSheetCells } from '../../engines/legacyOfficeEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { usePinchZoom } from '../../hooks/usePinchZoom';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { getFilemanApi } from '../../services/ipcClient';
import {
  type DocComment,
  type SheetCell,
  type SheetDocument,
  type SheetNumberFormat,
  type SheetSnapshot,
  type SheetTab,
} from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';

export interface SheetsWorkspaceProps {
  readonly initialFilePath?: string | null;
  readonly initialExternalFile?: import('../../shared/ipc').OpenFilePayload | null;
}

const SHEET_FUNCTIONS: ReadonlyArray<{ readonly name: string; readonly hint: string }> = [
  { name: 'SUM', hint: 'SUM(A1:A10)' },
  { name: 'SUMIF', hint: 'SUMIF(A1:A10, ">5", B1:B10)' },
  { name: 'AVERAGE', hint: 'AVERAGE(A1:A10)' },
  { name: 'MEDIAN', hint: 'MEDIAN(A1:A10)' },
  { name: 'COUNT', hint: 'COUNT(A1:A10)' },
  { name: 'COUNTIF', hint: 'COUNTIF(A1:A10, "Yes")' },
  { name: 'VLOOKUP', hint: 'VLOOKUP("Key", A1:C10, 2)' },
  { name: 'IF', hint: 'IF(A1>10, "High", "Low")' },
  { name: 'CONCAT', hint: 'CONCAT(A1, " ", B1)' },
  { name: 'ROUND', hint: 'ROUND(A1, 2)' },
  { name: 'HYPERLINK', hint: 'HYPERLINK("https://...", "Label")' },
];

function computeGridBounds(cells: Readonly<Record<string, { readonly raw: string }>>): {
  readonly rowCount: number;
  readonly colCount: number;
} {
  let maxRow = 40;
  let maxCol = 26;
  for (const ref of Object.keys(cells)) {
    const parsed = parseCellRef(ref);
    if (parsed) {
      if (parsed.row + 5 > maxRow) maxRow = parsed.row + 5;
      if (parsed.col + 3 > maxCol) maxCol = parsed.col + 3;
    }
  }
  return { rowCount: maxRow, colCount: maxCol };
}

function createInitialTab(): SheetTab {
  return {
    id: 'tab-1',
    name: 'Sheet 1',
    rowCount: 40,
    colCount: 26,
    freezeHeader: false,
    colWidths: {},
    rowHeights: {},
    cells: {},
  };
}

function createInitialSheet(): SheetDocument {
  const firstTab: SheetTab = createInitialTab();
  return {
    id: `sheet-${crypto.randomUUID()}`,
    title: 'Untitled Workbook',
    rowCount: firstTab.rowCount,
    colCount: firstTab.colCount,
    cells: firstTab.cells,
    tabs: [firstTab],
    activeTabId: firstTab.id,
    starred: false,
    comments: [],
    snapshots: [],
    updatedAt: Date.now(),
  };
}

function toSheetFileName(doc: SheetDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmsheet.json`;
}

function getTabs(doc: SheetDocument): ReadonlyArray<SheetTab> {
  if (doc.tabs && doc.tabs.length > 0) return doc.tabs;
  return [
    {
      id: 'tab-1',
      name: 'Sheet 1',
      rowCount: doc.rowCount,
      colCount: doc.colCount,
      freezeHeader: false,
      colWidths: {},
      rowHeights: {},
      cells: doc.cells,
    },
  ];
}

export function reorderSheetTabs(
  tabs: ReadonlyArray<SheetTab>,
  fromId: string,
  toId: string,
): ReadonlyArray<SheetTab> {
  if (fromId === toId) return tabs;
  const fromIdx: number = tabs.findIndex((t: SheetTab) => t.id === fromId);
  const toIdx: number = tabs.findIndex((t: SheetTab) => t.id === toId);
  if (fromIdx === -1 || toIdx === -1) return tabs;
  const next: SheetTab[] = [...tabs];
  const [moved] = next.splice(fromIdx, 1);
  if (!moved) return tabs;
  next.splice(toIdx, 0, moved);
  return next;
}

export const SheetsWorkspace: React.FC<SheetsWorkspaceProps> = ({
  initialFilePath = null,
  initialExternalFile = null,
}) => {
  const workspaceActive: boolean = useWorkspaceActivity();
  const history: UseUndoRedoResult<SheetDocument> = useUndoRedo<SheetDocument>(createInitialSheet());
  const {
    value: sheet,
    canUndo,
    canRedo,
    undo: undoSheet,
    redo: redoSheet,
    set: setSheet,
    reset: resetSheet,
  } = history;

  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toSheetFileName(sheet),
  );
  const [selectedCell, setSelectedCell] = useState<string>('A1');
  const [rangeEndCell, setRangeEndCell] = useState<string>('A1');
  const [showLinkModal, setShowLinkModal] = useState<boolean>(false);
  const [showChartPanel, setShowChartPanel] = useState<boolean>(false);
  const [showPivotPanel, setShowPivotPanel] = useState<boolean>(false);
  const [pivotRowField, setPivotRowField] = useState<string>('');
  const [pivotColField, setPivotColField] = useState<string>('');
  const [pivotValueField, setPivotValueField] = useState<string>('');
  const [pivotAgg, setPivotAgg] = useState<PivotAggregation>('SUM');
  const [showTemplates, setShowTemplates] = useState<boolean>(false);
  const [showFindBar, setShowFindBar] = useState<boolean>(false);
  const [showComments, setShowComments] = useState<boolean>(false);
  const [showSnapshots, setShowSnapshots] = useState<boolean>(false);
  const [conditionalFormat, setConditionalFormat] = useState<boolean>(false);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameTabDraft, setRenameTabDraft] = useState<string>('');
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [openTabMenu, setOpenTabMenu] = useState<{
    readonly tabId: string;
    readonly left: number;
    readonly bottom: number;
  } | null>(null);
  const sheetsScrollRef = useRef<HTMLDivElement | null>(null);
  usePinchZoom({
    containerRef: sheetsScrollRef,
    enabled: true,
    currentZoom: zoomPct / 100,
    minZoom: 0.5,
    maxZoom: 2.0,
    onZoom: (nextZoom: number): void => {
      setZoomPct(Math.round(nextZoom * 100));
    },
  });
  const [findText, setFindText] = useState<string>('');
  const [replaceText, setReplaceText] = useState<string>('');
  const [rowFilterText, setRowFilterText] = useState<string>('');
  const [commentInput, setCommentInput] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<{
    readonly x: number;
    readonly y: number;
    readonly row: number;
    readonly col: number;
    readonly key: string;
  } | null>(null);
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const [formulaFocused, setFormulaFocused] = useState<boolean>(false);
  const [linkUrlInput, setLinkUrlInput] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);

  const isDragSelectingRef = useRef<boolean>(false);
  const isFillDraggingRef = useRef<boolean>(false);
  const colResizeRef = useRef<{
    readonly col: number;
    readonly startX: number;
    readonly origW: number;
  } | null>(null);
  const rowResizeRef = useRef<{
    readonly row: number;
    readonly startY: number;
    readonly origH: number;
  } | null>(null);

  const tabs: ReadonlyArray<SheetTab> = useMemo(() => getTabs(sheet), [sheet]);
  const activeTab: SheetTab = useMemo(
    () => tabs.find((t: SheetTab) => t.id === sheet.activeTabId) ?? tabs[0]!,
    [tabs, sheet.activeTabId],
  );

  const handleSave = useCallback(
    async (value: SheetDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toSheetFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty, flushNow } = useAutoSave<SheetDocument>({
    data: sheet,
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
          if (typeof parsed === 'object' && parsed !== null && 'cells' in parsed) {
            resetSheet(parsed as SheetDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse saved spreadsheet file.');
        }
      }
    })();
  }, [initialFilePath, resetSheet]);

  useEffect(() => {
    if (!initialExternalFile) return;
    void (async (): Promise<void> => {
      if (initialExternalFile.name.toLowerCase().endsWith('.xls')) {
        const xlsCells = legacyXlsToSheetCells(initialExternalFile.bytes);
        const bounds = computeGridBounds(xlsCells);
        const imported: SheetDocument = {
          ...createInitialSheet(),
          title: initialExternalFile.name.replace(/\.xls$/i, ''),
          rowCount: bounds.rowCount,
          colCount: bounds.colCount,
          cells: xlsCells,
          tabs: [{ ...createInitialTab(), rowCount: bounds.rowCount, colCount: bounds.colCount, cells: xlsCells }],
          updatedAt: Date.now(),
        };
        resetSheet(imported);
        setFilePath(toSheetFileName(imported));
        markDirty();
        setNotice(`Opened legacy "${initialExternalFile.name}" in Sheets.`);
      } else if (initialExternalFile.name.toLowerCase().endsWith('.xlsx')) {
        const parsed = await parseXlsxToSheets(initialExternalFile.bytes);
        if (!parsed.ok) {
          setNotice(parsed.error.message);
          return;
        }
        const loadedTabs: SheetTab[] = parsed.value.map((s, idx) => {
          const bounds = computeGridBounds(s.cells);
          return {
            id: `tab-${Date.now()}-${idx}`,
            name: s.name,
            rowCount: bounds.rowCount,
            colCount: bounds.colCount,
            cells: s.cells,
            freezeHeader: false,
            colWidths: {},
            rowHeights: {},
          };
        });
        const firstTab = loadedTabs[0]!;
        const imported: SheetDocument = {
          ...createInitialSheet(),
          title: initialExternalFile.name.replace(/\.xlsx$/i, ''),
          rowCount: firstTab.rowCount,
          colCount: firstTab.colCount,
          cells: firstTab.cells,
          tabs: loadedTabs,
          activeTabId: firstTab.id,
          updatedAt: Date.now(),
        };
        resetSheet(imported);
        setFilePath(toSheetFileName(imported));
        markDirty();
        setNotice(`Opened "${initialExternalFile.name}" (${loadedTabs.length} sheets).`);
      } else {
        const text: string = new TextDecoder().decode(initialExternalFile.bytes);
        const imported: SheetDocument = csvToSheet(initialExternalFile.name.replace(/\.csv$/i, ''), text);
        resetSheet(imported);
        setFilePath(toSheetFileName(imported));
        markDirty();
        setNotice(`Opened "${initialExternalFile.name}".`);
      }
    })();
  }, [initialExternalFile, resetSheet]);

  useEffect(() => {
    if (!workspaceActive) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [workspaceActive]);

  const updateActiveTab = (updater: (tab: SheetTab) => SheetTab): void => {
    setSheet((prev: SheetDocument) => {
      const currentTabs: ReadonlyArray<SheetTab> = getTabs(prev);
      const targetId: string = prev.activeTabId ?? currentTabs[0]?.id ?? 'tab-1';
      const nextTabs: ReadonlyArray<SheetTab> = currentTabs.map((t: SheetTab) =>
        t.id === targetId ? updater(t) : t,
      );
      const updatedActive: SheetTab = nextTabs.find((t: SheetTab) => t.id === targetId) ?? nextTabs[0]!;
      return {
        ...prev,
        rowCount: updatedActive.rowCount,
        colCount: updatedActive.colCount,
        cells: updatedActive.cells,
        tabs: nextTabs,
        activeTabId: targetId,
        updatedAt: Date.now(),
      };
    });
    markDirty();
  };

  const selectedRangeKeys: ReadonlyArray<string> = useMemo(() => {
    const expanded = expandRange(selectedCell, rangeEndCell);
    return expanded.length > 0 ? expanded : [selectedCell];
  }, [selectedCell, rangeEndCell]);

  const selectedRangeSet: Set<string> = useMemo(
    () => new Set<string>(selectedRangeKeys),
    [selectedRangeKeys],
  );

  const clearSelectedRange = (): void => {
    updateActiveTab((tab: SheetTab): SheetTab => {
      const nextCells: Record<string, SheetCell> = { ...tab.cells };
      for (const k of selectedRangeKeys) {
        const existing = nextCells[k];
        if (existing) {
          nextCells[k] = { ...existing, raw: '' };
        }
      }
      return { ...tab, cells: nextCells };
    });
  };

  const copyCells = (event: React.ClipboardEvent<HTMLInputElement>, cut: boolean): void => {
    const input: HTMLInputElement = event.currentTarget;
    const partial: boolean = selectedRangeKeys.length <= 1 && input.selectionStart !== input.selectionEnd;
    if (partial && cut) return;
    const start: ReturnType<typeof parseCellRef> = parseCellRef(selectedCell);
    const end: ReturnType<typeof parseCellRef> = selectedRangeKeys.length > 1 ? parseCellRef(rangeEndCell) : start;
    if (!start || !end) return;
    const cells: SheetCell[][] = [];
    for (let row: number = Math.min(start.row, end.row); row <= Math.max(start.row, end.row); row += 1) {
      const items: SheetCell[] = [];
      for (let col: number = Math.min(start.col, end.col); col <= Math.max(start.col, end.col); col += 1) {
        items.push(activeTab.cells[cellKey(row, col)] ?? { raw: '' });
      }
      cells.push(items);
    }
    const clipboard: ReturnType<typeof encodeSheetClipboard> = encodeSheetClipboard(partial
      ? [[{ ...cells[0]?.[0], raw: input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0) }]]
      : cells);
    event.preventDefault();
    event.clipboardData.setData('text/plain', clipboard.text);
    event.clipboardData.setData('text/html', clipboard.html);
    event.clipboardData.setData(SHEET_CLIPBOARD_TYPE, clipboard.json);
    if (cut) clearSelectedRange();
  };

  const pasteCellsAt = (startKey: string, rows: ClipboardCells, formatted: boolean): void => {
    const start: ReturnType<typeof parseCellRef> = parseCellRef(startKey);
    if (!start) return;
    updateActiveTab((tab: SheetTab): SheetTab => {
      const cells: Record<string, SheetCell> = { ...tab.cells };
      rows.forEach((row: readonly SheetCell[], dr: number): void => {
        row.forEach((cell: SheetCell, dc: number): void => {
          const r: number = start.row + dr;
          const c: number = start.col + dc;
          if (r >= tab.rowCount || c >= tab.colCount) return;
          const key: string = cellKey(r, c);
          const existing: SheetCell | undefined = cells[key];
          if (existing?.mergedInto) return;
          if (!formatted) cells[key] = { ...existing, raw: cell.raw };
          else cells[key] = {
            ...cell,
            ...(existing?.colSpan ? { colSpan: existing.colSpan } : {}),
            ...(existing?.rowSpan ? { rowSpan: existing.rowSpan } : {}),
          };
        });
      });
      return { ...tab, cells };
    });
  };

  const rangeStats = useMemo(
    () => computeRangeStats(selectedRangeKeys, activeTab.cells),
    [selectedRangeKeys, activeTab.cells],
  );

  const updateSelectedRangeCells = (updater: (prev: SheetCell) => SheetCell): void => {
    updateActiveTab((tab: SheetTab) => {
      const nextCells: Record<string, SheetCell> = { ...tab.cells };
      for (const k of selectedRangeKeys) {
        const existing: SheetCell = nextCells[k] ?? { raw: '' };
        nextCells[k] = updater(existing);
      }
      return { ...tab, cells: nextCells };
    });
  };

  const updateCell = (key: string, updater: (prev: SheetCell) => SheetCell): void => {
    updateActiveTab((tab: SheetTab) => {
      const existing: SheetCell = tab.cells[key] ?? { raw: '' };
      return {
        ...tab,
        cells: {
          ...tab.cells,
          [key]: updater(existing),
        },
      };
    });
  };

  const activeCellData: SheetCell = activeTab.cells[selectedCell] ?? { raw: '' };
  const activeCellHref: string | null = extractHyperlink(activeCellData, activeTab.cells);

  const handleGridScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el: HTMLDivElement = e.currentTarget;
    const nearBottom: boolean = el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
    const nearRight: boolean = el.scrollLeft + el.clientWidth >= el.scrollWidth - 80;
    if (nearBottom || nearRight) {
      updateActiveTab((tab: SheetTab) => ({
        ...tab,
        rowCount: nearBottom ? tab.rowCount + 20 : tab.rowCount,
        colCount: nearRight ? tab.colCount + 10 : tab.colCount,
      }));
    }
  };

  const handleReplaceAll = (): void => {
    if (findText.length === 0) return;
    let count: number = 0;
    updateActiveTab((tab: SheetTab) => {
      const nextCells: Record<string, SheetCell> = {};
      for (const [k, cell] of Object.entries(tab.cells)) {
        if (cell.raw.includes(findText)) {
          count += 1;
          nextCells[k] = { ...cell, raw: cell.raw.split(findText).join(replaceText) };
        } else {
          nextCells[k] = cell;
        }
      }
      return { ...tab, cells: nextCells };
    });
    setNotice(`Replaced "${findText}" in ${count} cell(s).`);
  };

  const handleApplyTemplate = (tpl: SheetTemplate): void => {
    updateActiveTab((tab: SheetTab) => ({ ...tab, cells: tpl.cells }));
    setSheet((prev) => ({ ...prev, title: tpl.title }));
    setShowTemplates(false);
    setNotice(`Applied "${tpl.name}" template.`);
  };

  const handleImportCsv = async (): Promise<void> => {
    const res = await getFilemanApi().openExternalFileDialog(
      [{ name: 'Spreadsheets (CSV, XLSX, XLS)', extensions: ['csv', 'xlsx', 'xls'] }],
      false,
    );
    if (!res.ok || res.value.length === 0) return;
    const file = res.value[0];
    if (!file) return;
    if (!await flushNow()) {
      setNotice('The current workbook could not be saved. Resolve the save error before importing.');
      return;
    }
    if (file.name.toLowerCase().endsWith('.xls')) {
      const xlsCells = legacyXlsToSheetCells(file.bytes);
      const bounds = computeGridBounds(xlsCells);
      const imported: SheetDocument = {
        ...createInitialSheet(),
        title: file.name.replace(/\.xls$/i, ''),
        rowCount: bounds.rowCount,
        colCount: bounds.colCount,
        cells: xlsCells,
        tabs: [{ ...createInitialTab(), rowCount: bounds.rowCount, colCount: bounds.colCount, cells: xlsCells }],
        updatedAt: Date.now(),
      };
      resetSheet(imported);
      setFilePath(toSheetFileName(imported));
      markDirty();
      setNotice(`Imported legacy "${file.name}".`);
      return;
    }
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      const parsed = await parseXlsxToSheets(file.bytes);
      if (!parsed.ok) {
        setNotice(parsed.error.message);
        return;
      }
      const importedTabs: SheetTab[] = parsed.value.map((s, idx) => {
        const bounds = computeGridBounds(s.cells);
        return {
          id: `tab-${Date.now()}-${idx}`,
          name: s.name,
          rowCount: bounds.rowCount,
          colCount: bounds.colCount,
          cells: s.cells,
          freezeHeader: false,
          colWidths: {},
          rowHeights: {},
        };
      });
      const firstTab = importedTabs[0]!;
      const imported: SheetDocument = {
        ...createInitialSheet(),
        title: file.name.replace(/\.xlsx$/i, ''),
        rowCount: firstTab.rowCount,
        colCount: firstTab.colCount,
        cells: firstTab.cells,
        tabs: importedTabs,
        activeTabId: firstTab.id,
        updatedAt: Date.now(),
      };
      resetSheet(imported);
      setFilePath(toSheetFileName(imported));
      markDirty();
      setNotice(`Imported "${file.name}" (${importedTabs.length} sheet${importedTabs.length === 1 ? '' : 's'}).`);
      return;
    }
    const text: string = new TextDecoder().decode(file.bytes);
    const imported: SheetDocument = csvToSheet(file.name.replace(/\.csv$/i, ''), text);
    resetSheet(imported);
    setFilePath(toSheetFileName(imported));
    markDirty();
    setNotice(`Imported "${file.name}".`);
  };

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf' | 'html'): Promise<void> => {
    const api = getFilemanApi();
    if (format === 'xlsx') {
      const built = await buildXlsxFromSheets(
        tabs.map((t: SheetTab) => ({ name: t.name, cells: t.cells })),
      );
      if (!built.ok) {
        setNotice(built.error.message);
        return;
      }
      const saved = await api.saveExternalFileDialog(
        `${sheet.title || 'sheet'}.xlsx`,
        [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
        built.value,
      );
      setNotice(saved.ok ? `Exported XLSX to ${saved.value}` : saved.error.message);
      return;
    }
    if (format === 'csv') {
      const csvBytes = new TextEncoder().encode(
        sheetToCsv({ ...sheet, rowCount: activeTab.rowCount, colCount: activeTab.colCount, cells: activeTab.cells }),
      );
      const saved = await api.saveExternalFileDialog(
        `${sheet.title || 'sheet'}-${activeTab.name}.csv`,
        [{ name: 'CSV', extensions: ['csv'] }],
        csvBytes,
      );
      setNotice(saved.ok ? `Exported CSV to ${saved.value}` : saved.error.message);
      return;
    }
    const htmlStr: string = sheetToHtmlTable(
      `${sheet.title} — ${activeTab.name}`,
      activeTab.cells,
      activeTab.rowCount,
      activeTab.colCount,
    );
    if (format === 'html') {
      const saved = await api.saveExternalFileDialog(
        `${sheet.title || 'sheet'}.html`,
        [{ name: 'HTML', extensions: ['html'] }],
        new TextEncoder().encode(htmlStr),
      );
      setNotice(saved.ok ? `Exported HTML to ${saved.value}` : saved.error.message);
      return;
    }
    let pdfRes = await api.exportHtmlToPdf(htmlStr, 'A4');
    if (!pdfRes.ok) {
      pdfRes = await sheetToPdf({
        ...sheet,
        rowCount: activeTab.rowCount,
        colCount: activeTab.colCount,
        cells: activeTab.cells,
      });
    }
    if (!pdfRes.ok) {
      setNotice(pdfRes.error.message);
      return;
    }
    const saved = await api.saveExternalFileDialog(
      `${sheet.title || 'sheet'}.pdf`,
      [{ name: 'PDF', extensions: ['pdf'] }],
      pdfRes.value,
    );
    setNotice(saved.ok ? `Exported PDF to ${saved.value}` : saved.error.message);
  };

  const handleSortSelectedCol = (direction: 'asc' | 'desc'): void => {
    const parsed = parseCellRef(selectedCell);
    const colIdx: number = parsed?.col ?? 0;
    updateActiveTab((tab: SheetTab) => ({
      ...tab,
      cells: sortSheetRowsByColumn(
        tab.cells,
        tab.rowCount,
        tab.colCount,
        colIdx,
        direction,
        tab.freezeHeader,
      ),
    }));
    setNotice(`Sorted column ${colIndexToLabel(colIdx)} (${direction.toUpperCase()}).`);
  };

  return (
    <div
      className="flex h-full flex-col"
      onClick={() => {
        setContextMenu(null);
        setOpenTabMenu(null);
      }}
      onMouseMove={(e: React.MouseEvent<HTMLDivElement>) => {
        const cr = colResizeRef.current;
        if (cr) {
          const nextW: number = Math.max(56, Math.round(cr.origW + (e.clientX - cr.startX)));
          updateActiveTab((tab: SheetTab) => ({
            ...tab,
            colWidths: { ...tab.colWidths, [cr.col]: nextW },
          }));
        }
        const rr = rowResizeRef.current;
        if (rr) {
          const nextH: number = Math.max(24, Math.round(rr.origH + (e.clientY - rr.startY)));
          updateActiveTab((tab: SheetTab) => ({
            ...tab,
            rowHeights: { ...tab.rowHeights, [rr.row]: nextH },
          }));
        }
      }}
      onMouseUp={() => {
        colResizeRef.current = null;
        rowResizeRef.current = null;
        isDragSelectingRef.current = false;
        isFillDraggingRef.current = false;
      }}
    >
      <header className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:flex-wrap md:gap-3 md:px-6 md:py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex shrink-0 items-center gap-2 md:gap-2.5">
          <input
            type="text"
            aria-label="Spreadsheet Title"
            value={sheet.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setSheet((prev: SheetDocument) => ({ ...prev, title: e.target.value, updatedAt: Date.now() }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <button
            type="button"
            aria-label="Star workbook"
            onClick={() => {
              setSheet((prev) => ({ ...prev, starred: !prev.starred }));
              markDirty();
            }}
            className={`rounded-md p-1 ${sheet.starred ? 'text-amber-500' : 'text-slate-400 hover:text-slate-600'}`}
          >
            <Star className="h-4 w-4" fill={sheet.starred ? 'currentColor' : 'none'} />
          </button>
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1.5 md:flex-wrap">
          <button
            type="button"
            aria-label="Undo sheet edit"
            disabled={!canUndo}
            onClick={() => {
              undoSheet();
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Redo sheet edit"
            disabled={!canRedo}
            onClick={() => {
              redoSheet();
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              if (!await flushNow()) {
                setNotice('The current workbook could not be saved. Resolve the save error before creating a new one.');
                return;
              }
              const fresh: SheetDocument = createInitialSheet();
              resetSheet(fresh);
              setFilePath(toSheetFileName(fresh));
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <FilePlus className="h-3.5 w-3.5" />
            New
          </button>
          <button
            type="button"
            onClick={() => setShowTemplates((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            Templates
          </button>
          <button
            type="button"
            onClick={() => setShowFindBar((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <Search className="h-3.5 w-3.5" />
            Find
          </button>
          <button
            type="button"
            onClick={() => setShowComments((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Comments ({(sheet.comments ?? []).length})
          </button>
          <button
            type="button"
            onClick={() => setShowSnapshots((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <History className="h-3.5 w-3.5" />
            History
          </button>
          <button
            type="button"
            onClick={() => void handleImportCsv()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <FileUp className="h-3.5 w-3.5" />
            Import
          </button>
          <button
            type="button"
            onClick={() => void handleExport('xlsx')}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-teal-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            XLSX
          </button>
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('html')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700 dark:text-slate-200"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            HTML
          </button>
          <button
            type="button"
            onClick={async (): Promise<void> => {
              const md = sheetsToMarkdownTable(sheet);
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${sheet.title || 'sheet'}.md`,
                [{ name: 'Markdown', extensions: ['md'] }],
                new TextEncoder().encode(md),
              );
              setNotice(saved.ok ? `Exported Markdown to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            MD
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

      <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs md:flex-wrap md:px-6 md:py-2 dark:border-slate-800 dark:bg-slate-950">
        <span className="shrink-0 rounded bg-slate-200 px-2 py-1 font-mono font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
          {selectedCell === rangeEndCell ? selectedCell : `${selectedCell}:${rangeEndCell}`}
        </span>
        <div className="relative min-w-44 shrink-0 flex-1 md:min-w-52">
          <input
            type="text"
            aria-label="Formula Bar"
            placeholder="Value or formula (=SUM(A1:A5), =IF(A1>10,1,0), =HYPERLINK(...))"
            value={activeCellData.raw}
            onFocus={() => setFormulaFocused(true)}
            onBlur={() => setTimeout(() => setFormulaFocused(false), 150)}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              const val: string = e.target.value;
              updateCell(selectedCell, (c: SheetCell) => ({ ...c, raw: val }));
            }}
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          {formulaFocused && activeCellData.raw.startsWith('=') && (
            <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
              {SHEET_FUNCTIONS.filter((fn) =>
                fn.name.startsWith(activeCellData.raw.slice(1).toUpperCase()),
              )
                .slice(0, 6)
                .map((fn) => (
                  <button
                    key={fn.name}
                    type="button"
                    onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => {
                      e.preventDefault();
                      updateCell(selectedCell, (c: SheetCell) => ({ ...c, raw: `=${fn.name}(` }));
                    }}
                    className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] hover:bg-blue-50 dark:hover:bg-slate-800"
                  >
                    <span className="font-mono font-bold text-blue-600 dark:text-sky-400">
                      ={fn.name}
                    </span>
                    <span className="text-slate-400">{fn.hint}</span>
                  </button>
                ))}
            </div>
          )}
        </div>
        <select
          aria-label="Sheet zoom"
          value={zoomPct}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setZoomPct(Number(e.target.value))}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value={75}>75%</option>
          <option value={100}>100%</option>
          <option value={125}>125%</option>
          <option value={150}>150%</option>
        </select>
        <button
          type="button"
          aria-label="Bold cell"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, bold: !c.bold }))}
          className={`rounded p-1.5 ${
            activeCellData.bold ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Italic cell"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, italic: !c.italic }))}
          className={`rounded p-1.5 ${
            activeCellData.italic ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Underline cell"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, underline: !c.underline }))}
          className={`rounded p-1.5 ${
            activeCellData.underline ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Underline className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Strikethrough cell"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, strikethrough: !c.strikethrough }))}
          className={`rounded p-1.5 ${
            activeCellData.strikethrough ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          <Strikethrough className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Border cell"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, border: !c.border }))}
          className={`rounded px-1.5 py-1 text-[11px] font-medium ${
            activeCellData.border ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
          }`}
        >
          ⊞ Border
        </button>
        <button
          type="button"
          aria-label="Align cell left"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, align: 'left' }))}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <AlignLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Align cell center"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, align: 'center' }))}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <AlignCenter className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Align cell right"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, align: 'right' }))}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <AlignRight className="h-3.5 w-3.5" />
        </button>
        <select
          aria-label="Number format"
          value={activeCellData.numberFormat ?? 'plain'}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            const fmt = e.target.value as SheetNumberFormat;
            updateSelectedRangeCells((c: SheetCell) => ({ ...c, numberFormat: fmt }));
          }}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="plain">Plain</option>
          <option value="currency">$ Currency</option>
          <option value="percent">% Percent</option>
          <option value="decimal">0.00</option>
        </select>
        <select
          aria-label="Cell text style"
          defaultValue=""
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            const preset = TEXT_STYLE_PRESETS.find((p) => p.id === e.target.value);
            if (!preset) return;
            updateSelectedRangeCells((c: SheetCell) => ({
              ...c,
              fontSize: Math.min(24, Math.max(11, Math.round(preset.fontSize * 0.75))),
              bold: preset.bold,
            }));
          }}
          className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="">Style…</option>
          {TEXT_STYLE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <FontPicker
          compact
          value={activeCellData.fontFamily ?? 'Arial, Helvetica, sans-serif'}
          onChange={(fontFamily: string) =>
            updateSelectedRangeCells((c: SheetCell) => ({ ...c, fontFamily }))
          }
        />
        <div className="flex items-center rounded border border-slate-200 bg-white px-1 dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            aria-label="Decrease cell font size"
            onClick={() =>
              updateSelectedRangeCells((c: SheetCell) => ({
                ...c,
                fontSize: Math.max(10, (c.fontSize ?? 12) - 1),
              }))
            }
            className="px-1 font-bold"
          >
            -
          </button>
          <span className="px-1 text-[11px]">{activeCellData.fontSize ?? 12}</span>
          <button
            type="button"
            aria-label="Increase cell font size"
            onClick={() =>
              updateSelectedRangeCells((c: SheetCell) => ({
                ...c,
                fontSize: Math.min(24, (c.fontSize ?? 12) + 1),
              }))
            }
            className="px-1 font-bold"
          >
            +
          </button>
        </div>
        <input
          type="color"
          aria-label="Cell text color"
          value={activeCellData.textColor ?? '#0f172a'}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            const textColor: string = e.target.value;
            updateSelectedRangeCells((c: SheetCell) => ({ ...c, textColor }));
          }}
          className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
        />
        <input
          type="color"
          aria-label="Cell background color"
          value={activeCellData.bgColor ?? '#ffffff'}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            const bgColor: string = e.target.value;
            updateSelectedRangeCells((c: SheetCell) => ({ ...c, bgColor }));
          }}
          className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
        />
        <button
          type="button"
          aria-label="Clear cell formatting"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ raw: c.raw }))}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <Eraser className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Remove duplicates"
          title="Remove duplicate rows in the active column (keeps the header and blank values)"
          onClick={(): void => {
            const ref: ReturnType<typeof parseCellRef> = parseCellRef(selectedCell);
            if (!ref) return;
            updateActiveTab((tab: SheetTab): SheetTab => ({
              ...tab,
              cells: removeDuplicateSheetRows(tab.cells, tab.rowCount, tab.colCount, ref.col),
            }));
            setNotice(`Removed duplicate rows based on column ${colIndexToLabel(ref.col)}.`);
          }}
          className="rounded px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Remove duplicates
        </button>
        <button
          type="button"
          title="Transpose selected range"
          onClick={() => {
            const sRef = parseCellRef(selectedCell);
            const eRef = parseCellRef(rangeEndCell);
            if (!sRef || !eRef) return;
            const rMin = Math.min(sRef.row, eRef.row);
            const rMax = Math.max(sRef.row, eRef.row);
            const cMin = Math.min(sRef.col, eRef.col);
            const cMax = Math.max(sRef.col, eRef.col);
            updateActiveTab((tab: SheetTab): SheetTab => {
              const nextCells: Record<string, SheetCell> = { ...tab.cells };
              const snapshot: SheetCell[][] = [];
              for (let r = rMin; r <= rMax; r += 1) {
                const rowArr: SheetCell[] = [];
                for (let c = cMin; c <= cMax; c += 1) {
                  rowArr.push(tab.cells[cellKey(r, c)] ?? { raw: '' });
                  delete nextCells[cellKey(r, c)];
                }
                snapshot.push(rowArr);
              }
              snapshot.forEach((rowArr, dr) => {
                rowArr.forEach((cell, dc) => {
                  const nr = rMin + dc;
                  const nc = cMin + dr;
                  if (nr < tab.rowCount && nc < tab.colCount && cell.raw !== '') {
                    nextCells[cellKey(nr, nc)] = cell;
                  }
                });
              });
              return { ...tab, cells: nextCells };
            });
            setNotice('Transposed selected range.');
          }}
          className="rounded px-1.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Transpose
        </button>
        <button
          type="button"
          aria-label="Add hyperlink"
          onClick={() => {
            setLinkUrlInput(activeCellHref ?? 'https://');
            setShowLinkModal((v: boolean) => !v);
          }}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <Link2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Sort A to Z"
          onClick={() => handleSortSelectedCol('asc')}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <ArrowDownAZ className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          aria-label="Sort Z to A"
          onClick={() => handleSortSelectedCol('desc')}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <ArrowUpZA className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            updateActiveTab((tab: SheetTab) => ({ ...tab, freezeHeader: !tab.freezeHeader }))
          }
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
            activeTab.freezeHeader
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-sky-300'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          <Lock className="h-3 w-3" />
          Freeze Row 1
        </button>
        <button
          type="button"
          onClick={() => setConditionalFormat((v) => !v)}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
            conditionalFormat
              ? 'bg-emerald-600 text-white'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          Highlight Rules
        </button>
        <button
          type="button"
          onClick={() => setShowChartPanel((v: boolean) => !v)}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
            showChartPanel
              ? 'bg-blue-600 text-white'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          <BarChart2 className="h-3 w-3" />
          Chart
        </button>
        <button
          type="button"
          onClick={() => setShowPivotPanel((v: boolean) => !v)}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
            showPivotPanel
              ? 'bg-indigo-600 text-white'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          Pivot
        </button>
        <button
          type="button"
          onClick={() => updateSelectedRangeCells((c: SheetCell) => ({ ...c, wrapText: !c.wrapText }))}
          className={`rounded px-2 py-1 text-[11px] font-medium ${
            activeCellData.wrapText
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          Wrap
        </button>
        <button
          type="button"
          onClick={() =>
            updateSelectedRangeCells((c: SheetCell) => ({
              ...c,
              checkbox: !c.checkbox,
              raw: c.checkbox ? c.raw : c.raw === 'TRUE' ? 'TRUE' : 'FALSE',
            }))
          }
          className={`rounded px-2 py-1 text-[11px] font-medium ${
            activeCellData.checkbox
              ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50'
              : 'border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
          }`}
        >
          Checkbox
        </button>
        <button
          type="button"
          onClick={() => {
            const name: string | null = window.prompt('Name for selected range (e.g. Expenses):');
            if (!name || !name.trim()) return;
            const ref: string = selectedCell === rangeEndCell ? selectedCell : `${selectedCell}:${rangeEndCell}`;
            setSheet((prev) => ({
              ...prev,
              namedRanges: { ...(prev.namedRanges ?? {}), [name.trim()]: ref },
            }));
            markDirty();
            setNotice(`Saved Named Range "${name.trim()}" = ${ref}`);
          }}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-900"
        >
          Name Range
        </button>
        <button
          type="button"
          onClick={() => {
            const rawOpts: string | null = window.prompt(
              'Comma-separated dropdown options (leave empty to clear):',
              (activeCellData.dropdownOptions ?? []).join(', '),
            );
            if (rawOpts === null) return;
            const opts: string[] = rawOpts
              .split(',')
              .map((o: string) => o.trim())
              .filter((o: string) => o.length > 0);
            updateSelectedRangeCells((c: SheetCell) => {
              if (opts.length === 0) {
                const { dropdownOptions: _removed, ...rest } = c;
                return rest;
              }
              return { ...c, dropdownOptions: opts, raw: c.raw || opts[0] || '' };
            });
          }}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-900"
        >
          Dropdown
        </button>
        <button
          type="button"
          onClick={() => {
            updateActiveTab((tab) => ({ ...tab, rowCount: tab.rowCount + 25 }));
          }}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-900"
        >
          +25 Rows
        </button>
        <button
          type="button"
          onClick={() => {
            updateActiveTab((tab) => ({ ...tab, colCount: tab.colCount + 5 }));
          }}
          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium dark:border-slate-700 dark:bg-slate-900"
        >
          +5 Cols
        </button>
        <button
          type="button"
          onClick={async (): Promise<void> => {
            const res = await sheetToXlsxBytes(sheet);
            if (!res.ok) {
              setNotice(res.error.message);
              return;
            }
            const saved = await getFilemanApi().saveExternalFileDialog(
              `${sheet.title || 'spreadsheet'}.xlsx`,
              [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
              res.value,
            );
            setNotice(saved.ok ? `Exported XLSX to ${saved.value}` : saved.error.message);
          }}
          className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          Export .xlsx
        </button>
        <input
          type="text"
          aria-label="Filter rows"
          placeholder="Filter rows…"
          value={rowFilterText}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRowFilterText(e.target.value)}
          className="w-28 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
        />
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <Printer className="h-3.5 w-3.5" />
        </button>
      </div>

      {showTemplates && (
        <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50 px-6 py-3 sm:grid-cols-3 dark:border-slate-800 dark:bg-slate-950">
          {SHEET_TEMPLATES.map((tpl: SheetTemplate) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleApplyTemplate(tpl)}
              className="rounded-lg border border-slate-200 bg-white p-3 text-left hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-white">{tpl.name}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">{tpl.description}</div>
            </button>
          ))}
        </div>
      )}

      {showFindBar && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
          <input
            type="text"
            placeholder="Find in cells…"
            value={findText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFindText(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <input
            type="text"
            placeholder="Replace with…"
            value={replaceText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReplaceText(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={handleReplaceAll}
            className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
          >
            Replace All
          </button>
        </div>
      )}

      {showLinkModal && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-xs dark:border-slate-800 dark:bg-slate-950">
          <span className="font-medium">Cell Link (href):</span>
          <input
            type="url"
            value={linkUrlInput}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLinkUrlInput(e.target.value)}
            placeholder="https://example.com"
            className="w-72 rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
          <button
            type="button"
            onClick={() => {
              updateCell(selectedCell, (c: SheetCell) => ({ ...c, href: linkUrlInput }));
              setShowLinkModal(false);
            }}
            className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
          >
            Apply Link
          </button>
          <button
            type="button"
            onClick={() => {
              updateCell(selectedCell, (c: SheetCell) => {
                const { href: _removed, ...rest } = c;
                return rest;
              });
              setShowLinkModal(false);
            }}
            className="text-slate-500 hover:text-slate-800"
          >
            Remove
          </button>
        </div>
      )}

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      {showPivotPanel && (() => {
        const extracted = extractSheetTable(activeTab.cells, activeTab.rowCount, activeTab.colCount);
        const rowField: string = pivotRowField && extracted.headers.includes(pivotRowField)
          ? pivotRowField
          : (extracted.headers[0] ?? '');
        const valueField: string = pivotValueField && extracted.headers.includes(pivotValueField)
          ? pivotValueField
          : (extracted.headers[1] ?? extracted.headers[0] ?? '');
        const colField: string = pivotColField && extracted.headers.includes(pivotColField) && pivotColField !== rowField
          ? pivotColField
          : '';
        const pivot = rowField
          ? buildPivotTable(extracted.records, {
              rowField,
              ...(colField ? { colField } : {}),
              valueField,
              agg: pivotAgg,
            })
          : null;

        return (
          <div className="border-b border-slate-200 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">Pivot Table</span>
                {extracted.headers.length > 0 && (
                  <>
                    <select
                      aria-label="Pivot row field"
                      value={rowField}
                      onChange={(e) => setPivotRowField(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {extracted.headers.map((h) => (
                        <option key={h} value={h}>Row: {h}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Pivot column field"
                      value={colField}
                      onChange={(e) => setPivotColField(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="">No Column Split</option>
                      {extracted.headers.map((h) => (
                        <option key={h} value={h}>Col: {h}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Pivot value field"
                      value={valueField}
                      onChange={(e) => setPivotValueField(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {extracted.headers.map((h) => (
                        <option key={h} value={h}>Value: {h}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Pivot aggregation"
                      value={pivotAgg}
                      onChange={(e) => setPivotAgg(e.target.value as PivotAggregation)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="SUM">SUM</option>
                      <option value="COUNT">COUNT</option>
                      <option value="AVERAGE">AVERAGE</option>
                      <option value="MIN">MIN</option>
                      <option value="MAX">MAX</option>
                    </select>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {pivot && (
                  <button
                    type="button"
                    onClick={() => {
                      const newTab: SheetTab = {
                        id: `tab-${Date.now()}`,
                        name: `Pivot (${rowField})`,
                        rowCount: Math.max(25, pivot.rows.length + 5),
                        colCount: Math.max(10, pivot.headers.length + 2),
                        cells: pivot.cells,
                        freezeHeader: true,
                        colWidths: {},
                        rowHeights: {},
                      };
                      setSheet((prev: SheetDocument) => ({
                        ...prev,
                        tabs: [...getTabs(prev), newTab],
                        activeTabId: newTab.id,
                        updatedAt: Date.now(),
                      }));
                      markDirty();
                      setShowPivotPanel(false);
                      setNotice(`Inserted Pivot Table tab "${newTab.name}".`);
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Insert as New Tab
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPivotPanel(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  Close
                </button>
              </div>
            </div>
            {!pivot || pivot.rows.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add column headers in Row 1 and data rows below to build a Pivot Table.
              </p>
            ) : (
              <div className="max-h-48 overflow-auto rounded border border-slate-200 dark:border-slate-700">
                <table className="w-full border-collapse text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800">
                    <tr>
                      {pivot.headers.map((h) => (
                        <th key={h} className="border-b border-slate-200 px-2.5 py-1.5 text-left font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pivot.rows.slice(0, 12).map((r, rIdx) => (
                      <tr key={rIdx} className="border-b border-slate-100 dark:border-slate-800">
                        {r.map((val, cIdx) => (
                          <td key={cIdx} className="px-2.5 py-1 text-slate-700 dark:text-slate-300">
                            {val}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {showChartPanel && (
        <div className="border-b border-slate-200 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
            <div className="flex items-center gap-2">
              <span>Range Chart ({selectedCell}:{rangeEndCell})</span>
              <button
                type="button"
                onClick={() => setChartType('bar')}
                className={`rounded px-2 py-0.5 text-[11px] ${
                  chartType === 'bar' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                Bar
              </button>
              <button
                type="button"
                onClick={() => setChartType('line')}
                className={`rounded px-2 py-0.5 text-[11px] ${
                  chartType === 'line' ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                Line
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowChartPanel(false)}
              className="text-slate-400 hover:text-slate-700"
            >
              Close
            </button>
          </div>
          {chartType === 'bar' ? (
            <div className="flex h-36 items-end gap-2 rounded-lg border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              {selectedRangeKeys
                .map((k: string) => ({
                  key: k,
                  val: Number(evaluateCellDisplay(k, activeTab.cells)),
                }))
                .filter((item) => !Number.isNaN(item.val) && item.val !== 0)
                .slice(0, 16)
                .map((item, _i, arr) => {
                  const maxVal: number = Math.max(...arr.map((x) => Math.abs(x.val)), 1);
                  const heightPct: number = Math.max(8, Math.round((Math.abs(item.val) / maxVal) * 100));
                  return (
                    <div key={item.key} className="flex flex-1 flex-col items-center gap-1">
                      <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                        {item.val}
                      </span>
                      <div
                        style={{ height: `${heightPct}%` }}
                        className="w-full max-w-10 rounded-t bg-blue-500"
                      />
                      <span className="text-[10px] text-slate-400">{item.key}</span>
                    </div>
                  );
                })}
            </div>
          ) : (
            <svg viewBox="0 0 600 120" className="h-36 w-full rounded-lg border border-slate-100 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
              {(() => {
                const pts = selectedRangeKeys
                  .map((k: string) => Number(evaluateCellDisplay(k, activeTab.cells)))
                  .filter((v) => !Number.isNaN(v) && v !== 0)
                  .slice(0, 16);
                if (pts.length === 0) return null;
                const maxVal: number = Math.max(...pts.map((v) => Math.abs(v)), 1);
                const poly: string = pts
                  .map((v, idx) => {
                    const x: number = 20 + (idx / Math.max(1, pts.length - 1)) * 560;
                    const y: number = 105 - (Math.abs(v) / maxVal) * 85;
                    return `${x},${y}`;
                  })
                  .join(' ');
                return <polyline fill="none" stroke="#2563EB" strokeWidth="3" points={poly} />;
              })()}
            </svg>
          )}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        <div
          ref={sheetsScrollRef}
          onScroll={handleGridScroll}
          className="flex-1 overflow-auto bg-white dark:bg-slate-950"
        >
          <table
            style={{ zoom: zoomPct / 100 }}
            className="border-collapse text-xs"
          >
            <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-900">
              <tr>
                <th className="w-12 border border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-500 dark:border-slate-800">
                  #
                </th>
                {Array.from({ length: activeTab.colCount }, (_v, c: number) => {
                  const widthPx: number = activeTab.colWidths[c] ?? 118;
                  return (
                    <th
                      key={c}
                      style={{ width: widthPx, minWidth: widthPx }}
                      className="relative border border-slate-200 px-2 py-1.5 text-center font-semibold text-slate-600 select-none dark:border-slate-800 dark:text-slate-300"
                    >
                      {colIndexToLabel(c)}
                      <span
                        role="presentation"
                        title="Drag to resize · Double-click to auto-fit"
                        onDoubleClick={() => {
                          const fitW: number = computeAutoFitColWidth(
                            activeTab.cells,
                            c,
                            activeTab.rowCount,
                          );
                          updateActiveTab((tab) => ({
                            ...tab,
                            colWidths: { ...tab.colWidths, [c]: fitW },
                          }));
                        }}
                        onMouseDown={(e: React.MouseEvent<HTMLSpanElement>) => {
                          e.stopPropagation();
                          colResizeRef.current = { col: c, startX: e.clientX, origW: widthPx };
                        }}
                        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-blue-400"
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: activeTab.rowCount }, (_v, r: number) => {
                const rowHeightPx: number = activeTab.rowHeights[r] ?? 30;
                const isFrozenRow: boolean = activeTab.freezeHeader && r === 0;
                if (rowFilterText.trim().length > 0 && !isFrozenRow) {
                  const needle: string = rowFilterText.trim().toLowerCase();
                  let matchesRow: boolean = false;
                  for (let colIdx: number = 0; colIdx < activeTab.colCount; colIdx += 1) {
                    const ck: string = cellKey(r, colIdx);
                    const cellRaw: string = activeTab.cells[ck]?.raw ?? '';
                    if (cellRaw.toLowerCase().includes(needle)) {
                      matchesRow = true;
                      break;
                    }
                  }
                  if (!matchesRow) return null;
                }
                return (
                  <tr
                    key={r}
                    className={isFrozenRow ? 'sticky top-7 z-10 bg-slate-50 dark:bg-slate-900' : ''}
                  >
                    <td
                      style={{ height: rowHeightPx }}
                      className="relative border border-slate-200 bg-slate-50 px-2 py-1 text-center font-medium text-slate-500 select-none dark:border-slate-800 dark:bg-slate-900"
                    >
                      {r + 1}
                      <span
                        role="presentation"
                        onMouseDown={(e: React.MouseEvent<HTMLSpanElement>) => {
                          e.stopPropagation();
                          rowResizeRef.current = { row: r, startY: e.clientY, origH: rowHeightPx };
                        }}
                        className="absolute bottom-0 left-0 h-1.5 w-full cursor-row-resize hover:bg-blue-400"
                      />
                    </td>
                    {Array.from({ length: activeTab.colCount }, (_cVal, c: number) => {
                      const key: string = cellKey(r, c);
                      const cell: SheetCell | undefined = activeTab.cells[key];
                      const isPrimary: boolean = selectedCell === key;
                      const inRange: boolean = selectedRangeSet.has(key);
                      const rawEvaluated: string = evaluateCellDisplay(
                        key,
                        activeTab.cells,
                        new Set<string>(),
                        sheet.namedRanges,
                      );
                      const formatted: string = formatCellValue(rawEvaluated, cell?.numberFormat);
                      const displayVal: string = isPrimary ? (cell?.raw ?? '') : formatted;
                      const href: string | null = extractHyperlink(cell, activeTab.cells);
                      const numVal: number = Number(rawEvaluated);
                      const condBg: string | undefined =
                        conditionalFormat && rawEvaluated !== '' && !Number.isNaN(numVal)
                          ? numVal >= 100
                            ? '#DCFCE7'
                            : numVal < 0
                              ? '#FEE2E2'
                              : undefined
                          : undefined;

                      return (
                        <td
                          key={key}
                          onContextMenu={(e: React.MouseEvent<HTMLTableCellElement>) => {
                            e.preventDefault();
                            setSelectedCell(key);
                            setContextMenu({ x: e.clientX, y: e.clientY, row: r, col: c, key });
                          }}
                          style={{
                            height: rowHeightPx,
                            backgroundColor: condBg ?? cell?.bgColor,
                          }}
                          className={`relative p-0 ${
                            cell?.border
                              ? 'border-2 border-slate-700 dark:border-slate-300'
                              : 'border border-slate-200 dark:border-slate-800'
                          } ${
                            isPrimary
                              ? 'ring-2 ring-inset ring-blue-500'
                              : inRange
                                ? 'bg-blue-50/70 dark:bg-blue-950/40'
                                : ''
                          }`}
                        >
                          <div className="flex h-full items-center">
                            {cell?.checkbox ? (
                              <div className="flex w-full items-center justify-center">
                                <input
                                  type="checkbox"
                                  checked={cell.raw.toUpperCase() === 'TRUE'}
                                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                    updateCell(key, (prevCell) => ({
                                      ...prevCell,
                                      raw: e.target.checked ? 'TRUE' : 'FALSE',
                                    }))
                                  }
                                />
                              </div>
                            ) : cell?.dropdownOptions && cell.dropdownOptions.length > 0 ? (
                              <select
                                value={cell.raw}
                                onFocus={() => setSelectedCell(key)}
                                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                                  const val: string = e.target.value;
                                  updateCell(key, (prevCell) => ({ ...prevCell, raw: val }));
                                }}
                                className="h-full w-full bg-transparent px-1.5 text-xs focus:outline-none dark:bg-slate-900 dark:text-white"
                              >
                                {cell.dropdownOptions.map((opt: string) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : !isPrimary && rawEvaluated.startsWith('__SPARK__:') ? (
                              <button
                                type="button"
                                onClick={() => setSelectedCell(key)}
                                className="flex h-full w-full items-center px-1.5"
                              >
                                {(() => {
                                  const nums: number[] = rawEvaluated
                                    .slice('__SPARK__:'.length)
                                    .split(',')
                                    .map((s) => Number(s))
                                    .filter((n) => !Number.isNaN(n));
                                  if (nums.length < 2) return null;
                                  const minV: number = Math.min(...nums);
                                  const maxV: number = Math.max(...nums);
                                  const span: number = maxV - minV || 1;
                                  const pts: string = nums
                                    .map((v, i) => {
                                      const px: number = (i / (nums.length - 1)) * 96 + 2;
                                      const py: number = 20 - ((v - minV) / span) * 16;
                                      return `${px.toFixed(1)},${py.toFixed(1)}`;
                                    })
                                    .join(' ');
                                  return (
                                    <svg viewBox="0 0 100 24" className="h-5 w-full">
                                      <polyline
                                        fill="none"
                                        stroke="#2563EB"
                                        strokeWidth="2"
                                        points={pts}
                                      />
                                    </svg>
                                  );
                                })()}
                              </button>
                            ) : (
                              <input
                                type="text"
                                aria-label={`Cell ${key}`}
                                value={displayVal}
                                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                                  if (
                                    (e.key === 'Delete' || e.key === 'Backspace') &&
                                    selectedRangeKeys.length > 1
                                  ) {
                                    e.preventDefault();
                                    clearSelectedRange();
                                    return;
                                  }
                                  let nextR: number = r;
                                  let nextC: number = c;
                                  if (e.key === 'Enter' || e.key === 'ArrowDown') nextR = Math.min(activeTab.rowCount - 1, r + 1);
                                  else if (e.key === 'ArrowUp') nextR = Math.max(0, r - 1);
                                  else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    nextC = Math.min(activeTab.colCount - 1, c + 1);
                                  } else {
                                    return;
                                  }
                                  const nextKey: string = cellKey(nextR, nextC);
                                  setSelectedCell(nextKey);
                                  setRangeEndCell(nextKey);
                                }}
                                onCopy={(e: React.ClipboardEvent<HTMLInputElement>): void => copyCells(e, false)}
                                onCut={(e: React.ClipboardEvent<HTMLInputElement>): void => copyCells(e, true)}
                                onPaste={(e: React.ClipboardEvent<HTMLInputElement>): void => {
                                  const data: string = e.clipboardData.getData(SHEET_CLIPBOARD_TYPE);
                                  if (data) {
                                    const parsed: Result<ClipboardCells> = decodeSheetClipboard(data);
                                    if (parsed.ok) {
                                      e.preventDefault();
                                      pasteCellsAt(key, parsed.value, true);
                                      return;
                                    }
                                  }
                                  const text: string = e.clipboardData.getData('text/plain');
                                  const rich: ClipboardCells | null = readRichClipboardHtml(e.clipboardData.getData('text/html'), text);
                                  if (rich?.length) {
                                    e.preventDefault();
                                    pasteCellsAt(key, rich, true);
                                    return;
                                  }
                                  if (text.includes('\t') || text.includes('\n')) {
                                    e.preventDefault();
                                    pasteCellsAt(key, text.replace(/\r\n/g, '\n').split('\n').map(
                                      (row: string): SheetCell[] => row.split('\t').map((raw: string): SheetCell => ({ raw })),
                                    ), false);
                                  }
                                }}
                                onMouseDown={(e: React.MouseEvent<HTMLInputElement>) => {
                                if (e.shiftKey) {
                                  setRangeEndCell(key);
                                } else {
                                  isDragSelectingRef.current = true;
                                  setSelectedCell(key);
                                  setRangeEndCell(key);
                                }
                              }}
                              onMouseEnter={() => {
                                if (isDragSelectingRef.current) {
                                  setRangeEndCell(key);
                                } else if (isFillDraggingRef.current) {
                                  const srcRef = parseCellRef(selectedCell);
                                  const dstRef = parseCellRef(key);
                                  const srcRaw: string = activeTab.cells[selectedCell]?.raw ?? '';
                                  if (srcRef && dstRef && srcRaw.length > 0) {
                                    const rowDelta: number = dstRef.row - srcRef.row;
                                    const colDelta: number = dstRef.col - srcRef.col;
                                    const srcNum: number = Number(srcRaw);
                                    const filledRaw: string = srcRaw.startsWith('=')
                                      ? shiftFormulaReferences(srcRaw, rowDelta, colDelta)
                                      : !Number.isNaN(srcNum) && srcRaw.trim() !== ''
                                        ? String(srcNum + rowDelta + colDelta)
                                        : srcRaw;
                                    updateCell(key, (prevCell: SheetCell) => ({ ...prevCell, raw: filledRaw }));
                                    setRangeEndCell(key);
                                  }
                                }
                              }}
                              onFocus={() => setSelectedCell(key)}
                              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                const val: string = e.target.value;
                                updateCell(key, (prevCell: SheetCell) => ({ ...prevCell, raw: val }));
                              }}
                              style={{
                                fontWeight: cell?.bold ? 700 : 400,
                                fontStyle: cell?.italic ? 'italic' : 'normal',
                                fontSize: `${cell?.fontSize ?? 12}px`,
                                whiteSpace: cell?.wrapText ? 'normal' : 'nowrap',
                                fontFamily:
                                  cell?.fontFamily === 'serif'
                                    ? 'Georgia, serif'
                                    : cell?.fontFamily === 'mono'
                                      ? 'monospace'
                                      : cell?.fontFamily === 'sans' || !cell?.fontFamily
                                        ? 'inherit'
                                        : cell.fontFamily,
                                textAlign: cell?.align ?? 'left',
                                color: href ? '#2563EB' : cell?.textColor,
                                textDecoration:
                                  [
                                    href || cell?.underline ? 'underline' : '',
                                    cell?.strikethrough ? 'line-through' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ') || 'none',
                              }}
                              className="h-full w-full bg-transparent px-2 text-xs text-slate-900 focus:outline-none dark:text-slate-100"
                            />
                            )}
                            {href && !isPrimary && (
                              <a
                                href={href}
                                target="_blank"
                                rel="noreferrer"
                                title={href}
                                className="pr-1.5 text-blue-600 hover:text-blue-800"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            {isPrimary && (
                              <span
                                role="presentation"
                                title="Drag to auto-fill"
                                onMouseDown={(e: React.MouseEvent<HTMLSpanElement>) => {
                                  e.stopPropagation();
                                  isFillDraggingRef.current = true;
                                }}
                                className="absolute -bottom-1 -right-1 z-10 h-2.5 w-2.5 cursor-crosshair border border-white bg-blue-600"
                              />
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {showComments && (
          <aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="workbook comments" onClose={(): void => setShowComments(false)} />
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Workbook Comments
            </div>
            <div className="space-y-1.5">
              <textarea
                rows={2}
                placeholder="Add comment…"
                value={commentInput}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCommentInput(e.target.value)}
                className="w-full rounded border border-slate-200 p-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={() => {
                  if (!commentInput.trim()) return;
                  const cmt: DocComment = {
                    id: `sc-${Date.now()}`,
                    author: 'You',
                    text: commentInput.trim(),
                    createdAt: Date.now(),
                    resolved: false,
                  };
                  setSheet((prev) => ({ ...prev, comments: [cmt, ...(prev.comments ?? [])] }));
                  setCommentInput('');
                  markDirty();
                }}
                className="w-full rounded bg-blue-600 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Add Comment
              </button>
            </div>
            <ul className="space-y-2">
              {(sheet.comments ?? []).map((c: DocComment) => (
                <li key={c.id} className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-700">
                  <div className="font-semibold">{c.author}</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-300">{c.text}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSheet((prev) => ({
                        ...prev,
                        comments: (prev.comments ?? []).map((x) =>
                          x.id === c.id ? { ...x, resolved: !x.resolved } : x,
                        ),
                      }));
                      markDirty();
                    }}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-600"
                  >
                    <Check className="h-3 w-3" />
                    {c.resolved ? 'Reopen' : 'Resolve'}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {showSnapshots && (
          <aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-64 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="workbook history" onClose={(): void => setShowSnapshots(false)} />
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Version History
              </span>
              <button
                type="button"
                onClick={() => {
                  const snap: SheetSnapshot = {
                    id: `ss-${Date.now()}`,
                    savedAt: Date.now(),
                    label: `Snapshot ${new Date().toLocaleTimeString()}`,
                    cells: activeTab.cells,
                  };
                  setSheet((prev) => ({
                    ...prev,
                    snapshots: [snap, ...(prev.snapshots ?? [])].slice(0, 15),
                  }));
                  markDirty();
                }}
                className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white"
              >
                Save Snapshot
              </button>
            </div>
            <ul className="space-y-2">
              {(sheet.snapshots ?? []).map((snap: SheetSnapshot) => (
                <li key={snap.id} className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-700">
                  <div className="font-medium">{snap.label}</div>
                  <button
                    type="button"
                    onClick={() => updateActiveTab((tab) => ({ ...tab, cells: snap.cells }))}
                    className="mt-1 text-[11px] font-semibold text-blue-600 hover:underline"
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>

      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-white p-1 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          <button
            type="button"
            onClick={() => updateActiveTab((tab) => ({ ...tab, cells: insertRowAt(tab.cells, contextMenu.row) }))}
            className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Insert Row Above
          </button>
          <button
            type="button"
            onClick={() => updateActiveTab((tab) => ({ ...tab, cells: deleteRowAt(tab.cells, contextMenu.row) }))}
            className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Delete Row
          </button>
          <button
            type="button"
            onClick={() => updateActiveTab((tab) => ({ ...tab, cells: insertColAt(tab.cells, contextMenu.col) }))}
            className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Insert Column Left
          </button>
          <button
            type="button"
            onClick={() => updateActiveTab((tab) => ({ ...tab, cells: deleteColAt(tab.cells, contextMenu.col) }))}
            className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Delete Column
          </button>
          <button
            type="button"
            onClick={() => updateCell(contextMenu.key, () => ({ raw: '' }))}
            className="block w-full rounded px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-slate-800"
          >
            Clear Cell
          </button>
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {tabs.map((tab: SheetTab) => {
            const isRenamingTab: boolean = renamingTabId === tab.id;
            const isDragTarget: boolean = dragOverTabId === tab.id && draggedTabId !== tab.id;
            const commitTabRename = (): void => {
              const trimmed: string = renameTabDraft.trim();
              setRenamingTabId(null);
              if (!trimmed || trimmed === tab.name) return;
              setSheet((prev: SheetDocument) => ({
                ...prev,
                tabs: tabs.map((t: SheetTab) => (t.id === tab.id ? { ...t, name: trimmed } : t)),
              }));
              markDirty();
            };
            return (
            <div
              key={tab.id}
              draggable={!isRenamingTab}
              onDragStart={(e: React.DragEvent<HTMLDivElement>) => {
                setDraggedTabId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', tab.id);
              }}
              onDragOver={(e: React.DragEvent<HTMLDivElement>) => {
                e.preventDefault();
                if (dragOverTabId !== tab.id) setDragOverTabId(tab.id);
              }}
              onDragLeave={() => {
                if (dragOverTabId === tab.id) setDragOverTabId(null);
              }}
              onDrop={(e: React.DragEvent<HTMLDivElement>) => {
                e.preventDefault();
                const sourceId: string = draggedTabId ?? e.dataTransfer.getData('text/plain');
                setDraggedTabId(null);
                setDragOverTabId(null);
                if (!sourceId || sourceId === tab.id) return;
                const reordered = reorderSheetTabs(tabs, sourceId, tab.id);
                if (reordered === tabs) return;
                setSheet((prev: SheetDocument) => ({
                  ...prev,
                  tabs: reordered,
                }));
                markDirty();
              }}
              onDragEnd={() => {
                setDraggedTabId(null);
                setDragOverTabId(null);
              }}
              className={`flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                isDragTarget ? 'ring-2 ring-blue-500 dark:ring-sky-400' : ''
              } ${
                tab.id === activeTab.id
                  ? 'bg-white text-blue-600 shadow-sm dark:bg-slate-800 dark:text-sky-400'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {isRenamingTab ? (
                <input
                  type="text"
                  aria-label="Rename sheet tab"
                  autoFocus
                  value={renameTabDraft}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRenameTabDraft(e.target.value)}
                  onBlur={commitTabRename}
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter') commitTabRename();
                    if (e.key === 'Escape') setRenamingTabId(null);
                  }}
                  className="w-24 rounded border border-blue-500 bg-white px-1 py-0.5 text-xs text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-white"
                />
              ) : (
                <button
                  type="button"
                  title="Double-click to rename · Drag to reorder"
                  onClick={() => setSheet((prev: SheetDocument) => ({ ...prev, activeTabId: tab.id }))}
                  onDoubleClick={() => {
                    setRenamingTabId(tab.id);
                    setRenameTabDraft(tab.name);
                  }}
                >
                  {tab.name}
                </button>
              )}
              {!isRenamingTab && (
                <button
                  type="button"
                  aria-label={`Actions for ${tab.name}`}
                  title={`Actions for ${tab.name}`}
                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setOpenTabMenu((cur) =>
                      cur?.tabId === tab.id
                        ? null
                        : {
                            tabId: tab.id,
                            left: rect.left,
                            bottom: Math.max(40, window.innerHeight - rect.top + 6),
                          },
                    );
                  }}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200/80 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                >
                  <MoreVertical className="h-3 w-3" />
                </button>
              )}
            </div>
            );
          })}
          <button
            type="button"
            onClick={() => {
              const newTab: SheetTab = {
                id: `tab-${Date.now()}`,
                name: `Sheet ${tabs.length + 1}`,
                rowCount: 40,
                colCount: 26,
                freezeHeader: false,
                colWidths: {},
                rowHeights: {},
                cells: {},
              };
              setSheet((prev: SheetDocument) => ({
                ...prev,
                tabs: [...tabs, newTab],
                activeTabId: newTab.id,
                cells: newTab.cells,
                rowCount: newTab.rowCount,
                colCount: newTab.colCount,
              }));
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Sheet
          </button>
        </div>

        <div className="flex items-center gap-4 text-[11px] font-medium text-slate-600 dark:text-slate-300">
          <span>Count: {rangeStats.count}</span>
          {rangeStats.numericCount > 0 && (
            <>
              <span>Sum: {Number(rangeStats.sum.toFixed(4))}</span>
              <span>Avg: {Number(rangeStats.avg.toFixed(4))}</span>
              <span>Min: {rangeStats.min}</span>
              <span>Max: {rangeStats.max}</span>
            </>
          )}
        </div>
      </footer>

      {openTabMenu && (() => {
        const targetTab: SheetTab | undefined = tabs.find(
          (t: SheetTab) => t.id === openTabMenu.tabId,
        );
        if (!targetTab) return null;
        return (
          <div
            role="menu"
            aria-label={`Sheet menu for ${targetTab.name}`}
            onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
            style={{ left: Math.max(8, openTabMenu.left), bottom: openTabMenu.bottom }}
            className="fixed z-50 w-36 rounded-lg border border-slate-200 bg-white p-1 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpenTabMenu(null);
                setRenamingTabId(targetTab.id);
                setRenameTabDraft(targetTab.name);
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename
            </button>
            {tabs.length > 1 && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenTabMenu(null);
                  const remaining = tabs.filter((t: SheetTab) => t.id !== targetTab.id);
                  const nextActive =
                    activeTab.id === targetTab.id
                      ? remaining[0]
                      : remaining.find((t: SheetTab) => t.id === activeTab.id) ?? remaining[0];
                  if (!nextActive) return;
                  setSheet((prev: SheetDocument) => ({
                    ...prev,
                    tabs: remaining,
                    activeTabId: nextActive.id,
                    cells: nextActive.cells,
                    rowCount: nextActive.rowCount,
                    colCount: nextActive.colCount,
                  }));
                  markDirty();
                }}
                className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}
          </div>
        );
      })()}
    </div>
  );
};
