/** Step 4: summary card + "Book now". Handles the "someone was faster" case. */
import { useState, type ReactNode } from 'react';
import { CalendarDays, Clock, Info, MapPin, User } from 'lucide-react';
import { StickyBar } from '../../components/Header';
import { useToast } from '../../components/Toast';
import { Button, Card, IconTile, Notice, type Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useLive } from '../../lib/live';
import { formatPhone, normalizePhone } from '../../lib/phone';
import { avatarText, classLabel } from '../../lib/teachers';
import { fmtDate, fmtRange, jakartaDate, teacherMinutes } from '../../lib/time';
import { errorCode, type ErrorCode } from '../../lib/types';
import type { Flow } from '../BookPage';

function Row({ icon, tone, label, children }: { icon: ReactNode; tone: Tone; label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <IconTile tone={tone}>{icon}</IconTile>
      <div className="min-w-0 flex-1">
        <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
        <dd className="text-base font-extrabold text-foreground tabular-nums">{children}</dd>
      </div>
    </div>
  );
}

export function ConfirmStep({ flow }: { flow: Flow }) {
  const { t, lang, errorText } = useI18n();
  const toast = useToast();
  const { teachers, settings, refreshSlots } = useLive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);
  const teacher = teachers.find((x) => x.id === flow.teacherId);
  if (!teacher || !settings || !flow.slotStart) return null;
  const d = flow.details;

  const book = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.book({ ...d, teacherId: teacher.id, slotStart: flow.slotStart!, lang });
      flow.setResult(res);
      navigator.vibrate?.(30);
      refreshSlots();
      flow.go('done', { replace: true });
    } catch (e) {
      const code = errorCode(e);
      // Slot problems: back to the time picker with fresh data.
      if (code === 'SLOT_TAKEN' || code === 'PARENT_BUSY' || code === 'SLOT_PASSED' || code === 'INVALID_SLOT') {
        toast(errorText(code), 'error');
        flow.setSlotStart(null);
        await refreshSlots();
        flow.refreshBusy();
        window.history.back();
      } else if (code === 'ALREADY_BOOKED_TEACHER' || code === 'TEACHER_UNAVAILABLE') {
        toast(errorText(code), 'error');
        flow.refreshBusy();
        flow.go(flow.level === 'sd' ? 'details' : 'teacher', { replace: true });
      } else {
        setError(code);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card className="overflow-hidden rounded-[22px] shadow-raised">
        <div className="flex items-center gap-3.5 bg-action-tint p-[18px]">
          <span aria-hidden className="inline-flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-surface text-[17px] font-extrabold text-action-strong">
            {avatarText(teacher)}
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-[0.04em] text-action-strong uppercase">
              {flow.level === 'sd' ? `${t('sd_teachers')} · ${classLabel(teacher.homeroomClass, t)}` : t('c_teacher')}
            </p>
            <p className="text-[19px] leading-snug font-extrabold text-foreground">{teacher.name}</p>
            {teacher.subject && <p className="text-[13px] text-muted-foreground">{teacher.subject}</p>}
          </div>
        </div>
        <dl className="flex flex-col gap-4 p-[18px]">
          <Row icon={<Clock className="size-5" />} tone="blue" label={t('c_time')}>
            <span className="tabular-nums">{fmtRange(flow.slotStart, teacherMinutes(settings, teacher))}</span>
          </Row>
          <Row icon={<CalendarDays className="size-5" />} tone="amber" label={t('c_date')}>
            {fmtDate(jakartaDate(flow.slotStart), lang)}
          </Row>
          <Row icon={<MapPin className="size-5" />} tone="teal" label={t('c_room')}>
            {teacher.room ?? t('roomTbc')}
          </Row>
          <Row icon={<User className="size-5" />} tone="violet" label={t('c_for')}>
            {d.childName} · {classLabel(d.childClass, t)}
            <span className="block text-[13px] font-normal text-muted-foreground">
              {d.parentName} · {formatPhone(normalizePhone(d.phone))}
            </span>
          </Row>
        </dl>
      </Card>

      <p className="mt-4 flex gap-2.5 rounded-xl bg-highlight-tint p-3.5 text-[13px] leading-5 text-highlight-fg-soft">
        <Info className="size-5 shrink-0" aria-hidden />
        {t('c_note')}
      </p>
      {error && (
        <div className="mt-4">
          <Notice tone="error">{errorText(error)}</Notice>
        </div>
      )}

      <StickyBar onBack={() => window.history.back()}>
        <Button block loading={busy} onClick={book}>
          {busy ? t('c_booking') : t('c_bookNow')}
        </Button>
      </StickyBar>
    </>
  );
}
