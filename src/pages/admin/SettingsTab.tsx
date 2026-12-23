/** Event settings: a tab per level (booking switch, days with their own times, SLC / grade times) and Other (teacher PIN, maintenance). */
import { DEMO } from '../../components/SchoolSignIn';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, RotateCcw, ShieldAlert, Trash2, Users } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { useToast } from '../../components/Toast';
import { Button, Card, Field, IconTile, Notice, Segmented } from '../../components/ui';
import { api } from '../../lib/api';
import type { MaintenanceAction } from '../../lib/api/api';
import { resetDemo } from '../../lib/api/demoApi';
import { useI18n, type MessageKey } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { classLabel } from '../../lib/teachers';
import { errorCode, type ErrorCode, type Teacher } from '../../lib/types';
import { OwnScheduleFields, OwnSchedulePreview, type Own } from './OwnSchedule';
import { LevelSettings } from './EventDays';
import { useAdmin } from './AdminPage';

type Section = 'sd' | 'smp_sma' | 'other';

export function SettingsTab() {
  const { t } = useI18n();
  const [section, setSection] = useState<Section>('sd');
  return (
    <div className="space-y-5">
      <Segmented<Section>
        label={t('a_tab_settings')}
        value={section}
        onChange={setSection}
        options={[
          { value: 'sd', label: t('home_sd') },
          { value: 'smp_sma', label: t('a_s_tabSmp') },
          { value: 'other', label: t('a_s_tabOther') },
        ]}
        className="grid w-full max-w-xl grid-cols-3 gap-1"
      />
      {section === 'sd' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
          <LevelSettings level="sd" />
          <GradeTimesCard />
        </div>
      )}
      {section === 'smp_sma' && (
        <div className="max-w-2xl">
          <LevelSettings level="smp_sma" />
        </div>
      )}
      {section === 'other' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
          {DEMO && <TeacherPinCard />}
          <div className="space-y-5">
            {!DEMO && <AdminsCard />}
            <MaintenanceCard />
            {api.mode === 'demo' && (
              <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={resetDemo}>
                {t('a_s_resetDemo')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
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

/** Who may open the admin page. */
function AdminsCard() {
  const { t } = useI18n();
  const { token, run } = useAdmin();
  const [list, setList] = useState<{ email: string; fixed: boolean }[]>([]);
  const [email, setEmail] = useState('');
  const load = () => api.adminAccounts(token).then(setList, () => {});
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const valid = /^[^@\s,]+@pribadidepok\.sch\.id$/i.test(email.trim());

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.adminAddAccount(token, email.trim()), t('saved'))) setEmail('');
    await load();
  };
  const remove = async (who: string) => {
    if (!window.confirm(t('a_ad_confirm', { email: who }))) return;
    await run(() => api.adminRemoveAccount(token, who), t('saved'));
    await load();
  };

  return (
    <Card className="p-5 shadow-card">
      <h2 className="text-lg font-extrabold text-foreground">{t('a_ad_title')}</h2>
      <p className="mt-0.5 mb-4 text-sm text-muted-foreground">{t('a_ad_intro')}</p>
      <ul className="mb-4 space-y-2">
        {list.map((a) => (
          <li key={a.email} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-page px-4 py-2.5">
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">{a.email}</span>
            {a.fixed ? (
              <span className="text-xs text-muted-foreground">{t('a_ad_fixed')}</span>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void remove(a.email)}>
                {t('a_ad_remove')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="space-y-3">
        <Field label={t('a_t_email')} type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" block disabled={!valid}>
          {t('a_ad_add')}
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
            {DEMO && <Field
              label={t('a_password')}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />}
            {error && <Notice tone="error">{errorText(error)}</Notice>}
            <Button type="submit" block loading={busy} disabled={DEMO && !password} variant={action.id === 'clear_bookings' ? 'danger' : 'primary'}>
              {t('a_m_confirm')}
            </Button>
          </form>
        )}
      </BottomSheet>
    </Card>
  );
}
