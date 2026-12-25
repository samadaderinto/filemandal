import { SidebarCloseButton } from '../../components/SidebarCloseButton';
import { useUndoRedo, type UseUndoRedoResult } from '../../hooks/useUndoRedo';
import { useSavedWorkspaceUndo } from '../../hooks/useWorkspaceUndo';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileDown, FileUp, Plus, Search, Trash2 } from 'lucide-react';
import { SaveIndicator } from '../../components/SaveIndicator';
import { calendarOccurrences, eventsToIcs, localCalendarDate, moveCalendarDate, parseIcsToEvents } from '../../engines/calendarEngine';
import { useAutoSave } from '../../hooks/useAutoSave';
import { getFilemanApi } from '../../services/ipcClient';
import { type CalendarDocument, type CalendarEventItem, type CalendarRecurrence } from '../../shared/models';
import { type AppError, type Result } from '../../shared/result';

export interface CalendarWorkspaceProps {
  readonly initialFilePath?: string | null;
}

function createInitialCalendar(): CalendarDocument {
  return {
    id: `cal-${crypto.randomUUID()}`,
    title: 'Untitled Calendar',
    events: [],
    updatedAt: Date.now(),
  };
}

function toCalendarFileName(doc: CalendarDocument): string {
  const slug: string = doc.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug || 'untitled'}-${doc.id}.fmcal.json`;
}

export const CalendarWorkspace: React.FC<CalendarWorkspaceProps> = ({ initialFilePath = null }) => {
  const history: UseUndoRedoResult<CalendarDocument> = useUndoRedo(createInitialCalendar);
  const { value: calendar, set: setCalendar, reset: resetDocument } = history;
  const [filePath, setFilePath] = useState<string>(() =>
    initialFilePath ?? toCalendarFileName(calendar),
  );
  const todayIso: string = localCalendarDate(new Date());
  const [showAgenda, setShowAgenda] = useState<boolean>(() => window.innerWidth >= 768);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const viewDate: Date = new Date(`${selectedDate}T12:00:00`);
  const viewYear: number = viewDate.getFullYear();
  const viewMonth: number = viewDate.getMonth();
  const [calendarView, setCalendarView] = useState<'month' | 'week' | 'day' | 'agenda'>('month');
  const [eventSearch, setEventSearch] = useState<string>('');
  const [pomoSeconds, setPomoSeconds] = useState<number>(25 * 60);
  const [pomoRunning, setPomoRunning] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!pomoRunning) return;
    const timer = window.setInterval(() => {
      setPomoSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pomoRunning]);

  const weekDates = useMemo(() => {
    const base = new Date(`${selectedDate}T00:00:00`);
    const day = base.getDay();
    const start = new Date(base);
    start.setDate(base.getDate() - day);
    return Array.from({ length: 7 }, (_v, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return {
        iso: localCalendarDate(d),
        label: d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
      };
    });
  }, [selectedDate]);

  const addEventAt = (dateIso: string, startTime: string, endTime: string): void => {
    const ev: CalendarEventItem = {
      id: `ev-${crypto.randomUUID()}`,
      title: '',
      date: dateIso,
      startTime,
      endTime,
      color: '#2563EB',
      notes: '',
    };
    setCalendar((prev) => ({ ...prev, events: [...prev.events, ev] }));
    setSelectedDate(dateIso);
    setShowAgenda(true);
    markDirty();
  };

  const handleSave = useCallback(
    async (value: CalendarDocument): Promise<Result<string, AppError>> => {
      const payload: string = JSON.stringify({ ...value, updatedAt: Date.now() }, null, 2);
      return getFilemanApi().writeWorkspaceTextFile(filePath || toCalendarFileName(value), payload);
    },
    [filePath],
  );

  const { saveState, markDirty } = useAutoSave<CalendarDocument>({
    data: calendar,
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
          if (typeof parsed === 'object' && parsed !== null && 'events' in parsed) {
            resetDocument(parsed as CalendarDocument);
            setFilePath(initialFilePath);
          }
        } catch {
          setNotice('Could not parse calendar file.');
        }
      }
    })();
  }, [initialFilePath]);

  const monthDays = useMemo(() => {
    const firstDay: number = new Date(viewYear, viewMonth, 1).getDay();
    const totalDays: number = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ readonly iso: string; readonly day: number } | null> = [];
    for (let i: number = 0; i < firstDay; i += 1) cells.push(null);
    for (let d: number = 1; d <= totalDays; d += 1) {
      const mStr: string = String(viewMonth + 1).padStart(2, '0');
      const dStr: string = String(d).padStart(2, '0');
      cells.push({ iso: `${viewYear}-${mStr}-${dStr}`, day: d });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const selectedDayEvents: ReadonlyArray<CalendarEventItem> = useMemo(
    () =>
      calendarOccurrences(calendar.events, selectedDate)
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [calendar.events, selectedDate],
  );

  const handleAddEvent = (): void => {
    const ev: CalendarEventItem = {
      id: `ev-${crypto.randomUUID()}`,
      title: '',
      date: selectedDate,
      startTime: '09:00',
      endTime: '10:00',
      color: '#2563EB',
    };
    setCalendar((prev) => ({
      ...prev,
      events: [...prev.events, ev],
      updatedAt: Date.now(),
    }));
    markDirty();
  };

  const handleImportIcs = async (): Promise<void> => {
    const res = await getFilemanApi().openExternalFileDialog(
      [{ name: 'Calendar ICS', extensions: ['ics'] }],
      false,
    );
    if (!res.ok || !res.value[0]) return;
    const text: string = new TextDecoder().decode(res.value[0].bytes);
    const parsed = parseIcsToEvents(text);
    if (!parsed.ok) {
      setNotice(parsed.error.message);
      return;
    }
    setCalendar((prev) => ({
      ...prev,
      events: [...new Map([...prev.events, ...parsed.value].map(
        (event: CalendarEventItem): [string, CalendarEventItem] => [event.id, event],
      )).values()],
      updatedAt: Date.now(),
    }));
    markDirty();
    setNotice(`Imported ${parsed.value.length} event(s) from ICS.`);
  };

  const handleExportIcs = async (): Promise<void> => {
    const ics: string = eventsToIcs(calendar.title, calendar.events);
    const saved = await getFilemanApi().saveExternalFileDialog(
      `${calendar.title || 'calendar'}.ics`,
      [{ name: 'Calendar ICS', extensions: ['ics'] }],
      new TextEncoder().encode(ics),
    );
    setNotice(saved.ok ? `Exported ICS to ${saved.value}` : saved.error.message);
  };

  const period: 'month' | 'week' | 'day' = calendarView === 'week' || calendarView === 'day' ? calendarView : 'month';
  const navigatePeriod = (step: -1 | 1): void => {
    setSelectedDate((current: string): string => moveCalendarDate(current, period, step));
  };

  const monthTitle: string = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <input
            type="text"
            aria-label="Calendar Title"
            value={calendar.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              setCalendar((prev) => ({ ...prev, title: e.target.value }));
              markDirty();
            }}
            className="rounded-lg border border-transparent bg-transparent px-2 py-1 text-lg font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:text-white"
          />
          {!showAgenda && <button type="button" onClick={(): void => setShowAgenda(true)} className="rounded-md px-2 py-1 text-xs text-slate-700 dark:text-slate-200">Show agenda</button>}
          <SaveIndicator state={saveState} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search events…"
              value={eventSearch}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEventSearch(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white py-1 pl-8 pr-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700">
            {(['month', 'week', 'day', 'agenda'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setCalendarView(v)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium capitalize ${
                  calendarView === v ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-mono dark:border-slate-700">
            <span className="text-slate-700 dark:text-slate-200">
              {String(Math.floor(pomoSeconds / 60)).padStart(2, '0')}:
              {String(pomoSeconds % 60).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => setPomoRunning((r) => !r)}
              className="rounded bg-blue-50 px-1.5 py-0.5 font-sans font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-sky-300"
            >
              {pomoRunning ? 'Pause' : 'Focus'}
            </button>
            <button
              type="button"
              onClick={() => {
                setPomoRunning(false);
                setPomoSeconds(25 * 60);
              }}
              className="font-sans text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              ↺
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleImportIcs()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileUp className="h-3.5 w-3.5" />
            Import .ics
          </button>
          <button
            type="button"
            onClick={() => void handleExportIcs()}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            <FileDown className="h-3.5 w-3.5" />
            Export .ics
          </button>
        </div>
      </header>

      {notice && (
        <div className="border-b border-blue-200 bg-blue-50 px-6 py-2 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300">
          {notice}
        </div>
      )}

      <div className="relative flex flex-1 overflow-hidden">
        <main className="flex flex-1 flex-col overflow-y-auto bg-white p-6 dark:bg-slate-950">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">{monthTitle}</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={`Previous ${period}`}
                onClick={(): void => navigatePeriod(-1)}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={(): void => setSelectedDate(localCalendarDate(new Date()))}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium dark:border-slate-700"
              >
                Today
              </button>
              <button
                type="button"
                aria-label={`Next ${period}`}
                onClick={(): void => navigatePeriod(1)}
                className="rounded-lg border border-slate-200 p-1.5 dark:border-slate-700"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {calendarView === 'month' && (
            <>
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase text-slate-400">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid flex-1 grid-cols-7 gap-1.5">
                {monthDays.map((cell, idx) => {
                  if (!cell) return <div key={`empty-${idx}`} />;
                  const q = eventSearch.trim().toLowerCase();
                  const dayEvents = calendarOccurrences(calendar.events, cell.iso).filter(
                    (ev: CalendarEventItem): boolean => !q || ev.title.toLowerCase().includes(q),
                  );
                  const isSelected: boolean = cell.iso === selectedDate;
                  const isToday: boolean = cell.iso === todayIso;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => setSelectedDate(cell.iso)}
                      className={`flex min-h-20 flex-col items-start rounded-lg border p-2 text-left transition ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
                      }`}
                    >
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ${
                          isToday
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {cell.day}
                      </span>
                      <div className="mt-1 w-full space-y-0.5">
                        {dayEvents.slice(0, 3).map((ev) => (
                          <div
                            key={ev.id}
                            style={{ backgroundColor: ev.color }}
                            className="truncate rounded px-1 py-0.5 text-[10px] font-medium text-white"
                          >
                            {ev.startTime} {ev.title || 'Event'}
                          </div>
                        ))}
                        {dayEvents.length > 3 && (
                          <div className="text-[10px] text-slate-400">+{dayEvents.length - 3} more</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {calendarView === 'week' && (
            <div className="grid flex-1 grid-cols-7 gap-2">
              {weekDates.map((wd) => {
                const q = eventSearch.trim().toLowerCase();
                const dayEvents = calendarOccurrences(calendar.events, wd.iso).filter(
                  (ev: CalendarEventItem): boolean => !q || ev.title.toLowerCase().includes(q),
                );
                const isSelected = wd.iso === selectedDate;
                return (
                  <div
                    key={wd.iso}
                    onClick={() => setSelectedDate(wd.iso)}
                    className={`flex cursor-pointer flex-col rounded-xl border p-2.5 ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
                      <span>{wd.label}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          addEventAt(wd.iso, '09:00', '10:00');
                        }}
                        className="rounded px-1 text-blue-600 hover:bg-blue-50 dark:text-sky-400 dark:hover:bg-slate-800"
                      >
                        +
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {dayEvents.map((ev) => (
                        <div
                          key={ev.id}
                          style={{ backgroundColor: ev.color }}
                          className="rounded-md px-2 py-1 text-[11px] font-medium text-white"
                        >
                          <div className="truncate font-semibold">{ev.title || 'Untitled'}</div>
                          <div className="text-[10px] opacity-90">
                            {ev.startTime}–{ev.endTime}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {calendarView === 'day' && (
            <div className="flex-1 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              {Array.from({ length: 15 }, (_v, i) => i + 7).map((hour) => {
                const hh = String(hour).padStart(2, '0');
                const nextHh = String(hour + 1).padStart(2, '0');
                const slotEvents = selectedDayEvents.filter(
                  (ev: CalendarEventItem): boolean => ev.startTime.startsWith(hh),
                );
                return (
                  <div
                    key={hh}
                    onClick={() => addEventAt(selectedDate, `${hh}:00`, `${nextHh}:00`)}
                    className="flex min-h-12 cursor-pointer items-start gap-3 border-b border-slate-100 py-1.5 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40"
                  >
                    <span className="w-14 shrink-0 text-xs font-medium text-slate-400">{hh}:00</span>
                    <div className="flex flex-1 flex-wrap gap-2">
                      {slotEvents.map((ev) => (
                        <div
                          key={ev.id}
                          onClick={(e) => e.stopPropagation()}
                          style={{ backgroundColor: ev.color }}
                          className="rounded-md px-2.5 py-1 text-xs font-medium text-white"
                        >
                          {ev.title || 'Untitled'} ({ev.startTime}–{ev.endTime})
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {calendarView === 'agenda' && (
            <div className="flex-1 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              {calendar.events.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  No scheduled events yet. Click + Event in the right panel to add one.
                </div>
              ) : (
                [...calendar.events, ...selectedDayEvents.filter((event: CalendarEventItem): boolean =>
                  !calendar.events.some((source: CalendarEventItem): boolean => source.id === event.id && source.date === event.date),
                )]
                  .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`))
                  .filter((ev) => {
                    const q = eventSearch.trim().toLowerCase();
                    return !q || ev.title.toLowerCase().includes(q);
                  })
                  .map((ev) => (
                    <button
                      key={`${ev.id}-${ev.date}`}
                      type="button"
                      onClick={(): void => { setSelectedDate(ev.date); setShowAgenda(true); }}
                      className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="h-3 w-3 rounded-full" style={{ backgroundColor: ev.color }} />
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {ev.title || 'Untitled Event'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.date} · {ev.startTime}–{ev.endTime}
                            {ev.location ? ` · ${ev.location}` : ''}
                          </div>
                        </div>
                      </div>
                    </button>
                  ))
              )}
            </div>
          )}
        </main>

        {showAgenda && (<aside className="absolute inset-y-0 right-0 z-30 max-w-full md:static w-80 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900">
            <SidebarCloseButton panel="agenda" onClose={(): void => setShowAgenda(false)} />
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Agenda · {selectedDate}
            </div>
            <button
              type="button"
              onClick={handleAddEvent}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Event
            </button>
          </div>
          {selectedDayEvents.length === 0 ? (
            <p className="text-xs text-slate-400">No events scheduled for this day.</p>
          ) : (
            <div className="space-y-2.5">
              {selectedDayEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      autoFocus={ev.title === ''}
                      placeholder="Event title…"
                      value={ev.title}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const title: string = e.target.value;
                        setCalendar((prev) => ({
                          ...prev,
                          events: prev.events.map((item) =>
                            item.id === ev.id ? { ...item, title } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="flex-1 bg-transparent font-semibold text-slate-900 focus:outline-none dark:text-white"
                    />
                    <button
                      type="button"
                      aria-label={ev.recurrence && ev.recurrence !== 'none' ? 'Delete series' : 'Delete event'}
                      onClick={() => {
                        setCalendar((prev) => ({
                          ...prev,
                          events: prev.events.filter((item) => item.id !== ev.id),
                        }));
                        markDirty();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={ev.startTime}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const startTime: string = e.target.value;
                        setCalendar((prev) => ({
                          ...prev,
                          events: prev.events.map((item) =>
                            item.id === ev.id ? { ...item, startTime } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    />
                    <span>–</span>
                    <input
                      type="time"
                      value={ev.endTime}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const endTime: string = e.target.value;
                        setCalendar((prev) => ({
                          ...prev,
                          events: prev.events.map((item) =>
                            item.id === ev.id ? { ...item, endTime } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    />
                    <input
                      type="color"
                      value={ev.color}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const color: string = e.target.value;
                        setCalendar((prev) => ({
                          ...prev,
                          events: prev.events.map((item) =>
                            item.id === ev.id ? { ...item, color } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                  </div>
                  <label className="flex items-center gap-2">
                    Repeat
                    <select
                      value={ev.recurrence ?? 'none'}
                      onChange={(event: React.ChangeEvent<HTMLSelectElement>): void => {
                        const recurrence: string = event.target.value;
                        if (recurrence !== 'none' && recurrence !== 'daily' && recurrence !== 'weekly' && recurrence !== 'monthly') return;
                        setCalendar((previous: CalendarDocument): CalendarDocument => ({
                          ...previous,
                          events: previous.events.map((item: CalendarEventItem): CalendarEventItem =>
                            item.id === ev.id ? { ...item, recurrence: recurrence satisfies CalendarRecurrence } : item,
                          ),
                        }));
                        markDirty();
                      }}
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="none">Never</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                    </select>
                  </label>
                  {ev.recurrence && ev.recurrence !== 'none' && (
                    <p className="text-slate-500 dark:text-slate-400">Changes apply to the whole series.</p>
                  )}
                  <input
                    type="text"
                    placeholder="Location or link…"
                    value={ev.location ?? ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const location: string = e.target.value;
                      setCalendar((prev) => ({
                        ...prev,
                        events: prev.events.map((item) =>
                          item.id === ev.id ? { ...item, location } : item,
                        ),
                      }));
                      markDirty();
                    }}
                    className="w-full rounded border border-slate-200 bg-transparent px-2 py-1 text-[11px] text-slate-600 focus:outline-none dark:border-slate-700 dark:text-slate-300"
                  />
                </div>
              ))}
            </div>
          )}
        </aside>)}
      </div>
    </div>
  );
};
