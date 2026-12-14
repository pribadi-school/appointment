/**
 * Parent booking flow, one per level:
 *   SMP–SMA: Details → Teacher → Time → Confirm → Booked!
 *   SD:      Details → Time → Confirm → Booked!  (the class decides the
 *            teachers: each SD class is one record, its two homeroom teachers)
 * The current step lives in the URL (?step=time) so the phone's back button
 * goes back one step, like a native app.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft } from 'lucide-react';
import { Header } from '../components/Header';
import { cx } from '../components/ui';
import { api } from '../lib/api';
import { useI18n, type MessageKey } from '../lib/i18n';
import { useLive } from '../lib/live';
import { KEYS, load, save } from '../lib/storage';
import { jakartaDate, levelDates } from '../lib/time';
import { levelOfClass, type BusySlot, type Level, type ParentDetails } from '../lib/types';
import { DetailsStep } from './book/DetailsStep';
import { TeacherStep } from './book/TeacherStep';
import { TimeStep } from './book/TimeStep';
import { ConfirmStep } from './book/ConfirmStep';
import { DoneStep } from './book/DoneStep';

export type Step = 'details' | 'teacher' | 'time' | 'confirm' | 'done';
const STEPS_BY_LEVEL: Record<Level, Step[]> = {
  smp_sma: ['details', 'teacher', 'time', 'confirm'],
  sd: ['details', 'time', 'confirm'],
};
const STEP_LABEL: Record<Exclude<Step, 'done'>, MessageKey> = {
  details: 'step_details',
  teacher: 'step_teacher',
  time: 'step_time',
  confirm: 'step_confirm',
};

const EMPTY: ParentDetails = { parentName: '', childName: '', childClass: '', phone: '' };

export type Flow = {
  level: Level;
  details: ParentDetails;
  setDetails: (d: ParentDetails) => void;
  teacherId: string | null;
  setTeacherId: (id: string | null) => void;
  slotStart: number | null;
  setSlotStart: (s: number | null) => void;
  busy: BusySlot[];
  refreshBusy: () => void;
  result: { id: string; code: string } | null;
  setResult: (r: { id: string; code: string } | null) => void;
  go: (s: Step, opts?: { replace?: boolean }) => void;
  /** SMP–SMA's two days: the parent's day ("2026-12-18"). Once the child has an SMP–SMA booking, that booking's day. */
  day: string | null;
  setDay: (d: string) => void;
  /** The child already has an SMP–SMA booking on this day, so every other one goes there too. */
  lockedDay: string | null;
  /** SMP–SMA runs on more than one day: the parent chooses one. */
  multiDay: boolean;
  remembered: boolean;
  forget: () => void;
};

export function BookPage({ level }: { level: Level }) {
  const { t } = useI18n();
  const { version, teachers, settings, loading } = useLive();
  const [params, setParams] = useSearchParams();
  // Remembered details; a class from the other level is dropped (name and number are kept).
  const stored = useRef(load<ParentDetails | null>(KEYS.parent, null));
  const [details, setDetailsState] = useState<ParentDetails>(() =>
    stored.current ? { ...stored.current, childClass: levelOfClass(stored.current.childClass) === level ? stored.current.childClass : '' } : EMPTY,
  );
  const [remembered, setRemembered] = useState(Boolean(stored.current?.phone));
  const [chosenTeacher, setTeacherId] = useState<string | null>(null);
  // SD: the class's record is the "teacher".
  const sdClass = level === 'sd' ? teachers.find((x) => x.level === 'sd' && x.available && x.homeroomClass === details.childClass) : undefined;
  const teacherId = level === 'sd' ? (sdClass?.id ?? null) : chosenTeacher;
  const STEPS = STEPS_BY_LEVEL[level];
  const [slotStart, setSlotStart] = useState<number | null>(null);
  const [busy, setBusy] = useState<BusySlot[]>([]);
  const [result, setResult] = useState<{ id: string; code: string } | null>(null);
  const [chosenDay, setDay] = useState<string | null>(() => load<string | null>(KEYS.parentDay, null));
  const dates = settings ? levelDates(settings, level) : [];
  // Either level may run on several days: the parent picks one, and a child already booked comes back that day.
  const multiDay = dates.length > 1;
  const levelIds = useMemo(() => new Set(teachers.filter((x) => x.level === level).map((x) => x.id)), [teachers, level]);
  const lockedDay = multiDay ? (busy.filter((b) => b.sameChild && levelIds.has(b.teacherId)).map((b) => jakartaDate(b.slotStart))[0] ?? null) : null;
  const day = !settings ? null : !multiDay ? (dates[0] ?? null) : (lockedDay ?? (chosenDay && dates.includes(chosenDay) ? chosenDay : null));
  const heading = useRef<HTMLDivElement>(null);

  const raw = params.get('step') as Step | null;
  const step: Step = raw && [...STEPS, 'done'].includes(raw) ? raw : 'details';

  const go = useCallback(
    (s: Step, opts?: { replace?: boolean }) => setParams(s === 'details' ? {} : { step: s }, { replace: opts?.replace }),
    [setParams],
  );

  const detailsComplete = Boolean(details.parentName && details.childName && details.childClass && details.phone);

  // Deep link / refresh into a later step without the data → go back.
  useEffect(() => {
    if (step === 'details' || loading) return;
    if (!detailsComplete || (multiDay && !day)) go('details', { replace: true });
    else if ((step === 'time' || step === 'confirm') && !teacherId) go(level === 'sd' ? 'details' : 'teacher', { replace: true });
    else if (step === 'confirm' && !slotStart) go('time', { replace: true });
    else if (step === 'done' && !result) go(level === 'sd' ? 'details' : 'teacher', { replace: true });
  }, [step, detailsComplete, teacherId, slotStart, result, go, level, loading, multiDay, day]);

  const setDetails = (d: ParentDetails) => {
    // Another child or number: their bookings (and locked day) are fetched afresh.
    if (d.childName !== details.childName || d.phone !== details.phone) setBusy([]);
    setDetailsState(d);
    save(KEYS.parent, d);
  };

  const refreshBusy = useCallback(() => {
    if (!details.phone) return;
    api.busySlots(details.phone, details.childName).then(setBusy, () => {});
  }, [details.phone, details.childName]);

  // Keep "you're already booked at this time" up to date (also after cancels).
  useEffect(() => {
    if (step === 'teacher' || step === 'time') refreshBusy();
  }, [step, version, refreshBusy]);

  // Move focus to the step title for screen readers & keyboard users.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [step]);

  const flow: Flow = {
    level,
    details,
    setDetails,
    teacherId,
    setTeacherId,
    slotStart,
    setSlotStart,
    busy,
    refreshBusy,
    result,
    setResult,
    go,
    day,
    setDay: (d: string) => {
      setDay(d);
      save(KEYS.parentDay, d);
    },
    lockedDay,
    multiDay,
    remembered,
    forget: () => {
      save(KEYS.parent, null);
      save(KEYS.parentDay, null);
      setDay(null);
      setDetailsState(EMPTY);
      setRemembered(false);
      setBusy([]);
    },
  };

  const index = STEPS.indexOf(step as (typeof STEPS)[number]);

  return (
    <div className="min-h-dvh">
      <Header />
      <main>
      {/* Blue step header (design P2–P5). */}
      {step !== 'done' && (
        <div className="rounded-b-hero bg-action text-on-primary">
          <div ref={heading} tabIndex={-1} className="mx-auto max-w-3xl px-4 pt-5 pb-6 outline-none">
            <div className="flex items-center gap-3">
              {/* Back: step 1 returns to the level choice, later steps go back one step. */}
              {index === 0 ? (
                <Link
                  to="/"
                  aria-label={t('changeLevel')}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-hero-circle text-on-primary transition-colors duration-150 hover:bg-hero-deep"
                >
                  <ChevronLeft className="size-6" aria-hidden />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => window.history.back()}
                  aria-label={t('back')}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-hero-circle text-on-primary transition-colors duration-150 hover:bg-hero-deep"
                >
                  <ChevronLeft className="size-6" aria-hidden />
                </button>
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-on-hero-muted">
                  {t(level === 'sd' ? 'lvl_sd' : 'lvl_smp')} · {t('stepOf', { n: index + 1, total: STEPS.length })}
                </p>
                <h1 className="text-2xl leading-[30px] font-extrabold tracking-[-0.01em] text-on-primary">{t(STEP_LABEL[step as Exclude<Step, 'done'>])}</h1>
              </div>
            </div>
            <div
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={STEPS.length}
              aria-valuenow={index + 1}
              aria-valuetext={`${t('stepOf', { n: index + 1, total: STEPS.length })}: ${t(STEP_LABEL[step as Exclude<Step, 'done'>])}`}
              className={cx('mt-4 grid gap-1.5', STEPS.length === 3 ? 'grid-cols-3' : 'grid-cols-4')}
            >
              {STEPS.map((s, i) => (
                <span
                  key={s}
                  className={cx('h-1.5 rounded-full transition-colors duration-200', i < index ? 'bg-on-primary' : i === index ? 'bg-highlight' : 'bg-hero-track')}
                />
              ))}
            </div>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-3xl px-4 pt-5 pb-36">
        {step === 'done' && <div ref={heading} tabIndex={-1} className="outline-none" />}

        <div key={step} className="animate-step-in">
          {step === 'details' && <DetailsStep flow={flow} />}
          {step === 'teacher' && level === 'smp_sma' && detailsComplete && <TeacherStep flow={flow} />}
          {step === 'time' && teacherId && <TimeStep flow={flow} />}
          {step === 'confirm' && teacherId && slotStart && <ConfirmStep flow={flow} />}
          {step === 'done' && result && <DoneStep flow={flow} />}
        </div>
      </div>
      </main>
    </div>
  );
}
