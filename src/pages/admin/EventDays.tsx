/**
 * Event settings for one level: its booking switch, its days (each with its
 * own times, edited one at a time in a sheet) and, for SMP–SMA, the Student
 * Led Conference times. Every change is saved on its own with adminSaveLevel;
 * the server refuses a change that would leave a booking off the grid.
 */
import { useState } from 'react';
import { CalendarPlus, Pencil, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { Button, Card, Field, FieldError, SelectField, Switch } from '../../components/ui';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { fmtDate, fmtRange, jakartaDate, jakartaTime, levelDays, slotStarts } from '../../lib/time';
import { bookingOpenFor, type DayInput, type EventDay, type Level, type Settings } from '../../lib/types';
import { useAdmin } from './AdminPage';
import { levelInputOf } from './levelInput';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const dot = (hhmm: string) => hhmm.replace(':', '.');
const nextDate = (date: string) => jakartaDate(jakartaTime(date, '12:00') + 86_400_000);
const daySlots = (d: DayInput) =>
  DATE_RE.test(d.date) && d.dayStart < d.dayEnd ? slotStarts({ ...d, eventDate: d.date, breakStart: d.breakStart || null, breakEnd: d.breakEnd || null }) : [];
const breakValid = (d: DayInput) => (!d.breakStart && !d.breakEnd) || (!!d.breakStart && !!d.breakEnd && d.breakStart < d.breakEnd);
const strip = ({ level: _level, ...d }: EventDay): DayInput => d;

/** Booking switch, days and (SMP–SMA) Student Led Conference times for one level. */
export function LevelSettings({ level }: { level: Level }) {
  const { t } = useI18n();
  const { settings } = useLive();
  const { token, run } = useAdmin();
  if (!settings) return null;
  const open = bookingOpenFor(settings, level);
  return (
    <div className="space-y-5">
      <Card className="flex items-center justify-between gap-3 p-5 shadow-card">
        <span className="text-sm font-bold text-foreground">{t('a_s_open')}</span>
        <Switch
          checked={open}
          label={t('a_s_open')}
          onChange={(v) => run(() => api.adminSaveLevel(token, level, levelInputOf(settings, level, { bookingOpen: v })), v ? t('a_bookingOpen') : t('a_bookingClosed'))}
        />
      </Card>
      <DayList level={level} settings={settings} />
      {level === 'smp_sma' && <SlcCard settings={settings} />}
    </div>
  );
}

function DayList({ level, settings }: { level: Level; settings: Settings }) {
  const { t, lang } = useI18n();
  const { token, run } = useAdmin();
  const days = levelDays(settings, level);
  // The day being edited (a new one has no id) and the day about to be removed.
  const [editing, setEditing] = useState<DayInput | null>(null);
  const [removing, setRemoving] = useState<EventDay | null>(null);
  const [busy, setBusy] = useState(false);
  const label = (d: { id?: string; date: string }) => {
    const i = days.findIndex((x) => x.id === d.id);
    return i >= 0 ? t('a_d_day', { n: i + 1 }) : t('a_d_new');
  };

  const save = async (list: DayInput[]) => {
    setBusy(true);
    const ok = await run(() => api.adminSaveLevel(token, level, levelInputOf(settings, level, { days: list })), t('saved'));
    setBusy(false);
    return ok;
  };

  return (
    <Card className="p-5 shadow-card">
      <h2 className="text-lg font-extrabold text-foreground">{t('a_d_title')}</h2>
      <p className="mt-0.5 mb-4 text-sm text-muted-foreground">{t(level === 'sd' ? 'a_d_introSd' : 'a_d_intro')}</p>
      <ul className="space-y-3">
        {days.map((d, i) => {
          const n = daySlots(d).length;
          return (
            <li key={d.id} className="rounded-xl border border-border p-4">
              <p className="text-xs font-bold tracking-wide text-action-strong uppercase">{t('a_d_day', { n: i + 1 })}</p>
              <p className="mt-0.5 font-extrabold text-foreground">{fmtDate(d.date, lang)}</p>
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                {[
                  `${dot(d.dayStart)} – ${dot(d.dayEnd)}`,
                  t('minutes', { n: d.slotMinutes }),
                  d.breakStart && d.breakEnd ? t('a_d_break', { from: dot(d.breakStart), to: dot(d.breakEnd) }) : t('a_d_noBreak'),
                  ...(d.pauseMinutes ? [t('a_d_pause', { n: d.pauseMinutes })] : []),
                  t('a_d_slots', { n }),
                ].join(' · ')}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing(strip(d))}>
                  {t('a_d_edit')}
                </Button>
                {days.length > 1 && (
                  <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setRemoving(d)}>
                    {t('a_d_remove')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <Button
        className="mt-4"
        variant="secondary"
        block
        icon={<CalendarPlus className="size-4" aria-hidden />}
        onClick={() => {
          // A copy of the last day, on the day after it.
          const last = days[days.length - 1];
          const { id: _id, ...copy } = strip(last);
          setEditing({ ...copy, date: nextDate(last.date) });
        }}
      >
        {t('a_d_add')}
      </Button>

      {editing && (
        <DaySheet
          key={editing.id ?? 'new'}
          title={`${label(editing)}`}
          day={editing}
          others={days.filter((d) => d.id !== editing.id).map((d) => d.date)}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (d) => {
            const list = d.id ? days.map((x) => (x.id === d.id ? d : strip(x))) : [...days.map(strip), d];
            if (await save(list)) setEditing(null);
          }}
        />
      )}

      <BottomSheet
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? t('a_d_removeTitle', { day: `${label(removing)} · ${fmtDate(removing.date, lang)}` }) : ''}
        footer={
          <div className="flex gap-3">
            <Button variant="secondary" block onClick={() => setRemoving(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              block
              loading={busy}
              onClick={async () => {
                if (removing && (await save(days.filter((x) => x.id !== removing.id).map(strip)))) setRemoving(null);
              }}
            >
              {t('a_d_remove')}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-muted-foreground">{t('a_d_removeNote')}</p>
      </BottomSheet>
    </Card>
  );
}

/** Edit one day: date, times, slot length, pause and break, with a live preview. */
function DaySheet({ title, day, others, busy, onClose, onSave }: {
  title: string;
  day: DayInput;
  others: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (d: DayInput) => void;
}) {
  const { t, lang } = useI18n();
  const [d, setD] = useState<DayInput>(day);
  const starts = daySlots(d);
  const dateOk = DATE_RE.test(d.date);
  const sameDate = others.includes(d.date);
  const timesOk = d.dayStart < d.dayEnd;
  const valid = dateOk && !sameDate && timesOk && breakValid(d);
  return (
    <BottomSheet
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" block onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button block loading={busy} disabled={!valid} onClick={() => onSave({ ...d, breakStart: d.breakStart || null, breakEnd: d.breakEnd || null })}>
            {t('save')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Field label={t('a_d_date')} type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} hint={day.id ? t('a_d_dateNote') : undefined} />
          {dateOk && <p className="text-sm font-semibold text-foreground">{fmtDate(d.date, lang)}</p>}
          {sameDate && <FieldError>{t('a_d_sameDate')}</FieldError>}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('a_s_start')} type="time" step={300} value={d.dayStart} onChange={(e) => setD({ ...d, dayStart: e.target.value })} />
          <Field label={t('a_s_end')} type="time" step={300} value={d.dayEnd} onChange={(e) => setD({ ...d, dayEnd: e.target.value })} />
        </div>
        {!timesOk && <FieldError>{t('a_d_timesBad')}</FieldError>}
        <div className="grid grid-cols-2 gap-4">
          <SelectField
            label={t('a_s_length')}
            value={String(d.slotMinutes)}
            onChange={(v) => setD({ ...d, slotMinutes: Number(v) })}
            options={[...new Set([5, 10, 15, 20, 30, d.slotMinutes])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: t('minutes', { n: m }) }))}
          />
          <SelectField
            label={t('a_s_pause')}
            value={String(d.pauseMinutes)}
            onChange={(v) => setD({ ...d, pauseMinutes: Number(v) })}
            options={[...new Set([0, 1, 2, 3, 5, 10, 15, d.pauseMinutes])]
              .sort((a, b) => a - b)
              .map((m) => ({ value: String(m), label: m === 0 ? t('a_s_pauseNone') : t('minutes', { n: m }) }))}
          />
        </div>
        <div className="space-y-3 border-t border-border pt-4">
          <p className="text-sm font-extrabold text-foreground">{t('a_s_breakTitle')}</p>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('a_s_breakStart')} type="time" step={300} value={d.breakStart ?? ''} onChange={(e) => setD({ ...d, breakStart: e.target.value || null })} />
            <Field label={t('a_s_breakEnd')} type="time" step={300} value={d.breakEnd ?? ''} onChange={(e) => setD({ ...d, breakEnd: e.target.value || null })} />
          </div>
          {(d.breakStart || d.breakEnd) && (
            <Button variant="ghost" size="sm" onClick={() => setD({ ...d, breakStart: null, breakEnd: null })}>
              {t('a_s_breakClear')}
            </Button>
          )}
          {!breakValid(d) && <FieldError>{t('a_s_breakBad')}</FieldError>}
        </div>
        {starts.length > 0 && (
          <p className="rounded-xl bg-action-tint px-4 py-3 text-sm font-bold text-action-strong">
            {t('a_s_preview', { n: starts.length, first: fmtRange(starts[0], d.slotMinutes), last: fmtRange(starts[starts.length - 1], d.slotMinutes) })}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}

/** SMP–SMA homeroom teachers' own timetable (Student Led Conference), the same on every day. */
function SlcCard({ settings }: { settings: Settings }) {
  const { t } = useI18n();
  const { token, run } = useAdmin();
  const [start, setStart] = useState<string | null>(settings.slcStart);
  const [minutes, setMinutes] = useState<number | null>(settings.slcMinutes);
  const [busy, setBusy] = useState(false);
  const changed = start !== settings.slcStart || minutes !== settings.slcMinutes;
  return (
    <Card className="space-y-3 p-5 shadow-card">
      <h2 className="text-lg font-extrabold text-foreground">{t('a_s_slcTitle')}</h2>
      <p className="text-sm text-muted-foreground">{t('a_s_slcNote')}</p>
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('a_s_start')} type="time" step={300} value={start ?? ''} disabled={!minutes} onChange={(e) => setStart(e.target.value || null)} />
        <SelectField
          label={t('a_s_length')}
          value={String(minutes ?? 0)}
          onChange={(v) => {
            setMinutes(Number(v) || null);
            setStart(Number(v) ? (start ?? '08:00') : null);
          }}
          options={[...new Set([0, 10, 15, 20, 30, minutes ?? 0])]
            .sort((a, b) => a - b)
            .map((m) => ({ value: String(m), label: m === 0 ? t('a_s_slcSame') : t('minutes', { n: m }) }))}
        />
      </div>
      <Button
        block
        loading={busy}
        disabled={!changed || (start === null) !== (minutes === null)}
        onClick={async () => {
          setBusy(true);
          await run(() => api.adminSaveLevel(token, 'smp_sma', levelInputOf(settings, 'smp_sma', { slcStart: start, slcMinutes: minutes })), t('saved'));
          setBusy(false);
        }}
      >
        {t('save')}
      </Button>
    </Card>
  );
}
