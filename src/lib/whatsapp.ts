/** Builds the "Send schedule to my WhatsApp" message, in the chosen language. */
import { translate } from './i18n';
import { classLabel } from './teachers';
import { eventDates, fmtDates, fmtDay, fmtRange, jakartaDate, teacherMinutes } from './time';
import type { Booking, Lang, Settings, Teacher } from './types';

export function scheduleMessage(lang: Lang, bookings: Booking[], teachers: Teacher[], settings: Settings) {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);
  const byId = new Map(teachers.map((x) => [x.id, x]));
  const days = [...new Set(bookings.map((b) => jakartaDate(b.slotStart)))].sort();
  const lines = [...bookings]
    .sort((a, b) => a.slotStart - b.slotStart)
    .map((b) => {
      const teacher = byId.get(b.teacherId);
      return t('wa_line', {
        time: (days.length > 1 ? `${fmtDay(jakartaDate(b.slotStart), lang)} ` : '') + fmtRange(b.slotStart, teacherMinutes(settings, teacher, b.slotStart)),
        teacher: teacher?.name ?? '-',
        subject: teacher?.subject ? ` (${teacher.subject})` : '',
        room: teacher?.room ?? t('roomTbc'),
        child: b.childName ?? '',
        cls: classLabel(b.childClass, t),
        code: b.code,
      });
    });
  return [
    t('wa_title'),
    t('school'),
    '',
    t('wa_intro', { date: days.length ? fmtDates(days, lang) : fmtDates(eventDates(settings), lang) }),
    '',
    ...lines,
    '',
    t('wa_footer', { url: `${window.location.origin}/my` }),
  ].join('\n');
}

/** wa.me link that opens WhatsApp with the message, addressed to `phone`. */
export const waLink = (phone: string | null, text?: string) =>
  `https://wa.me/${phone ?? ''}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
