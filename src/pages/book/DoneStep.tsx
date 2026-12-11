/** "Booked!" — success animation, booking code and next actions. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CalendarCheck, MessageCircle, Plus } from 'lucide-react';
import { Avatar, Button, Card, buttonClass, cx, toneFor } from '../../components/ui';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { normalizePhone } from '../../lib/phone';
import { avatarText, classLabel } from '../../lib/teachers';
import { fmtDay, fmtTime, jakartaDate, levelDates } from '../../lib/time';
import { scheduleMessage, waLink } from '../../lib/whatsapp';
import type { Flow } from '../BookPage';

/** Success mark: green check in a soft ring, the check draws in once (static under reduced motion). */
export function SuccessMark() {
  return (
    <div className="mx-auto flex size-24 items-center justify-center rounded-full bg-tone-teal" aria-hidden>
      <div className="flex size-[72px] items-center justify-center rounded-full bg-live">
        <svg viewBox="0 0 24 24" className="size-10" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
          <path className="check-draw text-on-primary" d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
    </div>
  );
}

/** Still confetti around the success mark (decoration only; it doesn't move). */
const CONFETTI = [
  'left-[18%] top-[30px] size-3 rounded-full bg-highlight',
  'right-[18%] top-5 h-[22px] w-2.5 rotate-[30deg] rounded bg-live',
  'left-[10%] top-[120px] h-[18px] w-2 -rotate-[20deg] rounded bg-confetti-red',
  'right-[12%] top-[110px] size-3.5 rounded-full bg-confetti-violet',
  'left-[5%] top-[60px] size-2.5 rotate-45 rounded-[3px] bg-action',
  'right-[5%] top-[150px] h-5 w-[9px] rotate-[60deg] rounded bg-highlight',
];

export function DoneStep({ flow }: { flow: Flow }) {
  const { t, lang } = useI18n();
  const { teachers, settings } = useLive();
  const [wa, setWa] = useState<string | null>(null);
  const teacher = teachers.find((x) => x.id === flow.teacherId);
  const slot = flow.slotStart;

  // Prepare the WhatsApp message with the parent's whole schedule.
  useEffect(() => {
    if (!settings) return;
    api.parentBookings(flow.details.phone, flow.details.childName).then(
      (list) => setWa(waLink(normalizePhone(flow.details.phone), scheduleMessage(lang, list, teachers, settings))),
      () => setWa(null),
    );
  }, [flow.details, lang, teachers, settings]);

  if (!teacher || !slot || !flow.result) return null;
  // SMP–SMA runs on two days: say which.
  const day = settings && levelDates(settings, teacher.level).length > 1 ? fmtDay(jakartaDate(slot), lang) : null;

  return (
    <div className="text-center">
      <div className="relative pt-5 pb-2">
        {CONFETTI.map((c) => (
          <span key={c} aria-hidden className={`absolute ${c}`} />
        ))}
        <SuccessMark />
        <h1 className="mt-4 text-[30px] leading-9 font-extrabold tracking-[-0.02em]">{t('done_title')}</h1>
      </div>
      <p className="mx-auto mt-1 max-w-[300px] text-[15px] leading-[22px] text-muted-foreground" role="status">
        {t('done_sub', { time: (day ? `${day} · ` : '') + fmtTime(slot), room: teacher.room ?? t('roomTbc') })}
      </p>

      {/* Ticket: teacher on top, a torn-paper line, then code and time (design P6). */}
      <Card className="mx-auto mt-5 max-w-sm overflow-hidden rounded-[22px] text-left shadow-raised">
        <div className="flex items-center gap-3 p-[18px]">
          <Avatar text={avatarText(teacher)} size="lg" tone={teacher.level === 'sd' ? 'amber' : toneFor(teacher.name)} />
          <div className="min-w-0">
            <p className="text-base leading-snug font-extrabold text-foreground">{teacher.name}</p>
            <p className="text-[13px] text-muted-foreground">
              {teacher.subject ?? t('sd_teachers')} · <span className="font-bold text-foreground">{flow.details.childName}</span> (
              {classLabel(flow.details.childClass, t)})
            </p>
          </div>
        </div>
        <div aria-hidden className="relative mx-[18px] border-t-2 border-dashed border-border">
          <span className="absolute -top-[11px] -left-[30px] size-5 rounded-full bg-surface-page" />
          <span className="absolute -top-[11px] -right-[30px] size-5 rounded-full bg-surface-page" />
        </div>
        <div className="flex items-end justify-between gap-3 bg-surface p-[18px]">
          <div>
            <p className="text-xs font-semibold text-muted-foreground">{t('done_code')}</p>
            <p className="font-mono text-[26px] font-extrabold tracking-[0.18em] text-foreground" data-testid="booking-code">
              {flow.result.code}
            </p>
          </div>
          <div className="flex flex-col items-center rounded-control bg-action px-3.5 py-2 text-on-primary">
            {day && <p className="text-[11px] font-bold text-on-hero-muted">{day}</p>}
            <p className="text-[22px] leading-[26px] font-extrabold tabular-nums">{fmtTime(slot)}</p>
          </div>
        </div>
      </Card>

      <div className="mx-auto mt-5 flex max-w-sm flex-col gap-3">
        <Button
          icon={<Plus className="size-5" aria-hidden />}
          block
          onClick={() => {
            // Keeps parent details; back to "Choose a teacher" (SD: to the details, for another child/class).
            flow.go(flow.level === 'sd' ? 'details' : 'teacher');
            flow.setSlotStart(null);
            flow.setTeacherId(null);
          }}
        >
          {t(flow.level === 'sd' ? 'sd_another' : 'done_another')}
        </Button>
        <a
          href={wa ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={!wa}
          className={buttonClass('whatsapp', 'md', true)}
        >
          <MessageCircle className="size-5" aria-hidden />
          {t('done_wa')}
        </a>
        <Link to="/my" className={cx(buttonClass('ghost', 'md', true), 'min-h-12')}>
          <CalendarCheck className="size-5" aria-hidden />
          {t('done_view')}
        </Link>
      </div>
    </div>
  );
}
