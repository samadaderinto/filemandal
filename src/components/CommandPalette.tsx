import React, { useMemo, useState } from 'react';
import { Command, Search } from 'lucide-react';
import { type WorkspaceSection } from '../shared/stateMachines';

export interface CommandPaletteAction {
  readonly id: string;
  readonly label: string;
  readonly category: string;
  readonly onSelect: () => void;
}

export interface CommandPaletteProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onNavigate: (section: WorkspaceSection) => void;
  readonly onToggleTheme: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onToggleTheme,
}) => {
  const [query, setQuery] = useState<string>('');

  const actions: ReadonlyArray<CommandPaletteAction> = useMemo(
    () => [
      { id: 'nav-home', label: 'Go to Home & Library', category: 'Navigate', onSelect: () => onNavigate('home') },
      { id: 'nav-docs', label: 'Open Docs (Word Processor)', category: 'Navigate', onSelect: () => onNavigate('docs') },
      { id: 'nav-sheets', label: 'Open Sheets (Spreadsheets)', category: 'Navigate', onSelect: () => onNavigate('sheets') },
      { id: 'nav-slides', label: 'Open Slides (Presentations)', category: 'Navigate', onSelect: () => onNavigate('slides') },
      { id: 'nav-whiteboard', label: 'Open Whiteboard (Excalidraw)', category: 'Navigate', onSelect: () => onNavigate('whiteboard') },
      { id: 'nav-notes', label: 'Open Notes Vault (Markdown)', category: 'Navigate', onSelect: () => onNavigate('notes') },
      { id: 'nav-kanban', label: 'Open Kanban & Tasks', category: 'Navigate', onSelect: () => onNavigate('kanban') },
      { id: 'nav-diagrams', label: 'Open Diagrams Studio (SVG)', category: 'Navigate', onSelect: () => onNavigate('diagrams') },
      { id: 'nav-calendar', label: 'Open Calendar & Planner', category: 'Navigate', onSelect: () => onNavigate('calendar') },
      { id: 'nav-pdf', label: 'Open PDF Studio', category: 'Navigate', onSelect: () => onNavigate('pdf') },
      { id: 'nav-reader', label: 'Open Ebook & PDF Reader', category: 'Navigate', onSelect: () => onNavigate('reader') },
      { id: 'nav-converter', label: 'Open Format Converter & Image Studio', category: 'Navigate', onSelect: () => onNavigate('converter') },
      { id: 'nav-organizer', label: 'Open Auto-Organizer Daemon', category: 'Navigate', onSelect: () => onNavigate('organizer') },
      { id: 'toggle-theme', label: 'Toggle Light / Dark Mode', category: 'Appearance', onSelect: onToggleTheme },
    ],
    [onNavigate, onToggleTheme],
  );

  const filtered: ReadonlyArray<CommandPaletteAction> = useMemo(() => {
    const q: string = query.trim().toLowerCase();
    if (q.length === 0) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.category.toLowerCase().includes(q),
    );
  }, [actions, query]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-label="Command Palette"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 pt-24 backdrop-blur-xs"
    >
      <div
        onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            placeholder="Jump to workspace or action…"
            value={query}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
            onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && filtered[0]) {
                filtered[0].onSelect();
                onClose();
              }
            }}
            className="flex-1 bg-transparent text-sm text-slate-900 focus:outline-none dark:text-white"
          />
          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800">
            <Command className="h-2.5 w-2.5" />K
          </span>
        </div>

        <ul className="max-h-72 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-slate-400">
              No matching commands.
            </li>
          ) : (
            filtered.map((action) => (
              <li key={action.id}>
                <button
                  type="button"
                  onClick={() => {
                    action.onSelect();
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-blue-50 dark:hover:bg-slate-800"
                >
                  <span className="font-medium text-slate-800 dark:text-slate-100">
                    {action.label}
                  </span>
                  <span className="text-[10px] uppercase tracking-wider text-slate-400">
                    {action.category}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
};
