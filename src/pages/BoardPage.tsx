/**
 * Public live board for the venue TV (and phones). No login, no names:
 * only Available / Taken / In progress / Done, plus class + initial in
 * the "By room" view.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Coffee, LayoutGrid, MapPin, Search, Users } from 'lucide-react';
import { BreakBodyCell, BreakHeadCell, breakColumn, inBreak } from '../components/BreakMarker';
import { DayTabs, defaultDay } from '../components/DayTabs';
import { Header } from '../components/Header';
import { Card, PulseDot, Segmented, Skeleton, cx } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { slotKey, useLive, useNow } from '../lib/live';
import { breakOf, currentSlotIndex, scheduleFor, fmtDate, fmtTime, gridCurrentIndex, jakartaDate, levelDates, levelGrid, onDay, slotStarts, slotState, teacherSchedule, type SlotState } from '../lib/time';
import type { Level, Settings, Teacher } from '../lib/types';

type View = 'grid' | 'rooms';

const CELL: Record<SlotState, string> = {
  available: 'bg-surface ring-1 ring-inset ring-status-available-border',
  taken: 'bg-action',
  inProgress: 'bg-highlight text-highlight-fg',
  done: 'bg-status-done-dot text-on-primary',
  passed: 'bg-transparent ring-1 ring-inset ring-border [border-style:dashed]',
};

function CellMark({ state }: { state: SlotState }) {
  if (state === 'taken') return <span className="size-2 rounded-full bg-on-primary" aria-hidden />;
  if (state === 'inProgress') return <PulseDot className="!size-2.5 [&_span]:!bg-highlight-fg" />;
  if (state === 'done') return <Check className="size-4" aria-hidden />;
  return null;
}

export default function BoardPage() {
  const { t, lang } = useI18n();
  const { settings: all, teachers, loading } = useLive();
  const { now, simulated } = useNow(10_000);
  const [view, setView] = useState<View>(() => (window.innerWidth < 640 ? 'rooms' : 'grid'));
  const [query, setQuery] = useState('');
  // SMP–SMA can run on two days: the board shows one day (today's, on the day).
  const dates = all ? levelDates(all, 'smp_sma') : [];
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked && dates.includes(picked) ? picked : defaultDay(dates, jakartaDate(now));
  const settings = useMemo(() => (all && day ? onDay(all, day) : null), [all, day]);
  const runs = (level: Level) => Boolean(all && levelDates(all, level).includes(day));

  const visible = useMemo(
    () =>
      teachers
        .filter((x) => x.available && runs(x.level))
        .filter((x) => !query || `${x.name} ${x.room ?? ''} ${x.subject ?? ''}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [teachers, query, all, day], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // One time grid per level: SD and SMP–SMA have different times and slot lengths.
  const sections = useMemo(
    () =>
      settings
        ? LEVELS.filter(runs).map((level) => {
            const list = visible.filter((x) => x.level === level);
            // Every slot start any class/teacher of this level has (lengths and counts can differ).
            return { level, ...levelGrid(settings, level, list), teachers: list };
          })
        : [],
    [settings, visible], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const statusLabel = useStatusLabels();

  // Header line: Now / Starts at / Ended / event day (across both levels)
  const spans = sections.filter((x) => x.starts.length).map((x) => [x.starts[0], x.end]);
  const first = Math.min(...spans.map(([s]) => s));
  const last = Math.max(...spans.map(([, e]) => e));
  let nowText: string;
  if (!settings) nowText = '';
  else if (jakartaDate(now) !== settings.eventDate) nowText = t('b_eventDay', { date: fmtDate(settings.eventDate, lang) });
  else if (spans.length && now < first) nowText = t('b_startsAt', { time: fmtTime(first) });
  else if (!spans.length || now >= last) nowText = t('b_ended');
  else nowText = t('b_now', { range: fmtTime(now) });

  return (
    <div className="flex min-h-dvh flex-col">
      <Header title={t('b_title')} wide />
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 pt-4 pb-6 xl:px-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3 py-1">
            <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-tone-amber text-on-tone-amber" aria-hidden>
              <Clock className="size-6" />
            </span>
            <div>
              <p className="text-lg leading-tight font-extrabold text-foreground tabular-nums xl:text-2xl" aria-live="polite">
                {nowText}
              </p>
              <p className="text-xs text-muted-foreground">
                {simulated ? t('b_simulated', { time: fmtTime(now) }) : settings && jakartaDate(now) === settings.eventDate ? fmtDate(settings.eventDate, lang) : t('liveHelp')}
              </p>
            </div>
          </div>
          <DayTabs dates={dates} value={day} onChange={setPicked} className="w-full sm:w-auto" />
          <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
            <div className="relative min-w-40 flex-1 sm:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('search')}
                aria-label={t('t_searchPh')}
                className="h-12 w-full rounded-control border-[1.5px] border-border-strong bg-surface pr-3 pl-9 text-base outline-none focus:border-action focus:ring-1 focus:ring-action sm:w-60"
              />
            </div>
            <Segmented
              label={t('b_title')}
              value={view}
              onChange={setView}
              options={[
                { value: 'grid', label: <span className="inline-flex items-center gap-1.5"><LayoutGrid className="size-4" aria-hidden />{t('b_grid')}</span> },
                { value: 'rooms', label: <span className="inline-flex items-center gap-1.5"><MapPin className="size-4" aria-hidden />{t('b_byRoom')}</span> },
              ]}
            />
          </div>
        </div>

        {/* Legend */}
        <ul aria-label={t('b_legend')} className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-semibold text-muted-foreground">
          {(['available', 'taken', 'inProgress', 'done'] as const).map((s) => (
            <li key={s} className="inline-flex items-center gap-1.5">
              <span className={cx('inline-flex size-5 items-center justify-center rounded-[6px]', CELL[s])} aria-hidden>
                <CellMark state={s} />
              </span>
              {statusLabel[s]}
            </li>
          ))}
        </ul>

        {loading || !settings ? (
          <Skeleton className="h-[60vh] rounded-lg" />
        ) : view === 'grid' ? (
          <div className="space-y-6">
            {sections
              .filter((x) => x.teachers.length)
              .map((x) => (
                <GridSection key={x.level} settings={settings} title={t(x.level === 'sd' ? 'lvl_sd' : 'lvl_smp')} teachers={x.teachers} starts={x.starts} end={x.end} lengths={x.lengths} now={now} />
              ))}
          </div>
        ) : (
          <RoomsView settings={settings} teachers={visible} now={now} />
        )}
      </main>
    </div>
  );
}

const LEVELS: Level[] = ['sd', 'smp_sma'];

function useStatusLabels(): Record<SlotState, string> {
  const { t } = useI18n();
  return {
    available: t('st_available'),
    taken: t('st_taken'),
    inProgress: t('st_inProgress'),
    done: t('st_done'),
    passed: t('st_passed'),
  };
}

/** One level's grid: teachers down, that level's slot times across. */
function GridSection({
  settings,
  title,
  teachers,
  starts,
  end,
  lengths,
  now,
}: {
  settings: Settings | null;
  title: string;
  teachers: Teacher[];
  starts: number[];
  end: number;
  lengths: number[];
  now: number;
}) {
  const { t } = useI18n();
  const { slots, flashing } = useLive();
  const statusLabel = useStatusLabels();
  const scroller = useRef<HTMLDivElement>(null);
  const brk = settings && teachers.length ? breakOf(scheduleFor(settings, teachers[0].level)) : null; // one level per grid
  const current = gridCurrentIndex(starts, now, end, brk);
  const breakCol = breakColumn(starts, brk);

  // Auto-scroll the grid so the current time column is in view.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const idx = current >= 0 ? current : starts.findIndex((s) => s > now);
    const col = el.querySelector<HTMLElement>(`[data-col="${idx}"]`);
    const sticky = el.querySelector<HTMLElement>('thead th')?.offsetWidth ?? 0;
    // Keep one earlier slot visible to the right of the sticky name column.
    if (col) el.scrollTo({ left: Math.max(0, col.offsetLeft - sticky - col.offsetWidth), behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, starts.length]);

  // Each teacher's own slot length decides when their slot is in progress / done.
  const state = (teacher: Teacher, start: number) =>
    slotState(slots.get(slotKey(teacher.id, start)), start, settings ? teacherSchedule(settings, teacher).slotMinutes : lengths[0], now);

  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 flex flex-wrap items-baseline gap-x-2 text-lg font-extrabold text-foreground">
        {title}
        <span className="text-xs font-semibold text-muted-foreground tabular-nums">
          {current >= 0 ? t('b_now', { range: fmtTime(now) }) : lengths.map((n) => t('minutes', { n })).join(' / ')}
        </span>
      </h2>
      <Card className="overflow-hidden shadow-card">
        <div ref={scroller} className="max-h-[calc(100dvh-230px)] overflow-auto overscroll-contain">
          <table className="border-separate border-spacing-0 text-sm">
            <caption className="sr-only">{`${t('b_title')} · ${title}`}</caption>
            <thead>
              <tr>
                <th scope="col" className="sticky top-0 left-0 z-20 min-w-36 border-b border-border bg-surface px-3 py-2 text-left text-xs font-bold text-muted-foreground sm:min-w-56">
                  {t('b_teacher')}
                </th>
                {starts.map((s, i) => (
                  <Fragment key={s}>
                  {i === breakCol && brk && <BreakHeadCell range={brk} active={inBreak(brk, now)} />}
                  <th
                    scope="col"
                    data-col={i}
                    className={cx(
                      'sticky top-0 z-10 border-b border-border px-0.5 py-2 text-center text-xs font-bold tabular-nums',
                      i === current ? 'bg-highlight-tint text-highlight-fg' : 'bg-surface text-muted-foreground',
                    )}
                  >
                    {fmtTime(s)}
                  </th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {teachers.map((teacher) => {
                // Slots past this teacher's own count are not on their schedule.
                const own = new Set(settings ? slotStarts(teacherSchedule(settings, teacher)) : starts);
                return (
                <tr key={teacher.id}>
                  <th scope="row" className="sticky left-0 z-10 max-w-36 border-b border-border bg-surface px-3 py-1.5 text-left font-normal sm:max-w-56">
                    <span className="block truncate text-sm font-bold text-foreground xl:text-sm">{teacher.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{teacher.room ?? '-'}</span>
                  </th>
                  {starts.map((s, i) => {
                    const pre = i === breakCol && brk ? <BreakBodyCell /> : null;
                    if (!own.has(s)) return <Fragment key={s}>{pre}<td className="border-b border-border p-0.5" aria-hidden /></Fragment>;
                    const st = state(teacher, s);
                    return (
                      <Fragment key={s}>
                      {pre}
                      <td className={cx('border-b border-border p-0.5', i === current && 'bg-highlight-tint')}>
                        <span
                          role="img"
                          aria-label={`${teacher.name}, ${fmtTime(s)}: ${statusLabel[st]}`}
                          title={`${fmtTime(s)} · ${statusLabel[st]}`}
                          className={cx(
                            'flex h-9 w-12 items-center justify-center rounded-[10px] transition-colors duration-300 xl:h-10 xl:w-14',
                            CELL[st],
                            flashing.has(slotKey(teacher.id, s)) && 'animate-slot-flash',
                          )}
                        >
                          <CellMark state={st} />
                        </span>
                      </td>
                      </Fragment>
                    );
                  })}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}

function RoomsView({ settings, teachers, now }: { settings: Settings | null; teachers: Teacher[]; now: number }) {
  const { t } = useI18n();
  const { slots, flashing } = useLive();
  const rooms = useMemo(() => {
    const m = new Map<string, Teacher[]>();
    for (const x of teachers) m.set(x.room ?? '', [...(m.get(x.room ?? '') ?? []), x]);
    return [...m.entries()].sort(([a], [b]) => (a ? (b ? a.localeCompare(b) : -1) : 1));
  }, [teachers]);

  return (
    <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rooms.map(([room, list]) => (
        <Card key={room} as="section" className="p-4 shadow-card">
          <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold xl:text-lg">
            <span className="inline-flex size-8 items-center justify-center rounded-[10px] bg-tone-teal text-on-tone-teal" aria-hidden>
              <MapPin className="size-4" />
            </span>
            {room || t('b_noRoom')}
          </h2>
          <ul className="divide-y divide-border">
            {list.map((teacher) => {
              // Each teacher on their own level's grid.
              const sch = teacherSchedule(settings!, teacher);
              const starts = slotStarts(sch);
              const current = currentSlotIndex(starts, sch.slotMinutes, now);
              const nowEntry = current >= 0 ? slots.get(slotKey(teacher.id, starts[current])) : undefined;
              const nextStart = starts.find((s) => s > now && slots.get(slotKey(teacher.id, s))?.status === 'taken');
              const nextEntry = nextStart ? slots.get(slotKey(teacher.id, nextStart)) : undefined;
              const flash = current >= 0 && flashing.has(slotKey(teacher.id, starts[current]));
              const onBreak = !nowEntry && inBreak(breakOf(sch), now);
              return (
                <li key={teacher.id} className="py-2.5">
                  <p className="truncate text-sm font-bold text-foreground">{teacher.name}</p>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 text-sm">
                    <div className={cx('rounded-xl px-2.5 py-1.5', nowEntry ? 'bg-highlight-tint' : 'bg-surface-page', flash && 'animate-slot-flash')}>
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase">
                        {nowEntry && nowEntry.status === 'taken' && <PulseDot />}
                        {t('b_now_label')}
                      </p>
                      <p className="font-bold text-foreground">
                        {onBreak && <Coffee className="mr-1 inline size-3.5 text-muted-foreground" aria-hidden />}
                        {nowEntry ? (nowEntry.label ?? t('st_taken')) : onBreak ? t('breakLabel') : t('b_nobody')}
                        {nowEntry?.status === 'done' && <Check className="ml-1 inline size-3.5 text-muted-foreground" aria-label={t('st_done')} />}
                      </p>
                    </div>
                    <div className="rounded-xl bg-surface-page px-2.5 py-1.5">
                      <p className="text-xs font-semibold text-muted-foreground uppercase">{t('b_next')}</p>
                      <p className="truncate font-bold text-foreground">
                        {nextStart ? (
                          <>
                            <span className="text-action tabular-nums">{fmtTime(nextStart)}</span> · {nextEntry?.label ?? t('st_taken')}
                          </>
                        ) : (
                          <span className="font-medium text-muted-foreground">{t('b_noMore')}</span>
                        )}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {!rooms.length && (
        <p className="col-span-full py-10 text-center text-muted-foreground">
          <Users className="mx-auto mb-2 size-6" aria-hidden />
          {t('t_noResults', { q: '' })}
        </p>
      )}
    </div>
  );
}
