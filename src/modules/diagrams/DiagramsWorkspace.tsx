import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, FileDown, GitBranch, Image as ImageIcon, Moon, PanelLeft, Sun, ZoomIn, ZoomOut } from 'lucide-react';
import { SaveIndicator } from '../../components/SaveIndicator';
import { getFlowDirection, renderDiagramToSvg, setFlowDirection } from '../../engines/diagramEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { getFilemanApi } from '../../services/ipcClient';
import { type DiagramDocument, type DiagramKind } from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';

export interface DiagramsWorkspaceProps {
  readonly initialFilePath?: string | null;
}

function createInitialDiagram(): DiagramDocument {
  return {
    id: `diagram-${crypto.randomUUID()}`,
    title: 'Untitled Diagram',
    kind: 'flowchart',
    code: '',
    updatedAt: Date.now(),
  };
}

function toDiagramFileName(doc: DiagramDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmdiagram.json`;
}

const SNIPPETS: Readonly<Record<DiagramKind, ReadonlyArray<{ readonly label: string; readonly code: string }>>> = {
  flowchart: [
    { label: '+ Process', code: 'StepA[Step A] -> StepB[Step B]' },
    { label: '+ Decision', code: 'Check{Valid?} ->|Yes| Ok(Done)\nCheck{Valid?} ->|No| Err[Retry]' },
  ],
  sequence: [
    { label: '+ Message', code: 'Client -> API: Request' },
    { label: '+ Response', code: 'API -> Client: 200 OK' },
  ],
  erd: [
    { label: '+ Entity', code: 'User { id, email, name }' },
    { label: '+ Relation', code: 'User ||--o{ Order : places' },
  ],
  mindmap: [
    { label: '+ Branch', code: 'Root Topic\n  Branch 1\n    Leaf A\n  Branch 2' },
  ],
  gantt: [
    { label: '+ Task', code: 'Design : 0, 4\nBuild : 3, 5\nTest : 7, 3' },
  ],
  class: [
    { label: '+ Class', code: 'class User { id; email; login() }\nUser -> Document : owns' },
  ],
  state: [
    { label: '+ State', code: 'Idle -> Running : start\nRunning -> Done : finish' },
  ],
};

export const DiagramsWorkspace: React.FC<DiagramsWorkspaceProps> = ({ initialFilePath = null }) => {
  const history: UseUndoRedoResult<DiagramDocument> = useUndoRedo(createInitialDiagram);
  const { value: diagram, set: setDiagram, reset: resetDocument } = history;
  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toDiagramFileName(diagram),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(() => window.innerWidth >= 768);
  const [svgTheme, setSvgTheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );

  const handleSave = useCallback(
    async (value: DiagramDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toDiagramFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<DiagramDocument>({
    data: diagram,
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
          if (typeof parsed === 'object' && parsed !== null && 'code' in parsed) {
            resetDocument(parsed as DiagramDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse diagram file.');
        }
      }
    })();
  }, [initialFilePath]);

  const svgMarkup: string = useMemo(
    () => renderDiagramToSvg(diagram.kind, diagram.code, svgTheme),
    [diagram.kind, diagram.code, svgTheme],
  );

  const appendSnippet = (snippetCode: string): void => {
    setDiagram((prev) => ({
      ...prev,
      code: prev.code.trim().length > 0 ? `${prev.code.trimEnd()}\n${snippetCode}` : snippetCode,
    }));
    markDirty();
  };

  const handleExportPng = async (): Promise<void> => {
    const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onerror = (): void => {
      URL.revokeObjectURL(url);
      setNotice('Failed to render diagram SVG to PNG.');
    };
    img.onload = async (): Promise<void> => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width * 2;
      canvas.height = img.height * 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (pngBlob) {
          const bytes = new Uint8Array(await pngBlob.arrayBuffer());
          const saved = await getFilemanApi().saveExternalFileDialog(
            `${diagram.title || 'diagram'}.png`,
            [{ name: 'PNG Image', extensions: ['png'] }],
            bytes,
          );
          setNotice(saved.ok ? `Exported PNG to ${saved.value}` : saved.error.message);
        }
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = (): void => {
      URL.revokeObjectURL(url);
      setNotice('Could not rasterize SVG to PNG.');
    };
    img.src = url;
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Toggle syntax sidebar"
            aria-expanded={showLeftPanel}
            onClick={() => setShowLeftPanel((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <PanelLeft className="h-4 w-4" />
            <span>Syntax</span>
          </button>
          <input
            type="text"
            aria-label="Diagram Title"
            value={diagram.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setDiagram((prev) => ({ ...prev, title: e.target.value }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
            {([
              ['flowchart', 'Flowchart'],
              ['sequence', 'Sequence'],
              ['erd', 'ERD'],
              ['mindmap', 'Mindmap'],
              ['gantt', 'Gantt'],
              ['class', 'Class'],
              ['state', 'State'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setDiagram((prev) => ({ ...prev, kind: k as DiagramKind }));
                  markDirty();
                }}
                className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                  diagram.kind === k ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {diagram.kind === 'flowchart' && (
            <select
              aria-label="Flowchart direction"
              value={getFlowDirection(diagram.code)}
              onChange={(event: React.ChangeEvent<HTMLSelectElement>): void => {
                const direction: string = event.target.value;
                if (direction !== 'LR' && direction !== 'TD') return;
                setDiagram((previous: DiagramDocument): DiagramDocument => ({ ...previous, code: setFlowDirection(previous.code, direction) }));
                markDirty();
              }}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="TD">Top to bottom (TD)</option>
              <option value="LR">Left to right (LR)</option>
            </select>
          )}

          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-1.5 py-0.5 dark:border-slate-700">
            <button
              type="button"
              aria-label="Zoom out diagram"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-1 text-[11px] font-medium text-slate-600 dark:text-slate-300"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="Zoom in diagram"
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
              className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSvgTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {svgTheme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {svgTheme === 'dark' ? 'Light Canvas' : 'Dark Canvas'}
          </button>

          <button
            type="button"
            onClick={async (): Promise<void> => {
              await navigator.clipboard?.writeText(svgMarkup);
              setNotice('SVG markup copied to clipboard.');
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy SVG
          </button>

          <button
            type="button"
            onClick={() => void handleExportPng()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            PNG
          </button>

          <button
            type="button"
            onClick={async (): Promise<void> => {
              const saved = await getFilemanApi().saveExternalFileDialog(
                `${diagram.title || 'diagram'}.svg`,
                [{ name: 'SVG', extensions: ['svg'] }],
                new TextEncoder().encode(svgMarkup),
              );
              setNotice(saved.ok ? `Exported SVG to ${saved.value}` : saved.error.message);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            Export SVG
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
        <div className="absolute inset-y-0 left-0 z-30 md:static flex max-w-full w-96 shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
            <SidebarCloseButton panel="syntax sidebar" onClose={(): void => setShowLeftPanel(false)} />
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2 text-xs font-semibold text-slate-500 uppercase dark:border-slate-800 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <GitBranch className="h-3.5 w-3.5" />
              Diagram Syntax ({diagram.kind})
            </span>
            <button
              type="button"
              onClick={() => {
                const sample = SNIPPETS[diagram.kind]?.[0]?.code ?? '';
                if (sample) {
                  setDiagram((prev) => ({ ...prev, code: sample }));
                  markDirty();
                }
              }}
              className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium normal-case text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              Load Example
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
            {SNIPPETS[diagram.kind].map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => appendSnippet(s.code)}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {s.label}
              </button>
            ))}
          </div>
          <textarea
            value={diagram.code}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
              const code: string = e.target.value;
              setDiagram((prev) => ({ ...prev, code }));
              markDirty();
            }}
            placeholder={
              diagram.kind === 'sequence'
                ? 'Client -> API: POST /login\nAPI -> DB: Query user'
                : diagram.kind === 'erd'
                  ? 'User { id, email, name }\nUser ||--o{ Order : places'
                  : diagram.kind === 'mindmap'
                    ? 'Project\n  Design\n    Wireframes\n  Engineering'
                    : 'A[Start] -> B{Valid?}\nB ->|Yes| C(Done)\nB ->|No| D[Retry]'
            }
            className="flex-1 resize-none bg-transparent p-4 font-mono text-xs leading-relaxed text-slate-800 focus:outline-none dark:text-slate-100"
          />
        </div>
        )}

        <main className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-6 dark:bg-slate-950">
          <div
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
            className="overflow-auto rounded-xl border border-slate-200 bg-white p-4 shadow-md transition-transform dark:border-slate-700 dark:bg-slate-900"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        </main>
      </div>
    </div>
  );
};
