/** Searchable list of all bookings, with CSV / Excel export. */
import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, MapPin, Search } from 'lucide-react';
import { Avatar, Button, Card, Skeleton, StatusPill, cx, toneFor } from '../../components/ui';
import { exportCsv, exportXlsx } from '../../lib/export';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { formatPhone } from '../../lib/phone';
import { avatarText, classLabel } from '../../lib/teachers';
import { fmtDay, fmtTime, jakartaDate, levelDates } from '../../lib/time';
import { useAdmin } from './AdminPage';
import { SlotSheet } from './SlotSheet';

export function BookingsTab() {
  const { t, lang } = useI18n();
  const { teachers, settings } = useLive();
  const { bookings, notes } = useAdmin();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ teacherId: string; slotStart: number } | null>(null);
  const byId = useMemo(() => new Map(teachers.map((x) => [x.id, x])), [teachers]);

  const list = useMemo(() => {
    const needle = q.toLowerCase().trim();
    return (bookings ?? [])
      .filter((b) => b.kind === 'booking')
      .filter(
        (b) =>
          !needle ||
          [b.childName, b.childClass, classLabel(b.childClass, t), b.parentName, b.code, b.phone, byId.get(b.teacherId)?.name, notes[b.id]].some((v) =>
            v?.toLowerCase().includes(needle),
          ),
      );
  }, [bookings, q, byId, t, notes]);

  if (!bookings || !settings) return <Skeleton className="h-96 rounded-lg" />;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('a_searchBookings')}
            aria-label={t('a_searchBookings')}
            className="h-12 w-full rounded-control border-[1.5px] border-border-strong bg-surface pr-3 pl-10 text-base outline-none focus:border-action focus:ring-1 focus:ring-action"
          />
        </div>
        <Button size="sm" variant="outline" icon={<Download className="size-4" aria-hidden />} onClick={() => exportCsv(bookings, teachers, settings, t, lang, notes)}>
          {t('a_exportCsv')}
        </Button>
        <Button size="sm" icon={<FileSpreadsheet className="size-4" aria-hidden />} onClick={() => exportXlsx(bookings, teachers, settings, t, lang, notes)}>
          {t('a_exportXlsx')}
        </Button>
      </div>

      {list.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">{t('a_noBookings')}</p>
      ) : (
        <Card className="overflow-x-auto shadow-card">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-border bg-surface-page text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                {['a_col_time', 'a_col_teacher', 'a_col_room', 'a_col_child', 'a_col_parent', 'a_col_phone', 'a_col_status', 'a_col_code', 'a_col_notes'].map((k) => (
                  <th key={k} className="px-3.5 py-3 font-extrabold">
                    {t(k as Parameters<typeof t>[0])}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((b) => {
                const teacher = byId.get(b.teacherId);
                return (
                  <tr key={b.id} onClick={() => setOpen({ teacherId: b.teacherId, slotStart: b.slotStart })} className="cursor-pointer hover:bg-surface-page">
                    <td className="px-3.5 py-3 text-base font-extrabold text-action-strong tabular-nums">
                      {settings && levelDates(settings, 'smp_sma').length > 1 && (
                        <span className="block text-xs font-semibold whitespace-nowrap text-muted-foreground">{fmtDay(jakartaDate(b.slotStart), lang)}</span>
                      )}
                      {fmtTime(b.slotStart)}
                    </td>
                    <td className="px-3.5 py-3">
                      <span className="flex items-center gap-2.5 font-extrabold text-foreground">
                        {teacher && <Avatar text={avatarText(teacher)} size="sm" tone={teacher.level === 'sd' ? 'amber' : toneFor(teacher.name)} />}
                        {teacher?.name}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 text-muted-foreground">
                      {teacher?.room && (
                        <span className="flex items-center gap-1">
                          <MapPin className="size-3.5 shrink-0 text-action" aria-hidden />
                          {teacher.room}
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3 text-foreground">
                      <span className="block font-extrabold">{b.childName}</span>
                      <span className="block text-xs font-bold text-on-tone-violet">{classLabel(b.childClass, t)}</span>
                    </td>
                    <td className="px-3.5 py-3 text-foreground">{b.parentName}</td>
                    <td className={cx('px-3.5 py-3 whitespace-nowrap', b.phone ? 'font-bold text-on-tone-green' : 'text-muted-foreground')}>{b.phone ? formatPhone(b.phone) : t('a_walkIn')}</td>
                    <td className="px-3.5 py-3">
                      {b.status === 'booked' ? (
                        <span className="inline-flex rounded-full bg-tone-blue px-2.5 py-1 text-xs font-bold whitespace-nowrap text-on-tone-blue">{t('st_taken')}</span>
                      ) : (
                        <StatusPill status={b.status === 'done' ? 'done' : 'noShow'} label={b.status === 'done' ? t('st_done') : t('st_noShow')} />
                      )}
                    </td>
                    <td className="px-3.5 py-3 font-mono font-bold">
                      <button type="button" className="rounded-lg bg-surface-muted px-2 py-1 tracking-wider underline-offset-2 hover:underline" aria-label={`${b.code}: ${b.childName}`}>
                        {b.code}
                      </button>
                    </td>
                    <td className="max-w-72 px-3.5 py-3 text-sm whitespace-pre-line text-foreground">{notes[b.id] ?? <span className="text-muted-foreground">-</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {open && <SlotSheet {...open} onClose={() => setOpen(null)} />}
    </>
  );
}
