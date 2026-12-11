/** "☕ Break 10.00 – 10.15": shown where the break interrupts a run of slots (icon + label + time, never colour alone). */
import { Coffee } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { fmtTime } from '../lib/time';
import { cx } from './ui';

export function BreakMarker({ range, className }: { range: [number, number]; className?: string }) {
  const { t } = useI18n();
  return (
    <p
      className={cx(
        'flex items-center justify-center gap-2 rounded-control border border-dashed border-border-strong bg-surface-page px-3 py-2',
        'text-sm font-semibold text-muted-foreground tabular-nums',
        className,
      )}
    >
      <Coffee className="size-4 shrink-0" aria-hidden />
      {t('breakRange', { from: fmtTime(range[0]), to: fmtTime(range[1]) })}
    </p>
  );
}

/** Did the break fall between these two slot starts? (prev before the break, next at/after its end) */
export const breakBetween = (brk: [number, number] | null, prev: number | undefined, next: number) =>
  Boolean(brk && prev !== undefined && prev < brk[0] && next >= brk[1]);

/** Index in a grid's slot starts where the break column goes (before that start), or -1. */
export const breakColumn = (starts: number[], brk: [number, number] | null) =>
  brk ? starts.findIndex((s, i) => breakBetween(brk, starts[i - 1], s)) : -1;

/** Is `now` inside the break? */
export const inBreak = (brk: [number, number] | null, now: number) => Boolean(brk && now >= brk[0] && now < brk[1]);

/** Grid header cell for the break column (cup icon + "Break"; the time range in the tooltip and for screen readers). */
export function BreakHeadCell({ range, active }: { range: [number, number]; active?: boolean }) {
  const { t } = useI18n();
  const label = t('breakRange', { from: fmtTime(range[0]), to: fmtTime(range[1]) });
  return (
    <th
      scope="col"
      title={label}
      className={cx(
        'sticky top-0 z-10 border-b border-border px-1.5 py-1 text-center text-[11px] leading-tight font-bold',
        active ? 'bg-action text-on-primary' : 'bg-surface-page text-muted-foreground',
      )}
    >
      <span className="flex flex-col items-center gap-0.5">
        <Coffee className="size-3.5" aria-hidden />
        <span aria-hidden>{t('breakLabel')}</span>
        <span className="sr-only">{label}</span>
      </span>
    </th>
  );
}

/** Grid body cell under the break column. */
export function BreakBodyCell() {
  return <td aria-hidden className="border-b border-border bg-surface-page" />;
}
