/**
 * Step 2: homeroom teacher first, then teachers of the child's grade by subject, then leadership.
 * The homeroom teacher (Student Led Conference) must be booked before any other teacher.
 */
import { useMemo, useState } from 'react';
import { Check, ChevronRight, Lock, MapPin, Search, X } from 'lucide-react';
import { StickyBar } from '../../components/Header';
import { Avatar, Skeleton, StatusPill, cx, toneFor } from '../../components/ui';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { useAvailableCounts } from '../../lib/slots';
import { groupTeachers, initials } from '../../lib/teachers';
import { homeroomIds } from '../../lib/rules';
import { fmtDay, fmtTime, jakartaDate, levelDates, teacherSchedule } from '../../lib/time';
import type { Teacher } from '../../lib/types';
import type { Flow } from '../BookPage';

export function TeacherStep({ flow }: { flow: Flow }) {
  const { t, lang } = useI18n();
  const { teachers, settings, loading } = useLive();
  const counts = useAvailableCounts(flow.day);
  const [query, setQuery] = useState('');
  // Teachers who are off on the chosen day are left out; the homeroom teacher stays (they're required).
  const groups = useMemo(() => {
    const shown = teachers.filter(
      (x) => !settings || !flow.day || !teacherSchedule(settings, x, flow.day).off || homeroomIds(teachers, flow.details.childClass).includes(x.id),
    );
    return groupTeachers(shown, flow.details.childClass, query, t);
  }, [teachers, settings, flow.day, flow.details.childClass, query, t]);

  // Teachers this child already has a booking with → "Booked · 09.10"
  const bookedWith = useMemo(() => new Map(flow.busy.filter((b) => b.sameChild).map((b) => [b.teacherId, b.slotStart])), [flow.busy]);

  const multiDay = settings ? levelDates(settings, flow.level).length > 1 : false;
  const bookedLabel = (ms: number) => (multiDay ? `${fmtDay(jakartaDate(ms), lang)} · ` : '') + fmtTime(ms);

  // Student Led Conference first: until this child has the homeroom teacher, other teachers are locked.
  const slcIds = useMemo(() => homeroomIds(teachers, flow.details.childClass), [teachers, flow.details.childClass]);
  const slcPending = slcIds.length > 0 && !slcIds.some((id) => bookedWith.has(id));
  const slcTeacher = teachers.find((x) => slcIds.includes(x.id));
  const locked = (teacher: Teacher) => slcPending && !slcIds.includes(teacher.id);

  const choose = (teacher: Teacher) => {
    if (locked(teacher)) return;
    if (flow.teacherId !== teacher.id) flow.setSlotStart(null);
    flow.setTeacherId(teacher.id);
    flow.go('time');
  };

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-3.5 py-2 text-[13px]">
        <p className="min-w-0 text-muted-foreground">
          {t('t_for', { cls: flow.details.childClass })} · <span className="font-semibold text-foreground">{flow.details.childName}</span>
          {multiDay && flow.day && <> · <span className="font-semibold text-foreground">{fmtDay(flow.day, lang)}</span></>}
        </p>
        <button
          type="button"
          onClick={() => flow.go('details')}
          className="-mr-2 inline-flex min-h-11 shrink-0 items-center rounded-md px-2 font-semibold text-action transition-colors duration-150 hover:bg-action-tint"
        >
          {t('edit')}
        </button>
      </div>

      {slcPending && slcTeacher && (
        // Required first step: yellow callout (design P3).
        <div role="status" className="mb-4 flex gap-3 rounded-[18px] bg-highlight-tint p-4">
          <span className="flex flex-col gap-1">
            <span className="text-[15px] leading-5 font-extrabold text-highlight-fg">{t('slc_title')}</span>
            <span className="text-[13px] leading-[19px] text-highlight-fg-soft">{t('slc_first', { teacher: slcTeacher.name })}</span>
          </span>
        </div>
      )}

      <div className="relative mb-6">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('t_searchPh')}
          aria-label={t('t_searchPh')}
          className="h-[50px] w-full rounded-control border-[1.5px] border-border-strong bg-surface pr-12 pl-11 text-[15px] outline-none placeholder:text-muted-foreground focus:border-action focus:ring-1 focus:ring-action [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={t('clearSearch')}
            className="absolute top-1/2 right-1 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-page"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-[72px] rounded-[18px]" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">{t('t_noResults', { q: query })}</p>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => {
            const featured = g.key === 'homeroom';
            return (
              <section key={g.key} aria-labelledby={`g-${g.key}`}>
                <h2
                  id={`g-${g.key}`}
                  className={cx('mb-2 px-1 text-xs font-bold tracking-[0.04em] uppercase', featured ? 'text-action' : 'text-muted-foreground')}
                >
                  {g.title}
                </h2>
                {/* One card per teacher; the homeroom teacher stands out (design P3). */}
                <ul className="space-y-2">
                  {g.teachers.map((teacher) => {
                    const left = counts.get(teacher.id) ?? 0;
                    const booked = bookedWith.get(teacher.id);
                    const isLocked = locked(teacher);
                    const isSlc = slcIds.includes(teacher.id);
                    return (
                      <li key={teacher.id}>
                        <button
                          type="button"
                          onClick={() => choose(teacher)}
                          aria-disabled={isLocked || undefined}
                          className={cx(
                            'flex w-full items-start gap-3 bg-surface text-left transition-colors duration-150',
                            featured ? 'rounded-card border-2 border-action p-4 shadow-[0_10px_24px_rgba(1,114,187,0.14)]' : 'rounded-[18px] border border-border p-3.5',
                            isLocked ? 'cursor-not-allowed' : 'hover:border-action active:bg-surface-page',
                          )}
                        >
                          <Avatar
                            text={initials(teacher.name)}
                            size={featured ? 'xl' : 'md'}
                            tone={toneFor(teacher.name)}
                            muted={left === 0 && booked === undefined}
                          />
                          <span className="min-w-0 flex-1">
                            <span className={cx('block font-extrabold text-foreground', featured ? 'text-[17px] leading-[22px]' : 'text-[15px] leading-5')}>
                              {teacher.name}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px] leading-[18px] text-muted-foreground">
                              {teacher.subject && <span>{teacher.subject}</span>}
                              {teacher.subject && teacher.room && <span aria-hidden>·</span>}
                              {teacher.room && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="size-3.5" aria-hidden />
                                  {teacher.room}
                                </span>
                              )}
                            </span>
                            {teacher.role && (
                              <span className="mt-2 flex flex-wrap gap-1.5">
                                {teacher.role
                                  .split(',')
                                  .map((r) => r.trim())
                                  .filter(Boolean)
                                  .map((r) => (
                                    <span key={r} className="inline-flex items-center rounded-md bg-tone-amber px-2 py-0.5 text-[11px] font-bold text-on-tone-amber">
                                      {r}
                                    </span>
                                  ))}
                              </span>
                            )}
                            {isSlc && (
                              <span className="mt-2 flex">
                                <span className="inline-flex items-center rounded-md bg-action-tint px-2 py-1 text-xs font-extrabold text-action-strong">{t('slc_badge')}</span>
                              </span>
                            )}
                            <span className="mt-2 block">
                              {isLocked ? (
                                <span className="inline-flex items-center gap-1 rounded-lg bg-status-taken-bg px-2 py-1 text-[11px] font-bold text-muted-foreground">
                                  <Lock className="size-3.5" aria-hidden />
                                  {t('slc_locked')}
                                </span>
                              ) : booked !== undefined ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-tone-blue px-2 py-1 text-xs font-bold text-on-tone-blue">
                                  <Check className="size-3.5" aria-hidden />
                                  {t('t_bookedAt', { time: bookedLabel(booked) })}
                                </span>
                              ) : left === 0 ? (
                                <StatusPill status="taken" label={t(settings && flow.day && teacherSchedule(settings, teacher, flow.day).off ? 't_offDay' : 't_full')} />
                              ) : (
                                <span className="inline-flex rounded-md bg-tone-teal px-2 py-0.5 text-xs font-extrabold text-on-tone-teal">{t('t_left', { n: left })}</span>
                              )}
                            </span>
                          </span>
                          {isLocked ? (
                            <Lock className="mt-2.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                          ) : (
                            <span
                              aria-hidden
                              className={cx(
                                'mt-1 inline-flex size-9 shrink-0 items-center justify-center rounded-tile',
                                featured ? 'bg-action text-on-primary' : 'bg-surface-page text-action',
                              )}
                            >
                              <ChevronRight className="size-5" />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <StickyBar onBack={() => window.history.back()} />
    </>
  );
}
