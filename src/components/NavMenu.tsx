/**
 * Header menu (hamburger): parents' pages plus staff sign-in (Teacher, Admin).
 * The live board is left out on purpose: it's for the venue screen, opened by
 * the admin from its link (Admin → QR code), not something parents need.
 * Opens a panel under the header; closes on Esc, on a tap outside, or when a
 * link is followed. The current page is marked.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { CalendarCheck, ChevronRight, GraduationCap, House, Menu, ShieldCheck, Tv, X } from 'lucide-react';
import { useI18n, type MessageKey } from '../lib/i18n';
import { IconTile, cx, type Tone } from './ui';

const LINKS: { to: string; label: MessageKey; icon: typeof House; tone: Tone; group: 'parents' | 'staff' }[] = [
  { to: '/', label: 'nav_book', icon: House, tone: 'blue', group: 'parents' },
  { to: '/my', label: 'nav_mySchedule', icon: CalendarCheck, tone: 'amber', group: 'parents' },
  { to: '/now', label: 'nav_now', icon: Tv, tone: 'teal', group: 'parents' },
  { to: '/teacher', label: 'nav_teacher', icon: GraduationCap, tone: 'violet', group: 'staff' },
  { to: '/admin', label: 'nav_admin', icon: ShieldCheck, tone: 'coral', group: 'staff' },
];

export function NavMenu() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Phones: a full-width panel right under the header. Wider screens: a
  // dropdown anchored under the ☰ button.
  const [phoneTop, setPhoneTop] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Close when the page changes.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  // The booking flow lives under "/" too (/sd, /smp-sma).
  const isCurrent = (to: string) => (to === '/' ? ['/', '/sd', '/smp-sma'].includes(pathname) : pathname.startsWith(to));

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={t('nav_menu')}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          const phone = !window.matchMedia('(min-width: 640px)').matches;
          const header = root.current?.closest('header');
          setPhoneTop(phone && header ? header.getBoundingClientRect().bottom : null);
          setOpen((o) => !o);
        }}
        className={cx(
          'inline-flex size-11 items-center justify-center rounded-control transition-colors duration-150',
          open ? 'bg-action-tint text-action' : 'bg-surface-muted text-foreground hover:bg-action-tint',
        )}
      >
        {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
      </button>
      {/* Phones: the page behind the menu is dimmed (a tap there closes it). */}
      {open && phoneTop !== null && (
        <div aria-hidden onPointerDown={() => setOpen(false)} className="fixed inset-x-0 bottom-0 z-40 bg-overlay animate-fade-in" style={{ top: phoneTop }} />
      )}
      {open && (
        <nav
          id={panelId}
          aria-label={t('nav_menu')}
          style={phoneTop !== null ? { top: phoneTop } : undefined}
          className={cx(
            'z-50 bg-surface px-3 pt-4 pb-5 shadow-menu animate-fade-in',
            phoneTop !== null
              ? 'fixed inset-x-0 max-h-[calc(100dvh-80px)] overflow-y-auto rounded-b-hero'
              : 'absolute top-full right-0 mt-2 w-80 rounded-card border border-border',
          )}
        >
          {(['parents', 'staff'] as const).map((group) => (
            <div key={group} className="border-b border-border pb-2.5 last:border-b-0 [&+&]:pt-2.5">
              <p className="px-3 pt-1 pb-1.5 text-xs font-bold tracking-[0.05em] text-muted-foreground uppercase">
                {t(group === 'parents' ? 'nav_forParents' : 'nav_forStaff')}
              </p>
              <ul className="space-y-1">
                {LINKS.filter((l) => l.group === group).map(({ to, label, icon: Icon, tone }) => {
                  const current = isCurrent(to);
                  return (
                    <li key={to}>
                      <Link
                        to={to}
                        aria-current={current ? 'page' : undefined}
                        className={cx(
                          'flex min-h-16 items-center gap-3.5 rounded-xl px-3 py-2.5 text-base font-extrabold transition-colors duration-150',
                          current ? 'bg-action-tint text-action-strong' : 'text-foreground hover:bg-surface-page',
                        )}
                      >
                        <IconTile tone={tone} className="size-11 rounded-control">
                          <Icon className="size-5" />
                        </IconTile>
                        <span className="flex-1">{t(label)}</span>
                        <ChevronRight className={cx('size-5 shrink-0', current ? 'text-action' : 'text-muted-foreground')} aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      )}
    </div>
  );
}
