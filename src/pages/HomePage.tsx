/**
 * Landing page (the QR code / shared link), design P1 (11 Dec 2026): a blue
 * top area with the greeting and an animated illustration, then a white panel
 * with the child's level. Primary School → /sd, Junior–Senior High → /smp-sma.
 */
import { Link } from 'react-router';
import { ArrowRight, Backpack, CalendarCheck, GraduationCap, Lock, type School } from 'lucide-react';
import { Header } from '../components/Header';
import { Notice, TONES, cx } from '../components/ui';
import { useI18n, type MessageKey } from '../lib/i18n';
import { useLive } from '../lib/live';
import { levelDates } from '../lib/time';
import { bookingOpenFor, type Lang, type Level } from '../lib/types';
import { HomeIllustration } from './home/HomeIllustration';

const LEVELS: { level: Level; to: string; title: MessageKey; sub: MessageKey; icon: typeof School; featured: boolean }[] = [
  { level: 'sd', to: '/sd', title: 'home_sd', sub: 'home_sdSub', icon: Backpack, featured: false },
  { level: 'smp_sma', to: '/smp-sma', title: 'home_smp', sub: 'home_smpSub', icon: GraduationCap, featured: true },
];

/** The event days, short: "25–26 December" (or "25 & 27 December", "31 December & 1 January"). */
function shortDates(dates: string[], lang: Lang): string {
  if (!dates.length) return '';
  const month = (d: string) =>
    new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const day = (d: string) => String(Number(d.slice(8, 10)));
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (dates.length === 1) return `${day(first)} ${month(first)}`;
  if (dates.every((d) => d.slice(0, 7) === first.slice(0, 7))) {
    const consecutive = dates.every((d, i) => i === 0 || Number(d.slice(8, 10)) === Number(dates[i - 1].slice(8, 10)) + 1);
    return consecutive ? `${day(first)}–${day(last)} ${month(last)}` : `${dates.map(day).join(' & ')} ${month(last)}`;
  }
  return dates.map((d) => `${day(d)} ${month(d)}`).join(' & ');
}

export function HomePage() {
  const { t, lang } = useI18n();
  const { settings } = useLive();

  return (
    // One screen, no scrolling: the page is exactly the screen height and the
    // illustration takes what is left (327 px at most); below ~560 px it scrolls.
    <div className="flex h-dvh min-h-[560px] flex-col bg-action">
      <Header />
      <main className="flex min-h-0 flex-1 flex-col">
        {/* Blue top area: eyebrow, title, one-line subtitle, then the illustration. */}
        <div className="relative z-[1] mx-auto w-full max-w-3xl shrink-0 px-5 pt-5">
          <p className="flex items-center gap-2.5 text-xs font-extrabold tracking-[0.08em] text-highlight uppercase">
            <span aria-hidden className="h-0.5 w-[22px] shrink-0 bg-highlight" />
            {t('home_eyebrow')}
          </p>
          <h1 className="mt-3 text-[30px] leading-9 font-extrabold tracking-[-0.02em] text-on-primary">{t('home_title')}</h1>
          <p className="mt-2 min-h-[22px] text-[15px] leading-[22px] text-on-hero-subtle">
            {settings && shortDates(levelDates(settings, 'smp_sma'), lang)}
          </p>
        </div>
        {/* Fills the blue area (up to 480 px tall); the white panel covers only the circle and easel feet, never the report card. */}
        <div className="mx-auto -mb-14 flex max-h-[528px] min-h-[112px] w-full max-w-3xl shrink grow-[100] basis-0 flex-col px-2 pt-1 pb-12">
          <HomeIllustration className="relative min-h-0 flex-1" />
        </div>

        {/* White panel with a straight top edge, filling the rest of the screen. */}
        <div className="relative z-[1] shrink-0 grow bg-surface shadow-panel">
          <div className="mx-auto max-w-3xl px-4 pt-5 pb-3">
            <h2 className="mx-1 mb-3 text-[17px] leading-[22px] font-extrabold text-foreground">{t('home_choose')}</h2>
            <ul className="grid grid-cols-2 gap-3">
              {LEVELS.map(({ level, to, title, sub, icon: Icon, featured }) => {
                // Each level opens for booking on its own; a closed one says so (icon + label).
                const closed = settings && !bookingOpenFor(settings, level);
                return (
                  <li key={level}>
                    <Link
                      to={to}
                      className={cx(
                        'flex h-full flex-col gap-3 rounded-card px-4 py-3.5 transition-colors duration-150',
                        featured
                          ? 'bg-action text-on-primary shadow-action hover:bg-action-hover'
                          : 'border border-border bg-surface-page text-foreground hover:border-action',
                      )}
                    >
                      <span className="flex items-center justify-between">
                        <span
                          aria-hidden
                          className={cx('inline-flex size-11 items-center justify-center rounded-[14px]', featured ? 'bg-hero-circle text-on-primary' : TONES.amber)}
                        >
                          <Icon className="size-[22px]" />
                        </span>
                        <ArrowRight className={cx('size-5', !featured && 'text-action')} aria-hidden />
                      </span>
                      <span className="flex flex-col">
                        <span className="text-base font-extrabold">{t(title)}</span>
                        <span className={cx('text-xs', featured ? 'text-on-hero-subtle' : 'text-muted-foreground')}>{t(sub)}</span>
                        {closed && (
                          <span className={cx('mt-1.5 flex items-center gap-1 text-xs font-bold', featured ? 'text-on-primary' : 'text-destructive')}>
                            <Lock className="size-3.5 shrink-0" aria-hidden />
                            {t('a_bookingClosed')}
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>

            {settings && !settings.bookingOpen && !settings.sdBookingOpen && (
              <div className="mt-4">
                <Notice tone="error">
                  <p className="font-semibold">{t('bookingClosedTitle')}</p>
                  <p className="mt-0.5">{t('bookingClosedBody')}</p>
                </Notice>
              </div>
            )}

            <Link
              to="/my"
              className="mt-2 flex min-h-11 items-center justify-center gap-2 text-[15px] font-bold text-action-strong underline underline-offset-4 hover:text-action"
            >
              <CalendarCheck className="size-[18px]" aria-hidden />
              {t('home_booked')}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
