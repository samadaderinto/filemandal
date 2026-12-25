import { removeDuplicateSheetRows } from '../src/engines/sheetsEngine';
import { describe, expect, it } from 'vitest';
import { findNoteCommand, sortKanbanCards, transformText } from '../src/engines/workspaceCommands';
import { calendarOccurrences, eventsToIcs, occursOn, parseIcsToEvents } from '../src/engines/calendarEngine';
import { renderDiagramToSvg, setFlowDirection } from '../src/engines/diagramEngine';
import { type CalendarEventItem, type KanbanCard } from '../src/shared/models';

describe('Workspace commands and engines', (): void => {
  it('detects a command at the caret and leaves inline slashes alone', (): void => {
    expect(findNoteCommand('Note\n  /Ta more', 10)).toEqual({ start: 7, query: 'ta' });
    expect(findNoteCommand('text /task', 10)).toBeNull();
  });

  it('sorts cards by priority and puts undated cards last without changing the source', (): void => {
    const cards: readonly KanbanCard[] = [
      { id: 'a', title: 'Task 10', description: '', priority: 'low' },
      { id: 'b', title: 'Task 2', description: '', priority: 'high', dueDate: '2026-12-02' },
    ];
    expect(sortKanbanCards(cards, 'priority').map((card: KanbanCard): string => card.id)).toEqual(['b', 'a']);
    expect(sortKanbanCards(cards, 'due').map((card: KanbanCard): string => card.id)).toEqual(['b', 'a']);
    expect(sortKanbanCards(cards, 'title').map((card: KanbanCard): string => card.id)).toEqual(['b', 'a']);
    expect(cards[0]?.id).toBe('a');
  });

  it('preserves CRLF and trailing line breaks while removing duplicates', (): void => {
    expect(transformText('Beta\r\nAlpha\r\nBeta\r\n', 'dedupe')).toBe('Beta\r\nAlpha\r\n');
    expect(transformText('beta\nalpha\n', 'sort')).toBe('alpha\nbeta\n');
    expect(transformText(' É ', 'lower')).toBe(' é ');
  });

  it('renders chained edges horizontally or vertically with visible arrowheads', (): void => {
    const source: string = 'graph TD\nA[Start] --> B{Ready?} -->|Yes| C[Done]';
    const left: string = renderDiagramToSvg('flowchart', setFlowDirection(source, 'LR'), 'dark');
    const top: string = renderDiagramToSvg('flowchart', source);
    expect(left).toContain('x1="220" y1="78" x2="290" y2="78"');
    expect(top).toContain('x1="140" y1="106" x2="140" y2="162"');
    expect(left).toContain('fill="#0F172A"');
    expect(left).toContain('>Done</text>');
    expect(left.match(/marker-end=/g)).toHaveLength(2);
  });

  it('projects monthly events through leap years and round-trips recurring ICS data', (): void => {
    const event: CalendarEventItem = {
      id: 'evt-1', title: 'Planning, review', date: '2024-01-29', startTime: '09:00',
      endTime: '10:00', color: '#2563EB', recurrence: 'monthly', notes: 'Draft; v2\nClose',
    };
    expect(occursOn(event, '2023-12-29')).toBe(false);
    expect(occursOn(event, '2024-02-29')).toBe(true);
    expect(occursOn(event, '2025-02-28')).toBe(false);
    expect(occursOn({ ...event, recurrence: 'weekly' }, '2024-02-05')).toBe(true);
    expect(calendarOccurrences([event], '2024-02-29')[0]?.date).toBe('2024-02-29');
    expect(event.date).toBe('2024-01-29');
    const parsed: ReturnType<typeof parseIcsToEvents> = parseIcsToEvents(eventsToIcs('Test', [event]));
    expect(parsed).toMatchObject({ ok: true, value: [{ recurrence: 'monthly', title: event.title, notes: event.notes }] });
  });
});

it('keeps the Sheet header, the first duplicate, and blank key rows with other data', (): void => {
  const cells: Parameters<typeof removeDuplicateSheetRows>[0] = {
    A1: { raw: 'Code' }, A2: { raw: 'Code' }, B2: { raw: 'first', bold: true },
    A3: { raw: 'Code' }, B3: { raw: 'discard' }, B4: { raw: 'keep blank key' },
  };
  expect(removeDuplicateSheetRows(cells, 4, 2, 0)).toEqual({
    A1: cells['A1'], A2: cells['A2'], B2: cells['B2'], B3: cells['B4'],
  });
});
