/** Day switch for SMP–SMA's two days ("Fri 18 Dec" | "Sat 19 Dec"). Renders nothing for a single day. */
import { cx } from './ui';
import { useI18n } from '../lib/i18n';
import { fmtDay } from '../lib/time';

export function DayTabs({ dates, value, onChange, className }: { dates: string[]; value: string; onChange: (d: string) => void; className?: string }) {
  const { t, lang } = useI18n();
  if (dates.length < 2) return null;
  return (
    <div role="group" aria-label={t('time_day')} className={cx('flex gap-1 rounded-control bg-surface-muted p-1', className)}>
      {dates.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={d === value}
          onClick={() => onChange(d)}
          className={cx(
            'min-h-11 flex-1 rounded-[10px] px-3.5 text-sm font-extrabold whitespace-nowrap transition-colors duration-150',
            d === value ? 'bg-surface text-action-strong shadow-card' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {fmtDay(d, lang)}
        </button>
      ))}
    </div>
  );
}

/** The day to show first: today if it's one of them, else the first that hasn't passed, else the last. */
export function defaultDay(dates: string[], today: string): string {
  return dates.find((d) => d === today) ?? dates.find((d) => d > today) ?? dates[dates.length - 1];
}
