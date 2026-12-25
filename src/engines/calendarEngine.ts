import { type CalendarEventItem, type CalendarRecurrence } from '../shared/models';
import { createAppError, err, ok, type Result } from '../shared/result';

export function localCalendarDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function moveCalendarDate(date: string, period: 'month' | 'week' | 'day', step: -1 | 1): string {
  const target: Date = new Date(`${date}T12:00:00`);
  if (period === 'month') target.setMonth(target.getMonth() + step, 1);
  else target.setDate(target.getDate() + (period === 'week' ? 7 : 1) * step);
  return localCalendarDate(target);
}


export function occursOn(event: CalendarEventItem, date: string): boolean {
  if (date === event.date) return true;
  if (date < event.date) return false;
  if (event.recurrence === 'daily') return true;
  if (event.recurrence === 'weekly') {
    return (Date.parse(date) - Date.parse(event.date)) % (7 * 86_400_000) === 0;
  }
  return event.recurrence === 'monthly' && date.slice(8) === event.date.slice(8);
}

export function calendarOccurrences(events: readonly CalendarEventItem[], date: string): CalendarEventItem[] {
  return events.filter((event: CalendarEventItem): boolean => occursOn(event, date))
    .map((event: CalendarEventItem): CalendarEventItem => event.date === date ? event : { ...event, date });
}

const FREQUENCY: Readonly<Record<Exclude<CalendarRecurrence, 'none'>, string>> = {
  daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY',
};

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_match: string, character: string): string =>
    character.toLowerCase() === 'n' ? '\n' : character,
  );
}

function toIcsDateTime(dateIso: string, timeHhMm: string): string {
  const d: string = dateIso.replace(/-/g, '');
  const t: string = timeHhMm.replace(/:/g, '').padEnd(4, '0');
  return `${d}T${t}00`;
}

export function eventsToIcs(
  calendarTitle: string,
  events: ReadonlyArray<CalendarEventItem>,
): string {
  const stamp: string = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `X-WR-CALNAME:${escapeIcsText(calendarTitle)}`,
    'PRODID:-//FilemanDAL//Local Calendar//EN',
  ];
  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id.includes('@') ? ev.id : `${ev.id}@filemandal.local`}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title)}`);
    lines.push(`DTSTART:${toIcsDateTime(ev.date, ev.startTime)}`);
    lines.push(`DTEND:${toIcsDateTime(ev.date, ev.endTime)}`);
    if (ev.recurrence && ev.recurrence !== 'none') lines.push(`RRULE:FREQ=${FREQUENCY[ev.recurrence]}`);
    if (ev.notes) lines.push(`DESCRIPTION:${escapeIcsText(ev.notes)}`);
    if (ev.location) lines.push(`LOCATION:${escapeIcsText(ev.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function parseIcsDatePart(raw: string): { readonly date: string; readonly time: string } {
  const clean: string = raw.trim().replace(/Z$/, '');
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!match?.[1] || !match[2] || !match[3]) {
    return { date: new Date().toISOString().slice(0, 10), time: '09:00' };
  }
  const date: string = `${match[1]}-${match[2]}-${match[3]}`;
  const time: string = match[4] && match[5] ? `${match[4]}:${match[5]}` : '09:00';
  return { date, time };
}

export function parseIcsToEvents(icsText: string): Result<ReadonlyArray<CalendarEventItem>> {
  if (!icsText.includes('BEGIN:VCALENDAR')) {
    return err(createAppError('PARSE_FAILED', 'Invalid ICS calendar file.'));
  }
  const blocks: string[] = icsText.replace(/\r?\n[ \t]/g, '').split(/^BEGIN:VEVENT\r?$/m).slice(1);
  const events: CalendarEventItem[] = [];
  for (const [idx, block] of blocks.entries()) {
    const endIdx: number = block.indexOf('END:VEVENT');
    const body: string = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const getField = (name: string): string => {
      const m = body.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'm'));
      return m?.[1]?.trim() ?? '';
    };
    const summary: string = unescapeIcsText(getField('SUMMARY'));
    if (!summary) continue;
    const dtStart = parseIcsDatePart(getField('DTSTART'));
    const dtEnd = parseIcsDatePart(getField('DTEND'));
    const notes: string = unescapeIcsText(getField('DESCRIPTION'));
    const location: string = unescapeIcsText(getField('LOCATION'));
    const rule: string = getField('RRULE').toUpperCase();
    const recurrence: CalendarRecurrence = rule === 'FREQ=DAILY' ? 'daily'
      : rule === 'FREQ=WEEKLY' ? 'weekly' : rule === 'FREQ=MONTHLY' ? 'monthly' : 'none';
    if (rule && recurrence === 'none') {
      return err(createAppError('UNSUPPORTED_FORMAT', `“${summary}” uses an unsupported recurrence rule. Use a simple daily, weekly, or monthly rule.`));
    }
    events.push({
      id: getField('UID').replace(/@filemandal\.local$/, '') || `ics-${Date.now()}-${idx}`,
      title: summary,
      date: dtStart.date,
      startTime: dtStart.time,
      endTime: dtEnd.time,
      color: '#2563EB',
      ...(notes ? { notes } : {}),
      ...(location ? { location } : {}),
      ...(recurrence !== 'none' ? { recurrence } : {}),
    });
  }
  return ok(events);
}
