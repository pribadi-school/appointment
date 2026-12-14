/** Event date, slot times/length per level (SMP–SMA and SD), the booking open/close switch, the teacher PIN, and maintenance. */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Backpack, Coffee, GraduationCap, KeyRound, LogOut, Presentation, RotateCcw, ShieldAlert, Trash2, Users } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { useToast } from '../../components/Toast';
import { Button, Card, Field, FieldError, IconTile, Notice, Segmented, SelectField, Switch } from '../../components/ui';
import { api } from '../../lib/api';
import type { MaintenanceAction } from '../../lib/api/api';
import { resetDemo } from '../../lib/api/demoApi';
import { useI18n, type MessageKey } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { fmtDate, fmtDay, fmtRange, scheduleFor, slotStarts } from '../../lib/time';
import { classLabel } from '../../lib/teachers';
import { errorCode, type BreakDays, type ErrorCode, type Level, type Settings, type Teacher } from '../../lib/types';
import { OwnScheduleFields, OwnSchedulePreview, type Own } from './OwnSchedule';
import { useAdmin } from './AdminPage';

export function SettingsTab() {
  const { t, lang } = useI18n();
  const { settings } = useLive();
  const { token, run } = useAdmin();
  const [f, setF] = useState<Settings | null>(settings);
  const [busy, setBusy] = useState(false);
  useEffect(() => setF(settings), [settings]);
  if (!f || !settings) return null;

  // Each level's break: both empty, or both set with start < end.
  const breakOk = breakValid(f.breakStart, f.breakEnd) && breakValid(f.sdBreakStart, f.sdBreakEnd);
  const secondOk = !f.smpSecondDate || (/^\d{4}-\d{2}-\d{2}$/.test(f.smpSecondDate) && f.smpSecondDate !== f.eventDate);
  const slcOk = (f.slcStart === null) === (f.slcMinutes === null);
  const valid = slcOk && f.dayStart < f.dayEnd && f.sdDayStart < f.sdDayEnd && /^\d{4}-\d{2}-\d{2}$/.test(f.eventDate) && breakOk && secondOk;
  const changed = JSON.stringify(f) !== JSON.stringify(settings);

  return (
    <div className="space-y-5">
      <Card className="space-y-5 p-5 shadow-card">
        {/* Desktop: date and the booking switch side by side, then the two levels side by side. */}
        <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
          <div className="space-y-2">
            <Field label={t('a_s_date')} type="date" value={f.eventDate} onChange={(e) => setF({ ...f, eventDate: e.target.value })} hint={t('a_s_dateNote')} />
            {valid && <p className="text-sm font-semibold text-foreground">{fmtDate(f.eventDate, lang)}</p>}
          </div>
          <div className="space-y-2 lg:mt-7">
            {/* One booking switch per level */}
            {(['smp_sma', 'sd'] as const).map((level) => {
              const key = level === 'sd' ? 'sdBookingOpen' : 'bookingOpen';
              const label = `${t('a_s_open')} · ${t(level === 'sd' ? 'lvl_sd' : 'lvl_smp')}`;
              return (
                <div key={level} className="flex items-center justify-between gap-3 rounded-xl bg-surface-page px-4 py-3">
                  <span className="text-sm font-bold text-foreground">{label}</span>
                  <Switch checked={f[key]} onChange={(v) => setF({ ...f, [key]: v })} label={label} />
                </div>
              );
            })}
          </div>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <LevelTimes level="smp_sma" f={f} setF={setF} />
          <LevelTimes level="sd" f={f} setF={setF} />
        </div>
        <Button
          block
          loading={busy}
          disabled={!valid || !changed}
          onClick={async () => {
            setBusy(true);
            await run(() => api.adminSaveSettings(token, f), t('saved'));
            setBusy(false);
          }}
        >
          {t('save')}
        </Button>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        <GradeTimesCard />
        <div className="space-y-5">
          <TeacherPinCard />
          <MaintenanceCard />
        </div>
      </div>

      {api.mode === 'demo' && (
        <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={resetDemo}>
          {t('a_s_resetDemo')}
        </Button>
      )}
    </div>
  );
}

const breakValid = (a: string | null | undefined, b: string | null | undefined) => (!a && !b) || (!!a && !!b && a < b);

/** Start, end and slot length for one level, its optional break, and a preview of the resulting slots. */
function LevelTimes({ level, f, setF }: { level: Level; f: Settings; setF: (s: Settings) => void }) {
  const { t, lang } = useI18n();
  const keys = level === 'sd' ? (['sdDayStart', 'sdDayEnd', 'sdSlotMinutes'] as const) : (['dayStart', 'dayEnd', 'slotMinutes'] as const);
  const pauseKey = level === 'sd' ? 'sdPauseMinutes' : 'pauseMinutes';
  const brkKeys = level === 'sd' ? (['sdBreakStart', 'sdBreakEnd'] as const) : (['breakStart', 'breakEnd'] as const);
  const sch = scheduleFor(f, level);
  const starts = sch.dayStart < sch.dayEnd && /^\d{4}-\d{2}-\d{2}$/.test(f.eventDate) ? slotStarts({ ...sch, dates: undefined, breakDates: undefined }) : []; // one day's slots (with the break)
  // SMP–SMA with two days: the break can be on one of them only.
  const twoDays = level === 'smp_sma' && !!f.smpSecondDate && /^\d{4}-\d{2}-\d{2}$/.test(f.smpSecondDate) && f.smpSecondDate !== f.eventDate;
  const dayOptions: { value: BreakDays; label: string }[] = twoDays
    ? [
        { value: 'both', label: t('a_s_breakBoth') },
        ...([['event', f.eventDate], ['second', f.smpSecondDate!]] as const)
          .slice()
          .sort((a, b) => a[1].localeCompare(b[1]))
          .map(([value, date]) => ({ value, label: fmtDay(date, lang) })),
      ]
    : [];
  return (
    <fieldset className="space-y-4 rounded-card border border-border p-5">
      <legend className="flex items-center gap-2.5 px-1 text-base font-extrabold text-foreground">
        <IconTile tone={level === 'sd' ? 'amber' : 'blue'} className="size-9 rounded-[10px]">
          {level === 'sd' ? <Backpack className="size-[18px]" /> : <GraduationCap className="size-[18px]" />}
        </IconTile>
        {t(level === 'sd' ? 'a_s_sdTitle' : 'a_s_smpTitle')}
      </legend>
      {level === 'smp_sma' && (
        <div className="space-y-2 border-b border-border pb-4">
          <Field
            label={t('a_s_second')}
            type="date"
            value={f.smpSecondDate ?? ''}
            onChange={(e) => setF({ ...f, smpSecondDate: e.target.value || null })}
            hint={t('a_s_secondNote')}
          />
          {f.smpSecondDate && /^\d{4}-\d{2}-\d{2}$/.test(f.smpSecondDate) && f.smpSecondDate !== f.eventDate && (
            <p className="text-sm font-semibold text-foreground">{fmtDate(f.smpSecondDate, lang)}</p>
          )}
          {f.smpSecondDate === f.eventDate && <FieldError>{t('a_s_secondSame')}</FieldError>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('a_s_start')} type="time" step={300} value={sch.dayStart} onChange={(e) => setF({ ...f, [keys[0]]: e.target.value })} />
        <Field label={t('a_s_end')} type="time" step={300} value={sch.dayEnd} onChange={(e) => setF({ ...f, [keys[1]]: e.target.value })} />
      </div>
      <SelectField
        label={t('a_s_length')}
        value={String(sch.slotMinutes)}
        onChange={(v) => setF({ ...f, [keys[2]]: Number(v) })}
        options={[5, 10, 15, 20, 30].map((m) => ({
          value: String(m),
          label: t('minutes', { n: m }),
        }))}
      />
      <div>
        <SelectField
          label={t('a_s_pause')}
          value={String(sch.pauseMinutes)}
          onChange={(v) => setF({ ...f, [pauseKey]: Number(v) })}
          options={[...new Set([0, 1, 2, 3, 5, 10, 15, sch.pauseMinutes])]
            .sort((a, b) => a - b)
            .map((m) => ({ value: String(m), label: m === 0 ? t('a_s_pauseNone') : t('minutes', { n: m }) }))}
        />
        <p className="mt-1.5 text-sm text-muted-foreground">{t('a_s_pauseNote')}</p>
      </div>
      {level === 'smp_sma' && (
        // Homeroom teachers run the Student Led Conference on their own timetable.
        <div className="space-y-3 border-t border-border pt-4">
          <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
            <IconTile tone="amber" className="size-8 rounded-[10px]">
              <Presentation className="size-4" />
            </IconTile>
            {t('a_s_slcTitle')}
          </p>
          <p className="text-sm text-muted-foreground">{t('a_s_slcNote')}</p>
          <div className="grid grid-cols-2 gap-4">
            <Field
              label={t('a_s_start')}
              type="time"
              step={300}
              value={f.slcStart ?? ''}
              disabled={!f.slcMinutes}
              onChange={(e) => setF({ ...f, slcStart: e.target.value || null })}
            />
            <SelectField
              label={t('a_s_length')}
              value={String(f.slcMinutes ?? 0)}
              onChange={(v) => setF({ ...f, slcMinutes: Number(v) || null, slcStart: Number(v) ? (f.slcStart ?? '08:00') : null })}
              options={[...new Set([0, 10, 15, 20, 30, f.slcMinutes ?? 0])]
                .sort((a, b) => a - b)
                .map((m) => ({ value: String(m), label: m === 0 ? t('a_s_slcSame') : t('minutes', { n: m }) }))}
            />
          </div>
        </div>
      )}
      <div className="space-y-3 border-t border-border pt-4">
        <p className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <IconTile tone="teal" className="size-8 rounded-[10px]">
            <Coffee className="size-4" />
          </IconTile>
          {t('a_s_breakTitle')}
        </p>
        <p className="text-sm text-muted-foreground">{t('a_s_breakNote')}</p>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t('a_s_breakStart')}
            type="time"
            step={300}
            value={sch.breakStart ?? ''}
            onChange={(e) => setF({ ...f, [brkKeys[0]]: e.target.value || null })}
          />
          <Field
            label={t('a_s_breakEnd')}
            type="time"
            step={300}
            value={sch.breakEnd ?? ''}
            onChange={(e) => setF({ ...f, [brkKeys[1]]: e.target.value || null })}
          />
        </div>
        {twoDays && sch.breakStart && sch.breakEnd && (
          <div className="space-y-2">
            <p className="text-sm font-bold text-foreground">{t('a_s_breakDays')}</p>
            <Segmented
              label={t('a_s_breakDays')}
              value={f.breakDays ?? 'both'}
              onChange={(v) => setF({ ...f, breakDays: v })}
              options={dayOptions}
              className="grid w-full grid-cols-3 gap-1"
            />
          </div>
        )}
        {(sch.breakStart || sch.breakEnd) && (
          <Button variant="ghost" size="sm" onClick={() => setF({ ...f, [brkKeys[0]]: null, [brkKeys[1]]: null })}>
            {t('a_s_breakClear')}
          </Button>
        )}
        {!breakValid(sch.breakStart, sch.breakEnd) && <FieldError>{t('a_s_breakBad')}</FieldError>}
      </div>
      {starts.length > 0 && (
        <p className="rounded-xl bg-action-tint px-4 py-3 text-sm font-bold text-action-strong">
          {t('a_s_preview', {
            n: starts.length,
            first: fmtRange(starts[0], sch.slotMinutes),
            last: fmtRange(starts[starts.length - 1], sch.slotMinutes),
          })}
        </p>
      )}
    </fieldset>
  );
}

/** Own first slot, slot length and number of slots for each SD grade (empty = the SD times). */
function GradeTimesCard() {
  const { t } = useI18n();
  const { settings, teachers } = useLive();
  const { token, run } = useAdmin();
  const classes = useMemo(
    () => teachers.filter((x) => x.level === 'sd').sort((a, b) => (a.homeroomClass ?? '').localeCompare(b.homeroomClass ?? '')),
    [teachers],
  );
  const pick = (x: Teacher): Own => ({ level: x.level, dayStart: x.dayStart, slotMinutes: x.slotMinutes, slotCount: x.slotCount });
  const [drafts, setDrafts] = useState<Record<string, Own>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setDrafts(Object.fromEntries(classes.map((x) => [x.id, pick(x)]))), [classes]);
  if (!settings || !classes.length) return null;

  const changed = classes.filter((x) => drafts[x.id] && JSON.stringify(drafts[x.id]) !== JSON.stringify(pick(x)));

  return (
    <Card className="p-5 shadow-card">
      <div className="mb-4 flex items-start gap-3">
        <IconTile tone="amber">
          <Users className="size-5" />
        </IconTile>
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold text-foreground">{t('a_g_title')}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('a_g_intro')}</p>
        </div>
      </div>
      <ul className="divide-y divide-border">
        {classes.map((x) => {
          const own = drafts[x.id] ?? pick(x);
          return (
            <li key={x.id} className="py-4 first:pt-0">
              <p className="mb-3 flex items-center gap-3 font-extrabold text-foreground">
                {/* Grade number drawn by CSS, so the row's text still starts with "Grade 1". */}
                <span aria-hidden data-n={x.homeroomClass ?? '?'} className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-tone-amber text-on-tone-amber before:content-[attr(data-n)]" />
                <span className="min-w-0">
                  <span className="block">{classLabel(x.homeroomClass, t)}</span>
                  <span className="block truncate text-xs font-normal text-muted-foreground">{x.name}</span>
                </span>
              </p>
              <OwnScheduleFields settings={settings} value={own} onChange={(v) => setDrafts((d) => ({ ...d, [x.id]: v }))} />
              <div className="mt-2">
                <OwnSchedulePreview settings={settings} value={own} />
              </div>
            </li>
          );
        })}
      </ul>
      <Button
        block
        loading={busy}
        disabled={!changed.length}
        onClick={async () => {
          setBusy(true);
          // One save per changed grade; the database refuses times that would strand a booking.
          await run(async () => {
            for (const x of changed) await api.adminSaveTeacher(token, { ...x, ...drafts[x.id] });
          }, t('saved'));
          setBusy(false);
        }}
      >
        {t('a_g_save')}
      </Button>
    </Card>
  );
}

/** Change the PIN all teachers share. Asks for the admin password again; signs every teacher out. */
function TeacherPinCard() {
  const { t, errorText } = useI18n();
  const toast = useToast();
  const { token } = useAdmin();
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.adminSetTeacherPin(token, password, pin);
      toast(t('a_pin_saved'), 'success');
      setPin('');
    } catch (err) {
      setError(errorCode(err));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <Card className="p-5 shadow-card">
      <div className="mb-4 flex items-start gap-3">
        <IconTile tone="violet">
          <KeyRound className="size-5" />
        </IconTile>
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold text-foreground">{t('a_pin_title')}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('a_pin_intro')}</p>
        </div>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label={t('a_pin_new')}
          hint={t('a_pin_newHint')}
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]*"
          maxLength={10}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        <Field label={t('a_password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <Notice tone="error">{errorText(error)}</Notice>}
        <Button type="submit" block loading={busy} disabled={pin.length < 4 || !password} icon={<KeyRound className="size-4" aria-hidden />}>
          {t('a_pin_save')}
        </Button>
      </form>
    </Card>
  );
}

const ACTIONS: {
  id: MaintenanceAction;
  label: MessageKey;
  hint: MessageKey;
  icon: typeof LogOut;
}[] = [
  {
    id: 'sign_out_teachers',
    label: 'a_m_signOutTeachers',
    hint: 'a_m_signOutTeachersHint',
    icon: LogOut,
  },
  {
    id: 'sign_out_all',
    label: 'a_m_signOutAll',
    hint: 'a_m_signOutAllHint',
    icon: Users,
  },
  {
    id: 'clear_bookings',
    label: 'a_m_clearBookings',
    hint: 'a_m_clearBookingsHint',
    icon: Trash2,
  },
];

/** Sign everyone out or wipe all bookings. Every action asks for the admin password again. */
function MaintenanceCard() {
  const { t, errorText } = useI18n();
  const toast = useToast();
  const { token, refresh } = useAdmin();
  const [action, setAction] = useState<(typeof ACTIONS)[number] | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  const close = () => {
    setAction(null);
    setPassword('');
    setError(null);
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      const n = await api.adminMaintenance(token, password, action.id);
      toast(t('a_m_done', { n }), 'success');
      close();
      refresh();
    } catch (err) {
      setError(errorCode(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5 shadow-card">
      <div className="mb-4 flex items-start gap-3">
        <IconTile tone="coral">
          <ShieldAlert className="size-5" />
        </IconTile>
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold text-foreground">{t('a_m_title')}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('a_m_intro')}</p>
        </div>
      </div>
      <ul className="space-y-3">
        {ACTIONS.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-page px-4 py-3">
            <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t(a.hint)}</p>
            <Button
              size="sm"
              variant={a.id === 'clear_bookings' ? 'coral' : 'outline'}
              icon={<a.icon className="size-4" aria-hidden />}
              onClick={() => setAction(a)}
            >
              {t(a.label)}
            </Button>
          </li>
        ))}
      </ul>

      <BottomSheet open={Boolean(action)} onClose={close} title={t('a_m_confirmTitle')}>
        {action && (
          <form onSubmit={confirm} className="space-y-4">
            <p className="text-sm text-foreground">
              <span className="font-semibold">{t(action.label)}:</span> {t(action.hint)}
            </p>
            <Field
              label={t('a_password')}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <Notice tone="error">{errorText(error)}</Notice>}
            <Button type="submit" block loading={busy} disabled={!password} variant={action.id === 'clear_bookings' ? 'danger' : 'primary'}>
              {t('a_m_confirm')}
            </Button>
          </form>
        )}
      </BottomSheet>
    </Card>
  );
}
