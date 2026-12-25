import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { sortKanbanCards, type CardSort } from '../../engines/workspaceCommands';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckSquare, FileDown, GripVertical, Plus, Search, Trash2 } from 'lucide-react';
import { SaveIndicator } from '../../components/SaveIndicator';
import { useAutoSave } from '../../hooks/useAutoSave';
import { getFilemanApi } from '../../services/ipcClient';
import {
  type KanbanBoardDocument,
  type KanbanCard,
  type KanbanColumn,
  type KanbanPriority,
} from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';

export interface KanbanWorkspaceProps {
  readonly initialFilePath?: string | null;
}

function createInitialKanban(): KanbanBoardDocument {
  return {
    id: `kanban-${crypto.randomUUID()}`,
    title: 'Untitled Board',
    columns: [
      { id: 'col-todo', title: 'To Do', cards: [] },
      { id: 'col-doing', title: 'In Progress', cards: [] },
      { id: 'col-done', title: 'Done', cards: [] },
    ],
    updatedAt: Date.now(),
  };
}

function toKanbanFileName(doc: KanbanBoardDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmkanban.json`;
}

export const KanbanWorkspace: React.FC<KanbanWorkspaceProps> = ({ initialFilePath = null }) => {
  const history: UseUndoRedoResult<KanbanBoardDocument> = useUndoRedo(createInitialKanban);
  const { value: board, set: setBoard, reset: resetDocument } = history;
  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toKanbanFileName(board),
  );
  const [dragInfo, setDragInfo] = useState<{ readonly fromColId: string; readonly cardId: string } | null>(
    null,
  );
  const [dragColId, setDragColId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | KanbanPriority>('all');

  const boardStats = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    let total = 0;
    let overdue = 0;
    for (const col of board.columns) {
      total += col.cards.length;
      for (const c of col.cards) {
        if (c.dueDate && c.dueDate < todayIso) overdue += 1;
      }
    }
    return { total, overdue };
  }, [board.columns]);

  const handleSave = useCallback(
    async (value: KanbanBoardDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toKanbanFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<KanbanBoardDocument>({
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
          if (typeof parsed === 'object' && parsed !== null && 'columns' in parsed) {
            resetDocument(parsed as KanbanBoardDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse Kanban board file.');
        }
      }
    })();
  }, [initialFilePath]);

  const handleAddCard = (colId: string): void => {
    const card: KanbanCard = {
      id: `card-${Date.now()}`,
      title: '',
      description: '',
      priority: 'medium',
    };
    setBoard((prev) => ({
      ...prev,
      columns: prev.columns.map((c) =>
        c.id === colId ? { ...c, cards: [...c.cards, card] } : c,
      ),
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleUpdateCard = (
    colId: string,
    cardId: string,
    updater: (card: KanbanCard) => KanbanCard,
  ): void => {
    setBoard((prev) => ({
      ...prev,
      columns: prev.columns.map((c) =>
        c.id === colId
          ? { ...c, cards: c.cards.map((card) => (card.id === cardId ? updater(card) : card)) }
          : c,
      ),
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleDropOnColumn = (targetColId: string): void => {
    if (dragColId) {
      const fromId = dragColId;
      setDragColId(null);
      if (fromId === targetColId) return;
      setBoard((prev) => {
        const fromIdx = prev.columns.findIndex((c) => c.id === fromId);
        const toIdx = prev.columns.findIndex((c) => c.id === targetColId);
        if (fromIdx < 0 || toIdx < 0) return prev;
        const next = [...prev.columns];
        const [moved] = next.splice(fromIdx, 1);
        if (!moved) return prev;
        next.splice(toIdx, 0, moved);
        return { ...prev, columns: next, updatedAt: Date.now() };
      });
      markDirty();
      return;
    }
    if (!dragInfo) return;
    const { fromColId, cardId } = dragInfo;
    setDragInfo(null);
    if (fromColId === targetColId) return;
    const sourceCol = board.columns.find((c) => c.id === fromColId);
    const movingCard = sourceCol?.cards.find((c) => c.id === cardId);
    if (!movingCard) return;
    setBoard((prev) => ({
      ...prev,
      columns: prev.columns.map((col) => {
        if (col.id === fromColId) {
          return { ...col, cards: col.cards.filter((c) => c.id !== cardId) };
        }
        if (col.id === targetColId) {
          return { ...col, cards: [...col.cards, movingCard] };
        }
        return col;
      }),
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleExportCsv = async (): Promise<void> => {
    const lines: string[] = ['Column,Title,Priority,DueDate,Description'];
    for (const col of board.columns) {
      for (const card of col.cards) {
        const esc = (s: string): string => `"${s.replace(/"/g, '""')}"`;
        lines.push(
          [esc(col.title), esc(card.title), esc(card.priority), esc(card.dueDate ?? ''), esc(card.description)].join(','),
        );
      }
    }
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${board.title || 'kanban'}.csv`,
      [{ name: 'CSV', extensions: ['csv'] }],
      new TextEncoder().encode(lines.join('\n')),
    );
    setNotice(saved.ok ? `Exported CSV to ${saved.value}` : saved.error.message);
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <input
            type="text"
            aria-label="Kanban Board Title"
            value={board.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setBoard((prev) => ({ ...prev, title: e.target.value }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <SaveIndicator state={saveState} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search cards…"
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white py-1 pl-8 pr-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <select
            aria-label="Filter priority"
            value={priorityFilter}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
              setPriorityFilter(e.target.value as 'all' | KanbanPriority)
            }
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">All Priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {boardStats.total} cards{boardStats.overdue > 0 ? ` · ${boardStats.overdue} overdue` : ''}
          </span>
          <select
            aria-label="Board Template"
            value=""
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
              const tpl = e.target.value;
              if (!tpl) return;
              const now = Date.now();
              const colsByTpl: Record<string, KanbanColumn[]> = {
                sprint: [
                  { id: `col-${now}-1`, title: 'Backlog', cards: [] },
                  { id: `col-${now}-2`, title: 'In Progress', wipLimit: 3, cards: [] },
                  { id: `col-${now}-3`, title: 'Review', wipLimit: 2, cards: [] },
                  { id: `col-${now}-4`, title: 'Done', cards: [] },
                ],
                gtd: [
                  { id: `col-${now}-1`, title: 'Inbox', cards: [] },
                  { id: `col-${now}-2`, title: 'Next Actions', cards: [] },
                  { id: `col-${now}-3`, title: 'Waiting For', cards: [] },
                  { id: `col-${now}-4`, title: 'Someday', cards: [] },
                ],
                bugs: [
                  { id: `col-${now}-1`, title: 'Reported', cards: [] },
                  { id: `col-${now}-2`, title: 'Triaged', cards: [] },
                  { id: `col-${now}-3`, title: 'Fixing', cards: [] },
                  { id: `col-${now}-4`, title: 'Verified', cards: [] },
                ],
              };
              const nextCols = colsByTpl[tpl];
              if (nextCols) {
                setBoard((prev) => ({ ...prev, columns: nextCols }));
                markDirty();
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="">Templates…</option>
            <option value="sprint">Sprint Board</option>
            <option value="gtd">GTD Workflow</option>
            <option value="bugs">Bug Triage</option>
          </select>
          <button
            type="button"
            onClick={() => {
              const newCol: KanbanColumn = {
                id: `col-${Date.now()}`,
                title: `Column ${board.columns.length + 1}`,
                cards: [],
              };
              setBoard((prev) => ({ ...prev, columns: [...prev.columns, newCol] }));
              markDirty();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Column
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </header>

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div className="flex flex-1 gap-4 overflow-x-auto bg-slate-100 p-6 dark:bg-slate-950">
        {board.columns.map((col, colIdx) => {
          const visibleCards = col.cards.filter((c) => {
            if (priorityFilter !== 'all' && c.priority !== priorityFilter) return false;
            const q = searchQuery.trim().toLowerCase();
            if (!q) return true;
            return (
              c.title.toLowerCase().includes(q) ||
              c.description.toLowerCase().includes(q) ||
              (c.tag ?? '').toLowerCase().includes(q)
            );
          });
          const overWip = typeof col.wipLimit === 'number' && col.wipLimit > 0 && col.cards.length > col.wipLimit;
          return (
          <div
            key={col.id}
            onDragOver={(e: React.DragEvent<HTMLDivElement>) => e.preventDefault()}
            onDrop={() => handleDropOnColumn(col.id)}
            className="flex w-80 shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <div
              draggable
              onDragStart={() => {
                setDragInfo(null);
                setDragColId(col.id);
              }}
              onDragEnd={() => setDragColId(null)}
              className="mb-3 flex cursor-grab items-center justify-between gap-1.5"
            >
              <GripVertical className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                type="text"
                value={col.title}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const title: string = e.target.value;
                  setBoard((prev) => ({
                    ...prev,
                    columns: prev.columns.map((c) => (c.id === col.id ? { ...c, title } : c)),
                  }));
                  markDirty();
                }}
                className="min-w-0 flex-1 rounded bg-transparent px-1.5 py-0.5 text-sm font-bold text-slate-800 focus:bg-white focus:outline-none dark:text-white dark:focus:bg-slate-800"
              />
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  overWip
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {col.cards.length}
                {typeof col.wipLimit === 'number' && col.wipLimit > 0 ? `/${col.wipLimit}` : ''}
              </span>
              <select
                aria-label={`Sort cards in ${col.title}`}
                value=""
                onChange={(e: React.ChangeEvent<HTMLSelectElement>): void => {
                  const order: string = e.target.value;
                  if (order !== 'title' && order !== 'priority' && order !== 'due') return;
                  setBoard((previous: KanbanBoardDocument): KanbanBoardDocument => ({
                    ...previous,
                    columns: previous.columns.map((column: KanbanColumn): KanbanColumn =>
                      column.id === col.id ? { ...column, cards: sortKanbanCards(column.cards, order satisfies CardSort) } : column,
                    ),
                  }));
                  markDirty();
                }}
                className="w-14 rounded border border-slate-200 bg-white text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="" disabled>Sort</option>
                <option value="title">Title</option>
                <option value="priority">Priority</option>
                <option value="due">Due date</option>
              </select>
              {colIdx > 0 && (
                <button
                  type="button"
                  aria-label={`Move ${col.title} left`}
                  onClick={() => {
                    setBoard((prev) => {
                      const next = [...prev.columns];
                      const prevCol = next[colIdx - 1];
                      const curCol = next[colIdx];
                      if (!prevCol || !curCol) return prev;
                      next[colIdx - 1] = curCol;
                      next[colIdx] = prevCol;
                      return { ...prev, columns: next };
                    });
                    markDirty();
                  }}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
              )}
              {colIdx < board.columns.length - 1 && (
                <button
                  type="button"
                  aria-label={`Move ${col.title} right`}
                  onClick={() => {
                    setBoard((prev) => {
                      const next = [...prev.columns];
                      const nextCol = next[colIdx + 1];
                      const curCol = next[colIdx];
                      if (!nextCol || !curCol) return prev;
                      next[colIdx + 1] = curCol;
                      next[colIdx] = nextCol;
                      return { ...prev, columns: next };
                    });
                    markDirty();
                  }}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              {board.columns.length > 1 && (
                <button
                  type="button"
                  aria-label={`Delete ${col.title}`}
                  onClick={() => {
                    setBoard((prev) => ({
                      ...prev,
                      columns: prev.columns.filter((c) => c.id !== col.id),
                    }));
                    markDirty();
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto">
              {visibleCards.map((card) => {
                const checklist = card.checklist ?? [];
                const doneCount = checklist.filter((item) => item.done).length;
                return (
                <div
                  key={card.id}
                  draggable
                  onDragStart={() => setDragInfo({ fromColId: col.id, cardId: card.id })}
                  className="cursor-grab space-y-2 rounded-lg border border-slate-200 bg-white p-3 shadow-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <div className="flex items-start justify-between gap-2">
                    <input
                      type="text"
                      autoFocus={card.title === ''}
                      placeholder="Task title…"
                      value={card.title}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        handleUpdateCard(col.id, card.id, (c) => ({ ...c, title: e.target.value }))
                      }
                      className="flex-1 bg-transparent text-xs font-semibold text-slate-900 focus:outline-none dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setBoard((prev) => ({
                          ...prev,
                          columns: prev.columns.map((c) =>
                            c.id === col.id
                              ? { ...c, cards: c.cards.filter((item) => item.id !== card.id) }
                              : c,
                          ),
                        }));
                        markDirty();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Details…"
                    value={card.description}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                      handleUpdateCard(col.id, card.id, (c) => ({
                        ...c,
                        description: e.target.value,
                      }))
                    }
                    className="w-full resize-none bg-transparent text-[11px] text-slate-600 focus:outline-none dark:text-slate-300"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <select
                      value={card.priority}
                      onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        handleUpdateCard(col.id, card.id, (c) => ({
                          ...c,
                          priority: e.target.value as KanbanPriority,
                        }))
                      }
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        card.priority === 'high'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          : card.priority === 'medium'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      }`}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Label…"
                      value={card.tag ?? ''}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        handleUpdateCard(col.id, card.id, (c) => ({ ...c, tag: e.target.value }))
                      }
                      className="w-16 rounded border border-slate-200 bg-transparent px-1.5 py-0.5 text-[10px] text-slate-600 focus:outline-none dark:border-slate-700 dark:text-slate-300"
                    />
                    <input
                      type="date"
                      value={card.dueDate ?? ''}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        handleUpdateCard(col.id, card.id, (c) => ({
                          ...c,
                          dueDate: e.target.value,
                        }))
                      }
                      className="rounded border border-slate-200 bg-transparent px-1 py-0.5 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-300"
                    />
                  </div>
                  {checklist.length > 0 && (
                    <div className="space-y-1 border-t border-slate-100 pt-1.5 dark:border-slate-700">
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <CheckSquare className="h-3 w-3" />
                          {doneCount}/{checklist.length}
                        </span>
                      </div>
                      {checklist.map((item) => (
                        <div key={item.id} className="flex items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={item.done}
                            onChange={() =>
                              handleUpdateCard(col.id, card.id, (c) => ({
                                ...c,
                                checklist: (c.checklist ?? []).map((sub) =>
                                  sub.id === item.id ? { ...sub, done: !sub.done } : sub,
                                ),
                              }))
                            }
                          />
                          <input
                            type="text"
                            value={item.text}
                            placeholder="Subtask…"
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                              handleUpdateCard(col.id, card.id, (c) => ({
                                ...c,
                                checklist: (c.checklist ?? []).map((sub) =>
                                  sub.id === item.id ? { ...sub, text: e.target.value } : sub,
                                ),
                              }))
                            }
                            className={`flex-1 bg-transparent focus:outline-none ${
                              item.done
                                ? 'text-slate-400 line-through'
                                : 'text-slate-700 dark:text-slate-200'
                            }`}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateCard(col.id, card.id, (c) => ({
                        ...c,
                        checklist: [
                          ...(c.checklist ?? []),
                          { id: `sub-${Date.now()}`, text: '', done: false },
                        ],
                      }))
                    }
                    className="text-[10px] font-medium text-blue-600 hover:underline dark:text-sky-400"
                  >
                    + Add subtask
                  </button>
                </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => handleAddCard(col.id)}
              className="mt-3 flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-1.5 text-xs font-medium text-slate-600 hover:border-blue-400 hover:text-blue-600 dark:border-slate-700 dark:text-slate-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Card
            </button>
          </div>
          );
        })}
      </div>
    </div>
  );
};
