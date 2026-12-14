/**
 * "My schedule": look up by WhatsApp number + child's name. Remembers the
 * device (localStorage), shows all bookings of the family in time order and
 * lets the parent cancel. Updates live.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CalendarX2, ChevronLeft, MapPin, MessageCircle, Plus } from 'lucide-react';
import { BottomSheet } from '../components/BottomSheet';
import { Header } from '../components/Header';
import { useToast } from '../components/Toast';
import { Avatar, Button, Card, Field, Notice, Skeleton, StatusPill, buttonClass } from '../components/ui';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useLive, useNow } from '../lib/live';
import { normalizePhone } from '../lib/phone';
import { KEYS, load, save } from '../lib/storage';
import { avatarText, classLabel } from '../lib/teachers';
import { fmtDates, fmtDay, fmtRange, jakartaDate, slotState, teacherMinutes } from '../lib/time';
import { errorCode, type Booking, type ErrorCode, type ParentDetails } from '../lib/types';
import { scheduleMessage, waLink } from '../lib/whatsapp';

export function MySchedulePage() {
  const { t, lang, errorText } = useI18n();
  const toast = useToast();
  const { teachers, settings, version } = useLive();
  const { now } = useNow();
  const stored = load<ParentDetails | null>(KEYS.parent, null);
  const [phone, setPhone] = useState(stored?.phone ?? '');
  const [child, setChild] = useState(stored?.childName ?? '');
  const [query, setQuery] = useState<{ phone: string; child: string } | null>(
    stored?.phone && stored.childName ? { phone: stored.phone, child: stored.childName } : null,
  );
  const [list, setList] = useState<Booking[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [toCancel, setToCancel] = useState<Booking | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const fetchList = useCallback(
    async (quiet = false) => {
      if (!query) return;
      if (!quiet) setLoading(true);
      setError(null);
      try {
        const found = await api.parentBookings(query.phone, query.child);
        setList(found);
        // Remember this device so next time the schedule opens straight away.
        const mine = found.find((b) => b.childName?.toLowerCase().startsWith(query.child.toLowerCase().split(' ')[0])) ?? found[0];
        if (mine && !load<ParentDetails | null>(KEYS.parent, null)?.phone) {
          save(KEYS.parent, { parentName: mine.parentName ?? '', childName: mine.childName ?? query.child, childClass: mine.childClass ?? '', phone: query.phone });
        }
      } catch (e) {
        setError(errorCode(e));
      } finally {
        setLoading(false);
      }
    },
    [query],
  );

  useEffect(() => {
    fetchList();
  }, [fetchList]);
  // Live: refresh quietly when any slot changes (e.g. admin moved a booking).
  useEffect(() => {
    if (version) fetchList(true);
  }, [version, fetchList]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!normalizePhone(phone)) {
      setPhoneError(t('v_phone'));
      return;
    }
    setPhoneError(null);
    setQuery({ phone: phone.trim(), child: child.trim() });
  };

  const confirmCancel = async () => {
    if (!toCancel || !query) return;
    setCancelling(true);
    try {
      await api.parentCancel(toCancel.id, query.phone, query.child);
      toast(t('my_cancelled'), 'success');
      setList((l) => l?.filter((b) => b.id !== toCancel.id) ?? null);
      setToCancel(null);
    } catch (e) {
      toast(errorText(errorCode(e)), 'error');
      setToCancel(null);
      fetchList(true);
    } finally {
      setCancelling(false);
    }
  };

  const byId = new Map(teachers.map((x) => [x.id, x]));
  const showLookup = !query || (list && list.length === 0 && !loading);
  const teacherName = (b: Booking) => byId.get(b.teacherId)?.name ?? '-';
  // Slot lengths differ by level and per SD class.
  const minutesOf = (b: Booking) => (settings ? teacherMinutes(settings, byId.get(b.teacherId), b.slotStart) : 10);

  return (
    <div className="min-h-dvh">
      <Header />
      <main>
      {/* Blue page header (design P7). */}
      <div className="relative overflow-hidden rounded-b-hero bg-action text-on-primary">
        <div aria-hidden className="absolute -top-10 -right-10 size-[150px] rounded-full bg-hero-circle" />
        <div className="relative mx-auto max-w-3xl px-5 pt-6 pb-7">
          <h1 className="text-[26px] leading-8 font-extrabold text-on-primary">{t('my_title')}</h1>
          {showLookup ? (
            <p className="mt-1.5 max-w-md text-sm leading-[21px] text-on-hero-soft">{t('my_intro')}</p>
          ) : (
            query &&
            list &&
            list.length > 0 &&
            settings && (
              <p className="mt-1.5 text-sm leading-[21px] text-on-hero-soft">
                {t('my_count', { n: list.length, date: fmtDates([...new Set(list.map((b) => jakartaDate(b.slotStart)))].sort(), lang) })}
              </p>
            )
          )}
        </div>
      </div>
      <div className="mx-auto max-w-3xl px-4 pt-5 pb-16">
        {showLookup && (
          <>
            {query && list?.length === 0 && (
              <div className="mb-5">
                <Notice tone="info">{t('my_none')}</Notice>
              </div>
            )}
            <form onSubmit={submit} className="space-y-5" noValidate>
              <Field
                label={t('f_phone')}
                placeholder={t('f_phonePh')}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                error={phoneError}
              />
              <Field label={t('f_childName')} placeholder={t('f_childNamePh')} value={child} onChange={(e) => setChild(e.target.value)} />
              <Button type="submit" block disabled={!phone.trim() || child.trim().length < 2}>
                {t('my_find')}
              </Button>
            </form>
          </>
        )}

        {error && (
          <div className="mt-4">
            <Notice tone="error" action={<Button size="sm" variant="ghost" onClick={() => fetchList()}>{t('retry')}</Button>}>
              {errorText(error)}
            </Notice>
          </div>
        )}

        {query && loading && !list && (
          <div className="mt-5 space-y-3">
            <Skeleton className="h-28 rounded-lg" />
            <Skeleton className="h-28 rounded-lg" />
          </div>
        )}

        {query && list && list.length > 0 && settings && (
          <>
            <ol className="space-y-3">
              {list.map((b) => {
                const teacher = byId.get(b.teacherId);
                const st = b.status === 'no_show' ? 'noShow' : slotState({ status: b.status === 'done' ? 'done' : 'taken' }, b.slotStart, minutesOf(b), now);
                const canCancel = b.status === 'booked' && b.slotStart > now;
                return (
                  <Card as="li" key={b.id} className="overflow-hidden rounded-[22px] shadow-[0_8px_22px_rgba(11,61,102,0.07)] animate-step-in">
                    <div className="flex items-start gap-3.5 p-4">
                      <div className="flex w-[72px] shrink-0 flex-col items-center justify-center rounded-xl bg-action-tint py-2.5 text-center">
                        {new Set(list.map((b) => jakartaDate(b.slotStart))).size > 1 && (
                          <p className="text-[11px] font-bold text-muted-foreground">{fmtDay(jakartaDate(b.slotStart), lang)}</p>
                        )}
                        <p className="text-xl leading-6 font-extrabold text-action-strong tabular-nums">{fmtRange(b.slotStart, minutesOf(b)).split(' – ')[0]}</p>
                        <p className="text-xs font-semibold text-muted-foreground tabular-nums">– {fmtRange(b.slotStart, minutesOf(b)).split(' – ')[1]}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-extrabold text-foreground">{teacher?.name ?? '-'}</p>
                          {st === 'taken' ? (
                            // Upcoming: teal pill (design P7).
                            <span className="shrink-0 rounded-full bg-tone-teal px-2 py-1 text-[11px] font-extrabold whitespace-nowrap text-on-tone-teal">
                              {t('my_upcoming')}
                            </span>
                          ) : (
                            <StatusPill status={st} label={st === 'inProgress' ? t('st_inProgress') : st === 'noShow' ? t('st_noShow') : t('st_done')} />
                          )}
                        </div>
                        {(teacher?.subject || teacher?.level === 'sd') && (
                          <p className="text-[13px] text-muted-foreground">{teacher.subject ?? t('sd_teachers')}</p>
                        )}
                        <p className="mt-1 flex items-center gap-1 text-[13px] font-bold text-foreground">
                          <MapPin className="size-4 text-muted-foreground" aria-hidden />
                          {teacher?.room ?? t('roomTbc')}
                        </p>
                        <p className="mt-1 text-[13px] text-muted-foreground">
                          <span className="font-bold text-on-tone-violet">{b.childName}</span> ({classLabel(b.childClass, t)}) · {t('my_code', { code: b.code })}
                        </p>
                      </div>
                    </div>
                    {canCancel && (
                      <div className="flex justify-end border-t border-border px-2.5 py-1.5">
                        <Button size="sm" variant="ghost" className="!text-destructive" onClick={() => setToCancel(b)}>
                          <CalendarX2 className="size-4" aria-hidden />
                          {t('my_cancel')}
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </ol>

            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Link to="/" className={buttonClass('primary', 'md', true)}>
                <Plus className="size-5" aria-hidden />
                {t('my_bookMore')}
              </Link>
              <a
                href={waLink(normalizePhone(query.phone), scheduleMessage(lang, list, teachers, settings))}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass('whatsapp', 'md', true)}
              >
                <MessageCircle className="size-5" aria-hidden />
                {t('done_wa')}
              </a>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery(null);
                setList(null);
              }}
              className="mx-auto mt-3 flex min-h-11 items-center text-sm font-bold text-action hover:underline"
            >
              {t('my_other')}
            </button>
          </>
        )}

        {/* Always a clear way back to the start (greeting + level choice). */}
        <div className="mt-6 border-t border-border pt-5">
          <Link to="/" className={buttonClass('outline', 'md', true)}>
            <ChevronLeft className="size-5" aria-hidden />
            {t('backHome')}
          </Link>
        </div>
      </div>
      </main>

      <BottomSheet
        open={Boolean(toCancel)}
        onClose={() => setToCancel(null)}
        title={t('my_cancelTitle')}
        footer={
          <div className="flex gap-3">
            <Button variant="secondary" block onClick={() => setToCancel(null)} data-autofocus>
              {t('my_keep')}
            </Button>
            <Button variant="danger" block loading={cancelling} onClick={confirmCancel}>
              {t('my_yesCancel')}
            </Button>
          </div>
        }
      >
        {toCancel && settings && (
          <div className="flex items-center gap-3">
            <Avatar text={avatarText(byId.get(toCancel.teacherId))} />
            <p className="text-base text-foreground">
              {t('my_cancelBody', { teacher: teacherName(toCancel), time: fmtRange(toCancel.slotStart, minutesOf(toCancel)) })}
            </p>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
