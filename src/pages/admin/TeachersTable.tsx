/** Desktop (wide screens) view of the Teachers tab: one row per teacher, quick switches for each day. */
import { Check, MapPin, Pencil, X } from 'lucide-react';
import { Avatar, Card, Switch, cx, toneFor } from '../../components/ui';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { avatarText, classLabel } from '../../lib/teachers';
import { fmtDay, levelDays } from '../../lib/time';
import type { Teacher } from '../../lib/types';
import { useAdmin } from './AdminPage';

export function TeachersTable({ list, emails, onEdit }: { list: Teacher[]; emails: Record<string, string>; onEdit: (x: Teacher) => void }) {
  const { t, lang } = useI18n();
  const { settings } = useLive();
  const { token, bookings, run } = useAdmin();

  const booked = new Map<string, number>();
  for (const b of bookings ?? []) if (b.kind === 'booking') booked.set(b.teacherId, (booked.get(b.teacherId) ?? 0) + 1);

  // Saves straight away; a day that already has bookings is refused by the server (toast).
  const save = (x: Teacher, patch: Partial<Teacher>) => run(() => api.adminSaveTeacher(token, { ...x, ...patch }), t('saved'));

  const th = 'sticky top-0 z-10 border-b border-border bg-surface px-3 py-3 text-left text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase';

  return (
    <Card className="overflow-hidden shadow-card">
      <div className="max-h-[calc(100dvh-230px)] overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className={cx(th, 'pl-5')}>{t('a_col_teacher')}</th>
              <th className={th}>{t('a_t_subject')}</th>
              <th className={th}>{t('a_t_grades')}</th>
              <th className={th}>{t('a_col_room')}</th>
              <th className={th}>{t('a_t_days')}</th>
              <th className={cx(th, 'text-center')}>{t('a_stat_booked')}</th>
              <th className={th}>{t('st_available')}</th>
              <th className={th}>
                <span className="sr-only">{t('edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((x) => {
              const days = settings ? levelDays(settings, x.level) : [];
              const sd = x.level === 'sd';
              const cell = 'border-b border-border px-3 py-3 align-middle';
              return (
                <tr key={x.id} className={cx('transition-colors duration-150 hover:bg-action-tint/40', !x.available && 'bg-surface-page')}>
                  <td className={cx(cell, 'pl-5')}>
                    <div className="flex items-center gap-3">
                      <Avatar text={avatarText(x)} muted={!x.available} tone={sd ? 'amber' : toneFor(x.name)} />
                      <div className="min-w-0">
                        <p className={cx('max-w-80 truncate font-extrabold', x.available ? 'text-foreground' : 'text-muted-foreground')}>{x.name}</p>
                        <p className="max-w-80 truncate text-xs text-muted-foreground">{emails[x.id] ?? t('a_t_noEmail')}</p>
                        <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                          {sd && <span>{t('lvl_sd')}</span>}
                          {!sd && x.homeroomClass && <span>{t('a_t_homeroom')} {x.homeroomClass}</span>}
                          {x.isLeadership && <span>{t('t_leadership')}</span>}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className={cx(cell, 'max-w-48 truncate')}>{sd ? '-' : (x.subject ?? '-')}</td>
                  <td className={cell}>{sd ? classLabel(x.homeroomClass, t) : x.grades.length ? x.grades.join(', ') : '7–12'}</td>
                  <td className={cell}>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <MapPin className="size-3.5 text-action" aria-hidden />
                      {x.room ?? '-'}
                    </span>
                  </td>
                  <td className={cell}>
                    {!x.available ? (
                      <span className="text-muted-foreground">{t('a_t_unavailable')}</span>
                    ) : (
                      <div className="flex gap-1.5">
                        {days.map((d) => {
                          const off = x.offDays?.includes(d.id) ?? false;
                          const onlyDay = days.length === 1;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              disabled={onlyDay}
                              aria-pressed={!off}
                              title={`${fmtDay(d.date, lang)}: ${t(off ? 'a_t_unavailable' : 'st_available')}`}
                              onClick={() => save(x, { offDays: off ? x.offDays.filter((i) => i !== d.id) : [...(x.offDays ?? []), d.id] })}
                              className={cx(
                                'inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-xs font-bold whitespace-nowrap transition-colors duration-150',
                                off
                                  ? 'bg-status-taken-bg text-status-taken-fg line-through hover:bg-border'
                                  : 'bg-status-available-bg text-status-available-fg ring-1 ring-status-available-border hover:bg-action-tint',
                                onlyDay && 'cursor-default',
                              )}
                            >
                              {off ? <X className="size-3.5" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                              {fmtDay(d.date, lang)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td className={cx(cell, 'text-center font-bold tabular-nums')}>{booked.get(x.id) ?? 0}</td>
                  <td className={cell}>
                    <Switch checked={x.available} onChange={(v) => save(x, { available: v })} label={`${t('a_t_available')}: ${x.name}`} />
                  </td>
                  <td className={cx(cell, 'pr-4 text-right')}>
                    <button
                      type="button"
                      onClick={() => onEdit(x)}
                      aria-label={`${t('edit')}: ${x.name}`}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-control bg-action-tint px-3 text-sm font-bold text-action transition-colors duration-150 hover:bg-tone-blue"
                    >
                      <Pencil className="size-4" aria-hidden />
                      {t('edit')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
