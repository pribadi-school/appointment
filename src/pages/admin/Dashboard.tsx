/** Admin dashboard: key numbers, open/close switch and the full-detail grid (one per level). */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, CalendarCheck, Check, Clock, Info, UserX } from 'lucide-react';
import { DayTabs, defaultDay } from '../../components/DayTabs';
import { Card, IconTile, Skeleton, Switch, cx } from '../../components/ui';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useLive, useNow } from '../../lib/live';
import { classLabel } from '../../lib/teachers';
import { breakOf, eventDates, fmtTime, scheduleFor, gridCurrentIndex, jakartaDate, levelDates, levelGrid, onDay, slotStarts, teacherSchedule, teacherSlots } from '../../lib/time';
import { levelInputOf } from './levelInput';
import { BreakBodyCell, BreakHeadCell, breakColumn, inBreak } from '../../components/BreakMarker';
import { bookingOpenFor, type Booking, type Level, type Settings, type Teacher } from '../../lib/types';
import { useAdmin } from './AdminPage';
import { SlotSheet } from './SlotSheet';

const LEVELS: Level[] = ['sd', 'smp_sma'];

export function Dashboard() {
  const { t } = useI18n();
  const { settings, teachers } = useLive();
  const { token, bookings, run } = useAdmin();
  const [open, setOpen] = useState<{ teacherId: string; slotStart: number } | null>(null);
  // SMP–SMA can run on two days: the grids show one day at a time.
  const { now } = useNow(60_000);
  const [picked, setPicked] = useState<string | null>(null);

  const map = useMemo(() => new Map((bookings ?? []).map((b) => [`${b.teacherId}|${b.slotStart}`, b])), [bookings]);
  // SD classes in grade order, teachers by name; unavailable last.
  const sorted = useMemo(
    () =>
      [...teachers].sort(
        (a, b) =>
          Number(b.available) - Number(a.available) ||
          (a.level === 'sd' && b.level === 'sd' ? (a.homeroomClass ?? '').localeCompare(b.homeroomClass ?? '') : a.name.localeCompare(b.name)),
      ),
    [teachers],
  );

  if (!settings || !bookings) return <Skeleton className="h-[60vh] rounded-lg" />;
  const dates = eventDates(settings);
  const day = picked && dates.includes(picked) ? picked : defaultDay(dates, jakartaDate(now));
  const daySettings = onDay(settings, day);

  const real = bookings.filter((b) => b.kind === 'booking');
  const totalSlots = teachers.filter((x) => x.available).reduce((n, x) => n + teacherSlots(settings, x).length, 0);
  const stats = [
    { label: t('a_stat_booked'), value: real.length, tone: 'blue' as const, icon: CalendarCheck },
    { label: t('a_stat_done'), value: real.filter((b) => b.status === 'done').length, tone: 'green' as const, icon: Check },
    { label: t('a_stat_noShow'), value: real.filter((b) => b.status === 'no_show').length, tone: 'coral' as const, icon: UserX },
    { label: t('a_stat_free'), value: Math.max(0, totalSlots - bookings.length), tone: 'amber' as const, icon: Clock },
  ];

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {stats.map(({ label, value, tone, icon: Icon }) => (
          <Card key={label} className="p-4 shadow-card sm:p-5">
            <IconTile tone={tone} className="size-11 rounded-tile">
              <Icon className="size-5" />
            </IconTile>
            <p className="mt-3 text-[28px] leading-8 font-extrabold text-foreground tabular-nums">{value.toLocaleString('en-US')}</p>
            <p className="text-sm font-bold text-muted-foreground">{label}</p>
          </Card>
        ))}
        <div className="col-span-2 flex flex-col justify-center divide-y divide-hero-track rounded-card bg-action p-1 text-on-primary lg:col-span-1 [&_[role=switch][aria-checked=false]]:bg-hero-deep [&_[role=switch][aria-checked=true]]:bg-live">
          {/* One booking switch per level */}
          {LEVELS.map((level) => {
            const open = bookingOpenFor(settings, level);
            const name = t(level === 'sd' ? 'lvl_sd' : 'lvl_smp');
            return (
              <div key={level} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-on-hero-soft">{name}</p>
                  <p className={cx('text-sm font-extrabold', open ? 'text-on-primary' : 'text-highlight')}>
                    {open ? t('a_bookingOpen') : t('a_bookingClosed')}
                  </p>
                </div>
                <Switch
                  checked={open}
                  label={`${name}: ${open ? t('a_closeBooking') : t('a_openBooking')}`}
                  onChange={(v) => run(() => api.adminSaveLevel(token, level, levelInputOf(settings, level, { bookingOpen: v })), `${name}: ${v ? t('a_bookingOpen') : t('a_bookingClosed')}`)}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
        <DayTabs dates={dates} value={day} onChange={setPicked} className="sm:max-w-sm" />
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Info className="size-4 shrink-0 text-action" aria-hidden />
          {t('a_cellHint')}
        </p>
      </div>
      <div className="space-y-6">
        {LEVELS.map((level) => {
          const list = sorted.filter((x) => x.level === level && !teacherSchedule(daySettings, x).off);
          if (!list.length || !levelDates(settings, level).includes(day)) return null;
          const grid = levelGrid(daySettings, level, list);
          return (
            <LevelGrid
              key={level}
              settings={daySettings}
              title={t(level === 'sd' ? 'lvl_sd' : 'lvl_smp')}
              teachers={list}
              starts={grid.starts}
              end={grid.end}
              lengths={grid.lengths}
              map={map}
              onOpen={(teacherId, slotStart) => setOpen({ teacherId, slotStart })}
            />
          );
        })}
      </div>

      {open && <SlotSheet teacherId={open.teacherId} slotStart={open.slotStart} onClose={() => setOpen(null)} />}
    </>
  );
}

function LevelGrid({
  settings,
  title,
  teachers,
  starts,
  end,
  lengths,
  map,
  onOpen,
}: {
  settings: Settings;
  title: string;
  teachers: Teacher[];
  starts: number[];
  end: number;
  lengths: number[];
  map: Map<string, Booking>;
  onOpen: (teacherId: string, slotStart: number) => void;
}) {
  const { t } = useI18n();
  const { now } = useNow(15_000);
  const scroller = useRef<HTMLDivElement>(null);
  const brk = settings && teachers.length ? breakOf(scheduleFor(settings, teachers[0].level)) : null; // one level per grid
  const current = gridCurrentIndex(starts, now, end, brk);
  const breakCol = breakColumn(starts, brk);

  useEffect(() => {
    const col = scroller.current?.querySelector<HTMLElement>(`[data-col="${current}"]`);
    const sticky = scroller.current?.querySelector<HTMLElement>('thead th')?.offsetWidth ?? 0;
    if (col && scroller.current) scroller.current.scrollTo({ left: Math.max(0, col.offsetLeft - sticky - col.offsetWidth) });
  }, [current]);

  const cell = (b: Booking | undefined) => {
    if (!b) return null;
    if (b.kind === 'blocked') return <Ban className="size-4" aria-hidden />;
    const tag = `${b.childClass}·${(b.childName ?? '?')[0]}`;
    return (
      <span className="flex items-center gap-0.5 text-xs font-bold">
        {b.status === 'done' && <Check className="size-3" aria-hidden />}
        {b.status === 'no_show' && <UserX className="size-3" aria-hidden />}
        {tag}
      </span>
    );
  };

  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 text-lg font-extrabold text-foreground">
        {title} <span className="text-xs font-semibold text-muted-foreground">· {lengths.map((n) => t('minutes', { n })).join(' / ')}</span>
      </h2>
      <Card className="overflow-hidden shadow-card">
        <div ref={scroller} className="max-h-[calc(100dvh-300px)] min-h-40 overflow-auto overscroll-contain">
          <table className="border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 min-w-40 border-b border-border bg-surface px-3 py-2 text-left text-xs font-bold text-muted-foreground sm:min-w-60">
                  {t('a_col_teacher')}
                </th>
                {starts.map((s, i) => (
                  <Fragment key={s}>
                  {i === breakCol && brk && <BreakHeadCell range={brk} active={inBreak(brk, now)} />}
                  <th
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
              {teachers.map((teacher) => (
                <tr key={teacher.id} className={cx(!teacher.available && 'opacity-50')}>
                  <th scope="row" className="sticky left-0 z-10 max-w-40 border-b border-border bg-surface px-3 py-1.5 text-left font-normal sm:max-w-60">
                    <span className="block truncate text-sm font-bold text-foreground">{teacher.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {teacher.level === 'sd' && `${classLabel(teacher.homeroomClass, t)} · `}
                      {teacher.available ? (teacher.room ?? '-') : t('a_t_unavailable')}
                    </span>
                  </th>
                  {starts.map((s, i) => {
                    const pre = i === breakCol && brk ? <BreakBodyCell /> : null;
                    // Past this class/teacher's own slot count: not on their schedule.
                    if (settings && !slotStarts(teacherSchedule(settings, teacher)).includes(s))
                      return <Fragment key={s}>{pre}<td className="border-b border-border p-0.5" aria-hidden /></Fragment>;
                    const b = map.get(`${teacher.id}|${s}`);
                    return (
                      <Fragment key={s}>
                      {pre}
                      <td className={cx('border-b border-border p-0.5', i === current && 'bg-highlight-tint')}>
                        <button
                          type="button"
                          onClick={() => onOpen(teacher.id, s)}
                          aria-label={`${teacher.name} ${fmtTime(s)}: ${
                            b ? (b.kind === 'blocked' ? t('st_blocked') : `${b.childName} ${b.childClass}`) : t('st_available')
                          }`}
                          className={cx(
                            'flex h-9 w-14 items-center justify-center rounded-[10px] transition-[box-shadow,transform] duration-200 hover:ring-2 hover:ring-action',
                            !b && 'bg-surface ring-1 ring-inset ring-status-available-border',
                            b?.kind === 'blocked' && 'bg-status-taken-bg text-muted-foreground ring-1 ring-inset ring-status-taken-border [--tw-ring-style:dashed]',
                            b?.kind === 'booking' && b.status === 'booked' && 'bg-action text-on-primary',
                            b?.kind === 'booking' && b.status === 'done' && 'bg-status-done-dot text-on-primary',
                            b?.kind === 'booking' && b.status === 'no_show' && 'bg-tone-coral text-on-tone-coral',
                          )}
                        >
                          {cell(b)}
                        </button>
                      </td>
                      </Fragment>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}
