import { type KanbanCard, type KanbanPriority } from '../shared/models';

export type CardSort = 'title' | 'priority' | 'due';
const PRIORITY: Readonly<Record<KanbanPriority, number>> = { high: 0, medium: 1, low: 2 };

export function sortKanbanCards(cards: readonly KanbanCard[], order: CardSort): KanbanCard[] {
  return [...cards].sort((a: KanbanCard, b: KanbanCard): number => {
    if (order === 'priority') return PRIORITY[a.priority] - PRIORITY[b.priority];
    if (order === 'due') return (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99');
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
  });
}

interface NoteCommand {
  readonly name: string;
  readonly label: string;
  readonly markdown: string;
}

export const NOTE_COMMANDS: readonly NoteCommand[] = [
  { name: 'heading', label: 'Heading', markdown: '## ' },
  { name: 'bullet', label: 'Bulleted list', markdown: '- ' },
  { name: 'task', label: 'Task', markdown: '- [ ] ' },
  { name: 'quote', label: 'Quote', markdown: '> ' },
  { name: 'code', label: 'Code block', markdown: '```\n\n```' },
  { name: 'divider', label: 'Divider', markdown: '---\n' },
];

export function findNoteCommand(text: string, caret: number): { readonly start: number; readonly query: string } | null {
  const match: RegExpMatchArray | null = text.slice(0, caret).match(/(?:^|\n)[ \t]*\/([a-z]*)$/i);
  if (!match || match[1] === undefined) return null;
  return { start: caret - match[1].length - 1, query: match[1].toLowerCase() };
}

export type TextOperation = 'upper' | 'lower' | 'trim' | 'sort' | 'dedupe';

export function transformText(text: string, operation: TextOperation): string {
  if (operation === 'upper') return text.toUpperCase();
  if (operation === 'lower') return text.toLowerCase();
  if (operation === 'trim') return text.trim();
  const lines: string[] = text.split(/\r\n|\n|\r/);
  const newline: string = text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const trailing: string = /[\r\n]$/.test(text) ? lines.pop() ?? '' : '';
  const output: string[] = operation === 'sort'
    ? lines.sort((a: string, b: string): number => a.localeCompare(b))
    : [...new Set(lines)];
  return output.join(newline) + (/[\r\n]$/.test(text) ? newline + trailing : '');
}
