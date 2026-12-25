import { describe, expect, it } from 'vitest';
import { eventsToIcs, moveCalendarDate, parseIcsToEvents } from '../src/engines/calendarEngine';
import { renderDiagramToSvg } from '../src/engines/diagramEngine';
import { type CalendarEventItem } from '../src/shared/models';

describe('diagramEngine', () => {
  it('renders a flowchart DSL into valid SVG with nodes and edges', () => {
    const svg: string = renderDiagramToSvg(
      'flowchart',
      'Start -> Validate\nValidate -> Save: ok\nValidate -> Error: fail',
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Start');
    expect(svg).toContain('Validate');
    expect(svg).toContain('Save');
    expect(svg).toContain('ok');
    expect(svg).toContain('</svg>');
  });

  it('renders a sequence DSL into valid SVG with participants and messages', () => {
    const svg: string = renderDiagramToSvg(
      'sequence',
      'Client -> Server: POST /save\nServer -> Disk: writeFile\nDisk -> Server: ok',
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Client');
    expect(svg).toContain('Server');
    expect(svg).toContain('POST /save');
    expect(svg).toContain('writeFile');
  });

  it('renders an ERD DSL into valid SVG with entity boxes and fields', () => {
    const svg: string = renderDiagramToSvg(
      'erd',
      'User { id, email, name }\nDocument { id, title, ownerId }\nUser -> Document: owns',
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('User');
    expect(svg).toContain('Document');
    expect(svg).toContain('email');
    expect(svg).toContain('owns');
  });

  it('renders a mindmap DSL and supports dark mode SVG theme', () => {
    const svg: string = renderDiagramToSvg(
      'mindmap',
      'Root\n  Branch A\n    Leaf 1\n  Branch B',
      'dark',
    );
    expect(svg).toContain('fill="#0F172A"');
    expect(svg).toContain('Root');
    expect(svg).toContain('Branch A');
    expect(svg).toContain('Leaf 1');
  });
});

describe('calendarEngine', () => {
  it('round-trips calendar events through ICS serialization and parsing', () => {
    const events: ReadonlyArray<CalendarEventItem> = [
      {
        id: 'evt-1',
        title: 'Sprint Planning',
        date: '2026-12-01',
        startTime: '09:30',
        endTime: '10:30',
        color: '#2563eb',
        notes: 'Q4 backlog review',
      },
      {
        id: 'evt-2',
        title: 'Design Sync',
        date: '2026-12-02',
        startTime: '14:00',
        endTime: '15:00',
        color: '#16a34a',
        notes: '',
      },
    ];

    const ics: string = eventsToIcs('Team Calendar', events);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:Sprint Planning');
    expect(ics).toContain('END:VCALENDAR');

    const parsed = parseIcsToEvents(ics);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.length).toBe(2);
      expect(parsed.value[0]?.title).toBe('Sprint Planning');
      expect(parsed.value[0]?.date).toBe('2026-12-01');
      expect(parsed.value[0]?.startTime).toBe('09:30');
      expect(parsed.value[0]?.endTime).toBe('10:30');
      expect(parsed.value[0]?.notes).toBe('Q4 backlog review');
      expect(parsed.value[1]?.title).toBe('Design Sync');
      expect(parsed.value[1]?.date).toBe('2026-12-02');
    }
  });
});

it('navigates month boundaries from the selected event date', (): void => {
  expect(moveCalendarDate('2031-12-31', 'month', 1)).toBe('2032-01-01');
  expect(moveCalendarDate('2031-12-31', 'day', 1)).toBe('2032-01-01');
  expect(moveCalendarDate('2032-01-04', 'week', -1)).toBe('2031-12-28');
});
