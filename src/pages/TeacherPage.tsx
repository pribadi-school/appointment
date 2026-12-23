/**
 * Teacher view: pick your name, enter the shared teacher PIN, see your own consultations
 * with parent details. Mark Done / No-show on the day. The current slot is
 * highlighted from the clock and scrolled into view. Each consultation has a
 * Notes button: private notes saved on the server (private.teacher_notes), seen
 * by this teacher and the admin only, never by parents.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Ban, CalendarCheck, Plus, CalendarDays, Check, ChevronDown, Clock, LogOut, MapPin, MessageCircle, NotebookPen, Search, UserX } from 'lucide-react';
import { BottomSheet } from '../components/BottomSheet';
import { classesFor } from '../lib/types';
import { Header } from '../components/Header';
import { DEMO, SchoolSignIn } from '../components/SchoolSignIn';
import { useToast } from '../components/Toast';
import { Avatar, Button, Field, Notice, PulseDot, SelectField, Skeleton, StatusPill, cx, toneFor } from '../components/ui';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useLive, useNow } from '../lib/live';
import { formatPhone } from '../lib/phone';
import { KEYS, load, save } from '../lib/storage';
import { avatarText, classLabel } from '../lib/teachers';
import { breakOf, fmtDate, fmtRange, jakartaDate, teacherMinutes, teacherSchedule, teacherSlots } from '../lib/time';
import { BreakMarker, breakBetween } from '../components/BreakMarker';
import { DayTabs, defaultDay } from '../components/DayTabs';
import { errorCode, type Booking, type ErrorCode, type Session, type Teacher } from '../lib/types';
import { waLink } from '../lib/whatsapp';

export default function TeacherPage() {
  const [session, setSession] = useState<Session | null>(() => {
    const s = load<Session | null>(KEYS.teacherSession, null);
    return s && s.expiresAt > Date.now() ? s : null;
  });
  const signIn = (s: Session) => {
    save(KEYS.teacherSession, s);
    setSession(s);
  };
  const signOut = useCallback(() => {
    if (session) api.logout(session.token).catch(() => {});
    save(KEYS.teacherSession, null);
    setSession(null);
  }, [session]);
  // Coming back from the school sign-in replaces whoever was signed in on this device.
  const fromSchool = new URLSearchParams(window.location.search).get('sso') === '1';
  return session && !fromSchool ? <TeacherSchedule session={session} onSignOut={signOut} /> : <TeacherLogin onSignIn={signIn} />;
}

function TeacherLogin({ onSignIn }: { onSignIn: (s: Session) => void }) {
  const { t, errorText } = useI18n();
  const { teachers, loading } = useLive();
  const [teacherId, setTeacherId] = useState<string | null>(() => load<string | null>(KEYS.lastTeacher, null));
  const [sheet, setSheet] = useState(false);
  const [query, setQuery] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const teacher = teachers.find((x) => x.id === teacherId);
  const list = teachers.filter((x) => !query || x.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  // Two groups, SD first (SD classes in grade order), then SMP–SMA by name.
  const groups = [
    { key: 'sd', title: t('lvl_sd'), items: list.filter((x) => x.level === 'sd').sort((a, b) => Number(a.homeroomClass) - Number(b.homeroomClass)) },
    { key: 'smp_sma', title: t('lvl_smp'), items: list.filter((x) => x.level !== 'sd') },
  ].filter((g) => g.items.length > 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!teacherId) return setSheet(true);
    setBusy(true);
    setError(null);
    try {
      const s = await api.teacherLogin(teacherId, pin);
      save(KEYS.lastTeacher, teacherId);
      onSignIn({ ...s, teacherId });
    } catch (err) {
      setError(errorCode(err));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh">
      <Header title={t('nav_teacher')} />
      <main className="mx-auto max-w-md px-4 pt-8 pb-16 md:max-w-[980px] md:pt-16">
        <div className="md:grid md:grid-cols-[1.1fr_1fr] md:overflow-hidden md:rounded-hero md:bg-surface md:shadow-float">
        {/* Blue side panel (design T1), decorative; wide screens only. */}
        <div className="relative hidden min-h-[420px] overflow-hidden bg-action md:flex md:flex-col md:justify-end">
          <div aria-hidden className="absolute -top-16 -right-16 size-[260px] rounded-full bg-hero-circle" />
          <div aria-hidden className="absolute top-12 left-10 size-[72px] rotate-[-10deg] rounded-[20px] bg-highlight" />
          <div aria-hidden className="absolute top-[110px] left-[140px] size-10 rounded-full bg-live" />
          <div aria-hidden className="absolute right-6 bottom-40 size-14 rotate-[20deg] rounded-[16px] bg-confetti-violet" />
          <div className="relative p-10">
            <p className="text-[28px] leading-tight font-extrabold text-on-primary">{t('tv_welcome')}</p>
            <p className="mt-2 max-w-[260px] text-[15px] leading-[22px] text-on-hero-soft">{t('tv_welcomeSub')}</p>
          </div>
        </div>
        <div className="md:p-10">
        <h1 className="text-2xl font-extrabold md:text-[28px]">{t('tv_title')}</h1>
        <p className="mt-1 mb-6 text-sm leading-[21px] text-muted-foreground">{t('tv_intro')}</p>
        <SchoolSignIn as="teacher" onSignIn={onSignIn} />
        {DEMO && <form onSubmit={submit} className="space-y-[18px]">
          <div>
            <span id="tname" className="mb-2 block text-sm font-bold text-foreground">
              {t('tv_name')}
            </span>
            <button
              type="button"
              aria-labelledby="tname tname-v"
              aria-haspopup="dialog"
              onClick={() => setSheet(true)}
              disabled={loading}
              className="flex h-[52px] w-full items-center justify-between gap-2 rounded-control border-[1.5px] border-border-strong bg-surface px-4 text-left transition-colors duration-150 hover:border-action"
            >
              <span id="tname-v" className={cx('truncate', teacher ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
                {teacher?.name ?? t('tv_chooseName')}
              </span>
              <ChevronDown className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </div>
          <Field
            label={t('tv_pin')}
            hint={t('tv_pinHint')}
            type="password"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={10}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            className="[&_input]:text-center [&_input]:text-xl [&_input]:tracking-[0.4em]"
          />
          {error && <Notice tone="error">{errorText(error)}</Notice>}
          <Button type="submit" block loading={busy} disabled={!teacherId || pin.length < 4}>
            {t('tv_signIn')}
          </Button>
        </form>}
        </div>
        </div>
      </main>

      <BottomSheet open={sheet} onClose={() => setSheet(false)} title={t('tv_chooseName')}>
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('tv_searchNames')}
            aria-label={t('tv_searchNames')}
            className="h-12 w-full rounded-control border-[1.5px] border-border-strong bg-surface pr-3 pl-9 text-base outline-none focus:border-action focus:ring-1 focus:ring-action"
          />
        </div>
        {groups.map((g) => (
          <section key={g.key} aria-labelledby={`tg-${g.key}`} className="mb-3 last:mb-0">
            <h3 id={`tg-${g.key}`} className="sticky top-0 z-[1] bg-surface py-1.5 text-xs font-extrabold tracking-[0.06em] text-muted-foreground uppercase">
              {g.title}
            </h3>
            <ul className="-mx-2">
              {g.items.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherId(x.id);
                      setSheet(false);
                      setError(null);
                    }}
                    className={cx('flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-page', x.id === teacherId && 'bg-action-tint')}
                  >
                    <Avatar text={avatarText(x)} size="sm" muted={!x.available} tone={x.level === 'sd' ? 'amber' : toneFor(x.name)} />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground">{x.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {x.level === 'sd' ? classLabel(x.homeroomClass, t) : (x.subject ?? x.role ?? '')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </BottomSheet>
    </div>
  );
}

function TeacherSchedule({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const { t, lang, errorText } = useI18n();
  const toast = useToast();
  const { teachers, settings, version } = useLive();
  const { now } = useNow(15_000);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const currentRow = useRef<HTMLLIElement>(null);
  const scrolled = useRef(false);
  const teacher = teachers.find((x) => x.id === session.teacherId);
  // Private notes per booking (this teacher + admin only).
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteFor, setNoteFor] = useState<Booking | null>(null);
  const [bookAt, setBookAt] = useState<number | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const saveNote = async (id: string, text: string) => {
    setSavingNote(true);
    try {
      await api.teacherSetNote(session.token, id, text);
      setNotes((n) => {
        const next = { ...n };
        if (text.trim()) next[id] = text.trim();
        else delete next[id];
        return next;
      });
      toast(t('tv_notesSaved'), 'success');
      setNoteFor(null);
    } catch (e) {
      toast(errorText(errorCode(e)), 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const fetchSchedule = useCallback(async () => {
    try {
      const [list, saved] = await Promise.all([api.teacherSchedule(session.token), api.teacherNotes(session.token)]);
      // Notes written earlier on this phone (before notes were saved on the
      // server): upload them once, then forget the local copy.
      const localKey = `${KEYS.teacherNotes}.${session.teacherId}`;
      const local = load<Record<string, string>>(localKey, {});
      for (const [id, text] of Object.entries(local)) {
        if (!saved[id] && list.some((b) => b.id === id)) {
          await api.teacherSetNote(session.token, id, text);
          saved[id] = text;
        }
      }
      if (Object.keys(local).length) save(localKey, null);
      setBookings(list);
      setNotes(saved);
      setError(null);
    } catch (e) {
      const code = errorCode(e);
      if (code === 'SESSION_EXPIRED') {
        toast(errorText(code), 'error');
        onSignOut();
      } else setError(code);
    }
  }, [session.token, session.teacherId, onSignOut, toast, errorText]);

  useEffect(() => {
    fetchSchedule();
  }, [fetchSchedule, version]);

  // The teacher's own level decides the times (SD and SMP–SMA differ).
  // Every day of the teacher's level; each day has its own times and slot length.
  const starts = useMemo(() => (settings && teacher ? teacherSlots(settings, teacher) : []), [settings, teacher]);
  const minutesAt = (s: number) => (settings && teacher ? teacherMinutes(settings, teacher, s) : 10);
  const current = starts.findIndex((s) => now >= s && now < s + minutesAt(s) * 60_000);
  const dates = useMemo(() => [...new Set(starts.map(jakartaDate))], [starts]);
  const dayCount = dates.length;
  // One day at a time (tabs); starts on today, else the next day.
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const shownDay = pickedDay && dates.includes(pickedDay) ? pickedDay : dates.length ? defaultDay(dates, jakartaDate(now)) : null;
  const byStart = useMemo(() => new Map((bookings ?? []).map((b) => [b.slotStart, b])), [bookings]);
  const rows = useMemo(() => starts.map((s, i) => ({ s, i })).filter((r) => !shownDay || jakartaDate(r.s) === shownDay), [starts, shownDay]);

  useEffect(() => {
    if (bookings && !scrolled.current && currentRow.current) {
      scrolled.current = true;
      currentRow.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [bookings, current]);

  const setStatus = async (b: Booking, status: Booking['status']) => {
    setPending(b.id);
    // Optimistic update so the button feels instant.
    setBookings((list) => list?.map((x) => (x.id === b.id ? { ...x, status } : x)) ?? null);
    try {
      await api.teacherSetStatus(session.token, b.id, status);
    } catch (e) {
      toast(errorText(errorCode(e)), 'error');
      fetchSchedule();
    } finally {
      setPending(null);
    }
  };

  const real = (bookings ?? []).filter((b) => b.kind === 'booking');
  const doneCount = real.filter((b) => b.status !== 'booked').length;

  return (
    <div className="min-h-dvh">
      <Header title={t('nav_teacher')} />
      <main className="mx-auto max-w-3xl px-4 pt-5 pb-16 lg:grid lg:max-w-6xl lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-8 xl:px-8">
        {/* Wide screens: your card and numbers stay on the left while the day's list scrolls on the right. */}
        <div className="lg:sticky lg:top-20">
        {/* Blue teacher card (design T2). */}
        <section className="relative mb-4 overflow-hidden rounded-[24px] bg-action p-5 text-on-primary">
          <div aria-hidden className="absolute -top-20 -right-16 size-[200px] rounded-full bg-hero-circle" />
          <div className="relative flex items-start gap-3.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-xl leading-snug font-extrabold text-on-primary">{teacher?.name}</h1>
              <p className="mt-0.5 flex items-center gap-1 text-sm text-on-hero-soft">
                <MapPin className="size-3.5" aria-hidden />
                {teacher?.room ?? t('roomTbc')}
              </p>
              <p className="mt-0.5 text-sm font-bold text-on-primary">{t('tv_summary', { booked: real.length, done: doneCount })}</p>
            </div>
          </div>
          {/* In the teacher's own card (not the crowded phone header), on its own row. */}
          <div className="relative mt-3 flex justify-end">
            <button type="button" onClick={onSignOut} className="inline-flex min-h-11 items-center gap-2 rounded-control bg-hero-deep px-4 text-sm font-bold whitespace-nowrap text-on-primary transition-colors duration-150 hover:bg-navy">
              <LogOut className="size-4" aria-hidden />
              {t('tv_signOut')}
            </button>
          </div>
        </section>

        {bookings && settings && (
          <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:mb-0 lg:grid-cols-2">
            {[
              { label: t('a_stat_booked'), value: real.length, tone: 'bg-tone-blue text-on-tone-blue', icon: CalendarCheck },
              { label: t('a_stat_done'), value: real.filter((b) => b.status === 'done').length, tone: 'bg-tone-green text-on-tone-green', icon: Check },
              { label: t('a_stat_noShow'), value: real.filter((b) => b.status === 'no_show').length, tone: 'bg-tone-coral text-on-tone-coral', icon: UserX },
              { label: t('a_stat_free'), value: Math.max(0, starts.length - (bookings?.length ?? 0)), tone: 'bg-tone-amber text-on-tone-amber', icon: Clock },
            ].map(({ label, value, tone }) => (
              <div key={label} className={cx('flex items-center gap-3 rounded-2xl px-3.5 py-3', tone)}>
                
                <span className="min-w-0">
                  <span className="block text-xl leading-6 font-extrabold tabular-nums">{value}</span>
                  <span className="block truncate text-xs font-bold">{label}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        </div>

        <div className="min-w-0">
        {error && <Notice tone="error" action={<Button size="sm" variant="ghost" onClick={fetchSchedule}>{t('retry')}</Button>}>{errorText(error)}</Notice>}

        {!bookings || !settings ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 rounded-lg" />)}
          </div>
        ) : (
          <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            {shownDay && <DayTabs dates={dates} value={shownDay} onChange={setPickedDay} className="w-full sm:w-auto" />}
          </div>
          <ol className="space-y-2">
            {rows.map(({ s, i }, k) => {
              const b = byStart.get(s);
              const isNow = i === current;
              const minutes = minutesAt(s);
              const past = s + minutes * 60_000 <= now;
              const day = jakartaDate(s);
              const brk = settings && teacher ? breakOf(teacherSchedule(settings, teacher, day)) : null;
              // Several days: a heading where each day starts.
              const newDay = dayCount > 1 && (k === 0 || jakartaDate(rows[k - 1].s) !== day);
              return (
                <Fragment key={s}>
                {newDay && (
                  <li className={cx('flex items-center gap-2 px-1 pb-1 text-base font-extrabold text-foreground', k > 0 && 'pt-4')}>
                    <CalendarDays className="size-[18px] text-on-tone-amber" aria-hidden />
                    <h2>{fmtDate(day, lang)}</h2>
                  </li>
                )}
                {breakBetween(brk, rows[k - 1]?.s, s) && brk && (
                  <li>
                    <BreakMarker range={brk} />
                  </li>
                )}
                <li
                  ref={isNow ? currentRow : undefined}
                  aria-current={isNow ? 'time' : undefined}
                  className={cx(
                    'flex items-center gap-3 border bg-surface transition-colors duration-150',
                    b?.kind === 'booking' ? 'rounded-[20px] p-3.5 shadow-card' : 'rounded-control px-3.5 py-2.5',
                    !b && 'group relative hover:border-action hover:bg-action-tint/50',
                    isNow ? 'border-2 border-live ring-4 ring-tone-teal' : 'border-border',
                    past && !isNow && 'opacity-75',
                  )}
                >
                  <div className={cx('w-[66px] shrink-0', b?.kind === 'booking' ? 'rounded-xl bg-action-tint py-2 text-center' : '')}>
                    <p className={cx('font-extrabold tabular-nums', b?.kind === 'booking' ? 'text-lg' : 'text-base', isNow ? 'text-foreground' : 'text-action-strong')}>{fmtRange(s, minutes).split(' – ')[0]}</p>
                    {b?.kind === 'booking' && <p className="text-[11px] font-semibold text-muted-foreground tabular-nums">– {fmtRange(s, minutes).split(' – ')[1]}</p>}
                    {isNow && (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-live px-2 py-0.5 text-[10px] font-extrabold text-on-primary uppercase">
                        <PulseDot className="[&_span]:bg-on-primary" /> {t('tv_now')}
                      </p>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    {!b ? (
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm text-muted-foreground">{t('tv_free')}</p>
                        {/* The whole row is the button; the + shows on hover (always faint on touch screens). */}
                        <button
                          type="button"
                          onClick={() => setBookAt(s)}
                          aria-label={`${t('tv_bookFree')}: ${fmtRange(s, minutes)}`}
                          className="absolute inset-0 cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-action"
                        />
                        <Plus aria-hidden className="size-5 text-action opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 max-lg:opacity-60" />
                      </div>
                    ) : b.kind === 'blocked' ? (
                      <p className="flex items-center gap-1.5 pt-0.5 text-sm font-semibold text-muted-foreground">
                        <Ban className="size-4" aria-hidden />
                        {t('tv_blocked')}
                        {b.note ? ` · ${b.note}` : ''}
                      </p>
                    ) : (
                      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-6">
                        <div>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-extrabold text-foreground">
                          {b.childName}
                          <span className="rounded-md bg-tone-violet px-1.5 py-0.5 text-[11px] font-extrabold text-on-tone-violet">{classLabel(b.childClass, t)}</span>
                        </p>
                        <p className="text-sm text-muted-foreground">{b.parentName}</p>
                        {b.phone ? (
                          <a href={waLink(b.phone)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-8 items-center gap-1 text-sm font-bold text-on-tone-green hover:underline" aria-label={`${t('tv_chat')}: ${formatPhone(b.phone)}`}>
                            <MessageCircle className="size-3.5" aria-hidden />
                            {formatPhone(b.phone)}
                          </a>
                        ) : (
                          <p className="mt-1 text-sm text-muted-foreground">{t('tv_noPhone')}</p>
                        )}
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 lg:mt-0 lg:justify-end">
                          {b.status === 'booked' ? (
                            <>
                              <Button size="sm" variant="whatsapp" onClick={() => setStatus(b, 'done')} disabled={pending === b.id} icon={<Check className="size-4" aria-hidden />}>
                                {t('tv_done')}
                              </Button>
                              <Button size="sm" variant="coral" onClick={() => setStatus(b, 'no_show')} disabled={pending === b.id} icon={<UserX className="size-4" aria-hidden />}>
                                {t('tv_noShow')}
                              </Button>
                            </>
                          ) : (
                            <>
                              <StatusPill status={b.status === 'done' ? 'done' : 'noShow'} label={b.status === 'done' ? t('st_done') : t('st_noShow')} />
                              <Button size="sm" variant="ghost" onClick={() => setStatus(b, 'booked')} disabled={pending === b.id}>
                                {t('tv_undo')}
                              </Button>
                            </>
                          )}
                          <Button size="sm" variant="outline" onClick={() => setNoteFor(b)} icon={<NotebookPen className="size-4" aria-hidden />}>
                            {t('tv_notes')}
                          </Button>
                        </div>
                        {notes[b.id] && (
                          <button
                            type="button"
                            onClick={() => setNoteFor(b)}
                            className="mt-2.5 block w-full rounded-xl border border-transparent bg-highlight-tint px-3 py-2 text-left text-sm whitespace-pre-line text-foreground transition-colors duration-150 hover:border-action lg:col-span-2"
                          >
                            {notes[b.id]}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
                </Fragment>
              );
            })}
          </ol>
          </>
        )}
        </div>
      </main>
      {bookAt !== null && teacher && (
        <BookSheet
          teacher={teacher}
          slotStart={bookAt}
          minutes={minutesAt(bookAt)}
          token={session.token}
          onClose={() => setBookAt(null)}
          onBooked={() => {
            setBookAt(null);
            fetchSchedule();
          }}
        />
      )}
      {noteFor && (
        <NoteSheet booking={noteFor} initial={notes[noteFor.id] ?? ''} saving={savingNote} onSave={(text) => saveNote(noteFor.id, text)} onClose={() => setNoteFor(null)} />
      )}
    </div>
  );
}

/** Book a free time of your own for a parent (a walk-in: phone is optional). */
function BookSheet({ teacher, slotStart, minutes, token, onClose, onBooked }: { teacher: Teacher; slotStart: number; minutes: number; token: string; onClose: () => void; onBooked: () => void }) {
  const { t, lang, errorText } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ parentName: '', childName: '', childClass: teacher.level === 'sd' ? (teacher.homeroomClass ?? '1') : '7A', phone: '' });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.teacherBook(token, { ...form, teacherId: teacher.id, slotStart, lang });
      toast(t('done_title'), 'success');
      onBooked();
    } catch (err) {
      toast(errorText(errorCode(err)), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet open onClose={onClose} title={`${t('tv_bookFree')} · ${fmtRange(slotStart, minutes)}`}>
      <form className="space-y-4" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">{fmtDate(jakartaDate(slotStart), lang)}</p>
        <Field label={t('a_col_parent')} value={form.parentName} onChange={(e) => setForm({ ...form, parentName: e.target.value })} required />
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field label={t('f_childName')} value={form.childName} onChange={(e) => setForm({ ...form, childName: e.target.value })} required />
          <SelectField
            label={t('a_col_class')}
            value={form.childClass}
            onChange={(v) => setForm({ ...form, childClass: v })}
            options={classesFor(teacher.level).map((c) => ({ value: c, label: classLabel(c, t) }))}
          />
        </div>
        <Field label={`${t('f_phone')} (${t('optional')})`} type="tel" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <Button type="submit" block loading={busy} disabled={form.parentName.trim().length < 2 || form.childName.trim().length < 2}>
          {t('c_bookNow')}
        </Button>
      </form>
    </BottomSheet>
  );
}

/** Write or edit the private note for one consultation. */
function NoteSheet({
  booking,
  initial,
  saving,
  onSave,
  onClose,
}: {
  booking: Booking;
  initial: string;
  saving: boolean;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  return (
    <BottomSheet
      open
      onClose={onClose}
      title={t('tv_notesTitle', { child: booking.childName ?? '' })}
      footer={
        <Button block loading={saving} onClick={() => onSave(text)} disabled={text.trim() === initial.trim()}>
          {t('save')}
        </Button>
      }
    >
      <label htmlFor="teacher-note" className="sr-only">
        {t('tv_notes')}
      </label>
      <textarea
        id="teacher-note"
        data-autofocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={2000}
        rows={6}
        placeholder={t('tv_notesPh')}
        className="w-full resize-y rounded-control border-[1.5px] border-border-strong bg-surface px-4 py-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus:border-action focus:ring-1 focus:ring-action"
      />
    </BottomSheet>
  );
}
