import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import { findNoteCommand, NOTE_COMMANDS } from '../../engines/workspaceCommands';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Calendar,
  CheckSquare,
  Code,
  Copy,
  FileDown,
  Hash,
  Heading2,
  Italic,
  Link2,
  List,
  PanelLeft,
  Pin,
  Plus,
  Quote,
  Search,
  SplitSquareHorizontal,
  Trash2,
} from 'lucide-react';
import { FontPicker } from '../../components/FontPicker';
import { SaveIndicator } from '../../components/SaveIndicator';
import { markdownToHtml } from '../../engines/markdownEngine';
import { htmlToSimplePdf } from '../../engines/pdfEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { getFilemanApi } from '../../services/ipcClient';
import { type NoteEntry, type NoteVaultDocument } from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';

export interface NotesWorkspaceProps {
  readonly initialFilePath?: string | null;
}

function createInitialVault(): NoteVaultDocument {
  const firstId: string = `note-${Date.now()}`;
  return {
    id: `vault-${crypto.randomUUID()}`,
    title: 'Untitled Vault',
    notes: [
      {
        id: firstId,
        title: 'Untitled Note',
        content: '',
        tags: [],
        updatedAt: Date.now(),
      },
    ],
    activeNoteId: firstId,
    updatedAt: Date.now(),
  };
}

function toVaultFileName(doc: NoteVaultDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmnote.json`;
}

function extractTags(content: string): ReadonlyArray<string> {
  const matches = content.match(/#[A-Za-z0-9_-]+/g) ?? [];
  return Array.from(new Set(matches.map((t) => t.slice(1).toLowerCase())));
}

function extractWikiLinks(content: string): ReadonlyArray<string> {
  const links: string[] = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null = regex.exec(content);
  while (m) {
    if (m[1]) links.push(m[1].trim());
    m = regex.exec(content);
  }
  return Array.from(new Set(links));
}

export const NotesWorkspace: React.FC<NotesWorkspaceProps> = ({ initialFilePath = null }) => {
  const history: UseUndoRedoResult<NoteVaultDocument> = useUndoRedo(createInitialVault);
  const { value: vault, set: setVault, reset: resetDocument, updatePresent } = history;
  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toVaultFileName(vault),
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [fontFamily, setFontFamily] = useState<string>('Inter, -apple-system, BlinkMacSystemFont, sans-serif');
  const [showGraph, setShowGraph] = useState<boolean>(false);
  const [showTasks, setShowTasks] = useState<boolean>(false);
  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(() => window.innerWidth >= 768);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSave = useCallback(
    async (value: NoteVaultDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toVaultFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<NoteVaultDocument>({
    data: vault,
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
          if (typeof parsed === 'object' && parsed !== null && 'notes' in parsed) {
            resetDocument(parsed as NoteVaultDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse notes vault file.');
        }
      }
    })();
  }, [initialFilePath]);

  const activeNote: NoteEntry | undefined =
    vault.notes.find((n) => n.id === vault.activeNoteId) ?? vault.notes[0];

  const updateActiveNote = (updater: (n: NoteEntry) => NoteEntry): void => {
    if (!activeNote) return;
    setVault((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === activeNote.id ? updater(n) : n)),
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleNewNote = (customTitle?: string): void => {
    const newNote: NoteEntry = {
      id: `note-${Date.now()}`,
      title: customTitle ?? 'Untitled Note',
      content: '',
      tags: [],
      updatedAt: Date.now(),
    };
    setVault((prev) => ({
      ...prev,
      notes: [newNote, ...prev.notes],
      activeNoteId: newNote.id,
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleOpenOrCreateWikiLink = (targetTitle: string): void => {
    const existing = vault.notes.find(
      (n) => n.title.toLowerCase() === targetTitle.toLowerCase(),
    );
    if (existing) {
      updatePresent((prev: NoteVaultDocument): NoteVaultDocument => ({ ...prev, activeNoteId: existing.id }));
      return;
    }
    handleNewNote(targetTitle);
  };

  const backlinks: ReadonlyArray<NoteEntry> = useMemo(() => {
    if (!activeNote) return [];
    const targetLower: string = activeNote.title.toLowerCase();
    return vault.notes.filter(
      (n) =>
        n.id !== activeNote.id &&
        extractWikiLinks(n.content).some((l) => l.toLowerCase() === targetLower),
    );
  }, [vault.notes, activeNote]);

  const filteredNotes: ReadonlyArray<NoteEntry> = useMemo(() => {
    const q: string = searchQuery.trim().toLowerCase();
    const list = !q
      ? vault.notes
      : vault.notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            n.tags.some((t) => t.includes(q)),
        );
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [vault.notes, searchQuery]);

  const [command, setCommand] = useState<(NonNullable<ReturnType<typeof findNoteCommand>> & {
    readonly end: number; readonly noteId: string;
  }) | null>(null);
  const choices: typeof NOTE_COMMANDS = command && command.noteId === activeNote?.id
    ? NOTE_COMMANDS.filter((item: (typeof NOTE_COMMANDS)[number]): boolean => item.name.startsWith(command.query))
    : [];
  const applyCommand = (item: (typeof NOTE_COMMANDS)[number]): void => {
    if (!activeNote || !command || command.noteId !== activeNote.id) return;
    const content: string = activeNote.content.slice(0, command.start) + item.markdown + activeNote.content.slice(command.end);
    const caret: number = command.start + (item.name === 'code' ? 4 : item.markdown.length);
    updateActiveNote((note: NoteEntry): NoteEntry => ({ ...note, content, tags: extractTags(content), updatedAt: Date.now() }));
    setCommand(null);
    requestAnimationFrame((): void => {
      editorRef.current?.focus();
      editorRef.current?.setSelectionRange(caret, caret);
    });
  };
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const insertMarkdownSyntax = (prefix: string, suffix = ''): void => {
    if (!activeNote) return;
    const el = editorRef.current;
    const start = el?.selectionStart ?? activeNote.content.length;
    const end = el?.selectionEnd ?? activeNote.content.length;
    const selected = activeNote.content.slice(start, end);
    const nextContent =
      activeNote.content.slice(0, start) + prefix + selected + suffix + activeNote.content.slice(end);
    updateActiveNote((n) => ({
      ...n,
      content: nextContent,
      tags: extractTags(nextContent),
      updatedAt: Date.now(),
    }));
  };

  const wordStats = useMemo(() => {
    const text = activeNote?.content.trim() ?? '';
    const words = text ? text.split(/\s+/).length : 0;
    const chars = activeNote?.content.length ?? 0;
    const mins = Math.max(1, Math.ceil(words / 200));
    return { words, chars, mins };
  }, [activeNote]);

  const previewHtml: string = useMemo(
    () => (activeNote ? markdownToHtml(activeNote.content) : ''),
    [activeNote],
  );

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Toggle notes sidebar"
            aria-expanded={showLeftPanel}
            onClick={() => setShowLeftPanel((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <PanelLeft className="h-4 w-4" />
            <span>Notes</span>
          </button>
          <input
            type="text"
            aria-label="Vault Title"
            value={vault.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setVault((prev) => ({ ...prev, title: e.target.value }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <FontPicker compact value={fontFamily} onChange={setFontFamily} />
          <button
            type="button"
            onClick={() => handleOpenOrCreateWikiLink(new Date().toISOString().slice(0, 10))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
          >
            <Calendar className="h-3.5 w-3.5" />
            Daily Note
          </button>
          <button
            type="button"
            onClick={() => setShowGraph((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
              showGraph
                ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                : 'border-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700'
            }`}
          >
            Graph
          </button>
          <button
            type="button"
            onClick={() => setShowTasks((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
              showTasks
                ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-sky-300'
                : 'border-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700'
            }`}
          >
            Tasks
          </button>
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
            {([
              ['edit', 'Edit'],
              ['split', 'Split'],
              ['preview', 'Preview'],
            ] as const).map(([m, lbl]) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`rounded px-2 py-1 text-[11px] font-medium ${
                  viewMode === m ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          {activeNote && (
            <>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const saved = await getFilemanApi().saveExternalFileDialog(
                    `${activeNote.title || 'note'}.md`,
                    [{ name: 'Markdown', extensions: ['md'] }],
                    new TextEncoder().encode(`# ${activeNote.title}\n\n${activeNote.content}`),
                  );
                  setNotice(saved.ok ? `Exported Markdown to ${saved.value}` : saved.error.message);
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 dark:border-slate-700"
              >
                .md
              </button>
              <button
                type="button"
                onClick={async (): Promise<void> => {
                  const res = await htmlToSimplePdf(activeNote.title, previewHtml);
                  if (!res.ok) {
                    setNotice(res.error.message);
                    return;
                  }
                  const saved = await getFilemanApi().saveExternalFileDialog(
                    `${activeNote.title || 'note'}.pdf`,
                    [{ name: 'PDF', extensions: ['pdf'] }],
                    res.value,
                  );
                  setNotice(saved.ok ? `Exported PDF to ${saved.value}` : saved.error.message);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                <FileDown className="h-3.5 w-3.5" />
                PDF
              </button>
            </>
          )}
        </div>
      </header>

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        {showLeftPanel && (
        <aside className="absolute inset-y-0 left-0 z-30 md:static w-60 shrink-0 space-y-3 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
            <SidebarCloseButton panel="notes sidebar" onClose={(): void => setShowLeftPanel(false)} />
          <button
            type="button"
            onClick={() => handleNewNote()}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            New Note
          </button>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search notes & #tags…"
              value={searchQuery}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
          <div className="space-y-1">
            {filteredNotes.map((n) => (
              <div
                key={n.id}
                className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs ${
                  n.id === activeNote?.id
                    ? 'bg-blue-100 font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-sky-300'
                    : 'text-slate-700 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <button
                  type="button"
                  onClick={() => updatePresent((prev: NoteVaultDocument): NoteVaultDocument => ({ ...prev, activeNoteId: n.id }))}
                  className="flex-1 truncate text-left"
                >
                  {n.title || 'Untitled Note'}
                </button>
                {vault.notes.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Delete ${n.title}`}
                    onClick={() => {
                      setVault((prev) => {
                        const rest = prev.notes.filter((x) => x.id !== n.id);
                        return {
                          ...prev,
                          notes: rest,
                          activeNoteId: prev.activeNoteId === n.id ? (rest[0]?.id ?? '') : prev.activeNoteId,
                        };
                      });
                      markDirty();
                    }}
                    className="ml-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </aside>
        )}

        {activeNote && (
          <main className="flex flex-1 flex-col overflow-hidden bg-white dark:bg-slate-900">
            <div className="border-b border-slate-200 px-6 py-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-3">
                <input
                  type="text"
                  aria-label="Note Title"
                  value={activeNote.title}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const title: string = e.target.value;
                    updateActiveNote((n) => ({ ...n, title, updatedAt: Date.now() }));
                  }}
                  className="w-full bg-transparent text-xl font-bold text-slate-900 focus:outline-none dark:text-white"
                />
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={activeNote.pinned ? 'Unpin note' : 'Pin note'}
                    onClick={() => updateActiveNote((n) => ({ ...n, pinned: !n.pinned }))}
                    className={`rounded-md p-1.5 text-xs ${
                      activeNote.pinned
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Duplicate note"
                    onClick={() => {
                      const copyId = `note-${Date.now()}`;
                      const copy: NoteEntry = {
                        ...activeNote,
                        id: copyId,
                        title: `${activeNote.title} (Copy)`,
                        pinned: false,
                        updatedAt: Date.now(),
                      };
                      setVault((prev) => ({
                        ...prev,
                        notes: [copy, ...prev.notes],
                        activeNoteId: copyId,
                      }));
                      markDirty();
                    }}
                    className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-2 dark:border-slate-800">
                {(
                  [
                    { label: 'Bold', icon: <Bold className="h-3.5 w-3.5" />, p: '**', s: '**' },
                    { label: 'Italic', icon: <Italic className="h-3.5 w-3.5" />, p: '*', s: '*' },
                    { label: 'Heading 2', icon: <Heading2 className="h-3.5 w-3.5" />, p: '## ', s: '' },
                    { label: 'Bullet List', icon: <List className="h-3.5 w-3.5" />, p: '- ', s: '' },
                    { label: 'Task', icon: <CheckSquare className="h-3.5 w-3.5" />, p: '- [ ] ', s: '' },
                    { label: 'Quote', icon: <Quote className="h-3.5 w-3.5" />, p: '> ', s: '' },
                    { label: 'Code', icon: <Code className="h-3.5 w-3.5" />, p: '`', s: '`' },
                    { label: 'Wiki Link', icon: <Link2 className="h-3.5 w-3.5" />, p: '[[', s: ']]' },
                  ] as const
                ).map((tool) => (
                  <button
                    key={tool.label}
                    type="button"
                    title={tool.label}
                    aria-label={tool.label}
                    onClick={() => insertMarkdownSyntax(tool.p, tool.s)}
                    className="rounded p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    {tool.icon}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                {activeNote.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <Hash className="h-2.5 w-2.5" />
                    {tag}
                  </span>
                ))}
                {extractWikiLinks(activeNote.content).map((wl) => (
                  <button
                    key={wl}
                    type="button"
                    onClick={() => handleOpenOrCreateWikiLink(wl)}
                    className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-sky-300"
                  >
                    <Link2 className="h-2.5 w-2.5" />
                    [[{wl}]]
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-1 overflow-hidden">
              {(viewMode === 'edit' || viewMode === 'split') && (
                <div className="relative min-w-0 flex-1">
                <textarea
                  aria-label="Note content"
                  ref={editorRef}
                  onBlur={(): void => setCommand(null)}
                  onSelect={(e: React.SyntheticEvent<HTMLTextAreaElement>): void => {
                    if (e.currentTarget.selectionStart !== command?.end || e.currentTarget.selectionEnd !== command.end) setCommand(null);
                  }}
                  onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
                    if (e.key === 'Escape') setCommand(null);
                    const first: (typeof NOTE_COMMANDS)[number] | undefined = choices[0];
                    if ((e.key === 'Enter' || e.key === 'Tab') && first) {
                      e.preventDefault();
                      applyCommand(first);
                    }
                  }}
                  value={activeNote.content}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                    const content: string = e.target.value;
                    const match: ReturnType<typeof findNoteCommand> = findNoteCommand(content, e.target.selectionStart);
                    setCommand(match ? { ...match, end: e.target.selectionStart, noteId: activeNote.id } : null);
                    updateActiveNote((n) => ({
                      ...n,
                      content,
                      tags: extractTags(content),
                      updatedAt: Date.now(),
                    }));
                  }}
                  style={{ fontFamily }}
                  placeholder="Write Markdown, #tags, or [[Wiki Links]] directly here…"
                  className="h-full w-full resize-none border-r border-slate-200 bg-transparent p-6 text-sm leading-relaxed text-slate-800 focus:outline-none dark:border-slate-800 dark:text-slate-100"
                />
                {choices.length > 0 && (
                  <div aria-label="Slash commands" className="absolute inset-x-4 bottom-4 flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow dark:border-slate-700 dark:bg-slate-900">
                    {choices.map((item: (typeof NOTE_COMMANDS)[number]): React.JSX.Element => (
                      <button key={item.name} type="button" onMouseDown={(e: React.MouseEvent): void => e.preventDefault()} onClick={(): void => applyCommand(item)} className="rounded px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-800">
                        {item.label}
                      </button>
                    ))}
                  </div>
                )}
                </div>
              )}
              {(viewMode === 'preview' || viewMode === 'split') && (
                <div className="h-full flex-1 overflow-y-auto p-6">
                  <article
                    style={{ fontFamily }}
                    className="prose prose-sm max-w-none dark:prose-invert"
                    dangerouslySetInnerHTML={{ __html: previewHtml }}
                  />
                  {backlinks.length > 0 && (
                    <div className="mt-8 border-t border-slate-200 pt-4 dark:border-slate-800">
                      <div className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase text-slate-400">
                        <SplitSquareHorizontal className="h-3.5 w-3.5" />
                        Backlinks ({backlinks.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {backlinks.map((bl) => (
                          <button
                            key={bl.id}
                            type="button"
                            onClick={() => updatePresent((prev: NoteVaultDocument): NoteVaultDocument => ({ ...prev, activeNoteId: bl.id }))}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium hover:border-blue-400 dark:border-slate-700"
                          >
                            {bl.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            <footer className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-1.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <span>{wordStats.words} words · {wordStats.chars} chars · ~{wordStats.mins} min read</span>
              <span>{backlinks.length} backlinks · {activeNote.tags.length} tags</span>
            </footer>
          </main>
        )}

        {showGraph && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-6 backdrop-blur-xs" onClick={() => setShowGraph(false)}>
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Vault Knowledge Graph ({vault.notes.length} notes)</h3>
                <button type="button" onClick={() => setShowGraph(false)} className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">Close</button>
              </div>
              <svg viewBox="0 0 520 340" className="h-72 w-full rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
                {vault.notes.map((n, i) => {
                  const angle = (i / Math.max(1, vault.notes.length)) * Math.PI * 2;
                  const x1 = 260 + Math.cos(angle) * 115;
                  const y1 = 170 + Math.sin(angle) * 115;
                  return extractWikiLinks(n.content).map((target) => {
                    const targetIdx = vault.notes.findIndex((other) => other.title.toLowerCase() === target.toLowerCase());
                    if (targetIdx < 0) return null;
                    const tAngle = (targetIdx / Math.max(1, vault.notes.length)) * Math.PI * 2;
                    const x2 = 260 + Math.cos(tAngle) * 115;
                    const y2 = 170 + Math.sin(tAngle) * 115;
                    return <line key={`${n.id}-${targetIdx}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94A3B8" strokeWidth={1.5} />;
                  });
                })}
                {vault.notes.map((n, i) => {
                  const angle = (i / Math.max(1, vault.notes.length)) * Math.PI * 2;
                  const cx = 260 + Math.cos(angle) * 115;
                  const cy = 170 + Math.sin(angle) * 115;
                  const isAct = n.id === vault.activeNoteId;
                  return (
                    <g key={n.id} onClick={() => { updatePresent((p: NoteVaultDocument): NoteVaultDocument => ({ ...p, activeNoteId: n.id })); setShowGraph(false); }} className="cursor-pointer">
                      <circle cx={cx} cy={cy} r={isAct ? 14 : 10} fill={isAct ? '#2563EB' : '#64748B'} />
                      <text x={cx} y={cy + 24} textAnchor="middle" fontSize="10" fill="currentColor" className="fill-slate-700 dark:fill-slate-200">{n.title.slice(0, 18)}</text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        )}

        {showTasks && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-6 backdrop-blur-xs" onClick={() => setShowTasks(false)}>
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">All Vault Tasks</h3>
                <button type="button" onClick={() => setShowTasks(false)} className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">Close</button>
              </div>
              <div className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
                {vault.notes.flatMap((n) =>
                  n.content
                    .split('\n')
                    .filter((l) => /^\s*-\s*\[[ xX]\]\s+/.test(l))
                    .map((line, idx) => (
                      <div key={`${n.id}-${idx}`} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-800">
                        <span className="truncate text-slate-800 dark:text-slate-200">{line.trim()}</span>
                        <button type="button" onClick={() => { updatePresent((p: NoteVaultDocument): NoteVaultDocument => ({ ...p, activeNoteId: n.id })); setShowTasks(false); }} className="ml-2 shrink-0 text-[11px] font-medium text-blue-600 dark:text-sky-400">{n.title}</button>
                      </div>
                    )),
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
