/** Printable QR poster linking to the parent booking page. */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { CalendarCheck, Copy, GraduationCap, LayoutGrid, Printer, Tv, User } from 'lucide-react';
import { SchoolLogo } from '../../components/Header';
import { Button, Card, IconTile } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { fmtDates, levelDates } from '../../lib/time';

export function QrTab() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { settings } = useLive();
  const [svg, setSvg] = useState('');
  const origin = window.location.origin;
  const url = `${origin}/`;

  useEffect(() => {
    // Navy modules on white: highest contrast for phone cameras.
    QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#12233c', light: '#ffffff' } }).then(setSvg);
  }, [url]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(t('a_copied'), 'success');
    } catch {
      /* clipboard blocked — the link is visible to copy by hand */
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,480px)_1fr]">
      {/* The poster: the only thing printed from this tab */}
      {/* Blue top band (design A6); colours kept when printed. */}
      <Card className="qr-poster relative overflow-hidden rounded-[28px] text-center shadow-float [print-color-adjust:exact]">
        <div className="absolute inset-x-0 top-0 h-[240px] bg-action" aria-hidden>
          <div className="absolute -top-14 -left-14 size-[150px] rounded-full bg-hero-circle" />
          <div className="absolute top-7 right-7 size-12 rotate-12 rounded-[14px] bg-highlight" />
        </div>
        <div className="relative px-6 pt-7 pb-8">
          <span className="inline-block rounded-2xl bg-surface px-5 py-3">
            <SchoolLogo className="h-12" />
          </span>
          <p className="mt-4 text-xs font-extrabold tracking-wider text-on-hero-soft uppercase">{t('appName')}</p>
          <h2 className="mt-1 text-[26px] leading-tight font-extrabold text-on-primary">{t('a_qr_title')}</h2>
          <div
            className="mx-auto mt-5 w-full max-w-[280px] rounded-[24px] bg-surface p-4 shadow-float [&_svg]:h-auto [&_svg]:w-full"
            role="img"
            aria-label={`QR: ${url}`}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          {settings && (
            <p className="mt-5 inline-block rounded-xl bg-highlight-tint px-3.5 py-1.5 text-base font-extrabold text-highlight-fg-soft">
              {fmtDates(levelDates(settings, 'smp_sma'), lang)}
            </p>
          )}
          <p className="mt-3 font-mono text-sm font-bold break-all text-foreground">{url}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('a_qr_sub')}</p>
        </div>
      </Card>

      <div className="no-print space-y-3">
        <Button icon={<Printer className="size-4" aria-hidden />} onClick={() => window.print()}>
          {t('a_qr_print')}
        </Button>
        {[
          { label: t('nav_book'), link: url, tone: 'blue' as const, icon: CalendarCheck },
          { label: t('a_qr_now'), link: `${origin}/now`, tone: 'teal' as const, icon: Tv },
          { label: t('a_qr_board'), link: `${origin}/board`, tone: 'amber' as const, icon: LayoutGrid },
          { label: t('a_qr_teacher'), link: `${origin}/teacher`, tone: 'violet' as const, icon: GraduationCap },
          { label: t('nav_mySchedule'), link: `${origin}/my`, tone: 'green' as const, icon: User },
        ].map((x) => (
          <Card key={x.link} className="flex items-center gap-3.5 p-4 shadow-card">
            <IconTile tone={x.tone}>
              <x.icon className="size-5" />
            </IconTile>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-foreground">{x.label}</p>
              <a href={x.link} target="_blank" rel="noreferrer" className="block truncate text-sm text-action hover:underline">
                {x.link}
              </a>
            </div>
            <Button size="sm" variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={() => copy(x.link)}>
              {t('a_copy')}
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
}
