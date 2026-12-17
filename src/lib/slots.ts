/** Slot helpers that combine settings, live public slots and the clock. */
import { useMemo } from 'react';
import { slotKey, useLive, useNow } from './live';
import { jakartaDate, slotState, teacherMinutes, teacherSlots, type SlotState } from './time';

export type SlotView = { start: number; key: string; state: SlotState; label: string | null; flashing: boolean };

/** All slots of one teacher (on their level's grid) with their current state. */
export function useTeacherSlots(teacherId: string | null): SlotView[] {
  const { settings, slots, flashing, teachers } = useLive();
  const { now } = useNow();
  const teacher = teachers.find((x) => x.id === teacherId);
  const level = teacher?.level;
  const count = teacher?.slotCount ?? null;
  const ownStart = teacher?.dayStart ?? null;
  const ownLength = teacher?.slotMinutes ?? null;
  const homeroom = teacher?.homeroomClass ?? null;
  const off = (teacher?.offDays ?? []).join(',');
  return useMemo(() => {
    if (!settings || !teacherId || !level) return [];
    const own = { level, slotCount: count, dayStart: ownStart, slotMinutes: ownLength, homeroomClass: homeroom, offDays: off ? off.split(',') : [] };
    return teacherSlots(settings, own).map((start) => {
      const key = slotKey(teacherId, start);
      const entry = slots.get(key);
      return { start, key, state: slotState(entry, start, teacherMinutes(settings, own, start), now), label: entry?.label ?? null, flashing: flashing.has(key) };
    });
  }, [settings, teacherId, level, count, ownStart, ownLength, homeroom, off, slots, flashing, now]);
}

/** Number of still-bookable slots per teacher id (on `day` only, when given). */
export function useAvailableCounts(day?: string | null): Map<string, number> {
  const { settings, slots, teachers } = useLive();
  const { now } = useNow(60_000);
  return useMemo(() => {
    const out = new Map<string, number>();
    if (!settings) return out;
    for (const t of teachers) {
      const starts = teacherSlots(settings, t).filter((s) => s > now && (!day || jakartaDate(s) === day));
      out.set(t.id, starts.filter((s) => !slots.has(slotKey(t.id, s))).length);
    }
    return out;
  }, [settings, slots, teachers, now, day]);
}
