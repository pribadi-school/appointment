/**
 * Booking rules shared by the server (server/logic.ts), demo mode and the
 * booking screens, so all three agree. Pure functions, no I/O.
 */
import type { Level } from './types';

const MINUTE = 60_000;

/** One of the parent's bookings, as the rules need it. */
export type Held = { start: number; minutes: number; level: Level; teacherId: string };

/**
 * Can a parent take [start, start + minutes) at `level`, given what they hold?
 *   'busy'      overlaps one of their bookings (any level; "one room at a time")
 *   'tooClose'  two SMP–SMA consultations with different teachers back to
 *               back: at least one slot length (of the new one) must stay
 *               free between them, to walk to the other room
 *   null        fine
 * `walkGap` false (admin) checks overlap only.
 */
export function parentClash(start: number, minutes: number, level: Level, teacherId: string, held: Held[], walkGap = true): 'busy' | 'tooClose' | null {
  let out: 'busy' | 'tooClose' | null = null;
  for (const h of held) {
    if (start < h.start + h.minutes * MINUTE && h.start < start + minutes * MINUTE) return 'busy';
    if (walkGap && level === 'smp_sma' && h.level === 'smp_sma' && h.teacherId !== teacherId) {
      const gap = minutes * MINUTE;
      if (start < h.start + h.minutes * MINUTE + gap && h.start < start + minutes * MINUTE + gap) out = 'tooClose';
    }
  }
  return out;
}

/** A teacher as the homeroom rule needs it. */
export type RuleTeacher = { id: string; level: Level; homeroomClass: string | null; available: boolean };

/**
 * SMP–SMA: the Student Led Conference with the class's homeroom teacher comes
 * first. The ids of the homeroom teacher(s) a child of `childClass` must book
 * before any other SMP–SMA teacher; empty = no requirement (SD, or no
 * available homeroom teacher set for the class).
 */
/**
 * SMP–SMA homeroom teachers only hold the Student Led Conference for their own
 * class: a parent of another class can't book them (subject teachers do the rest).
 */
export const homeroomOfOtherClass = (t: { level: Level; homeroomClass?: string | null }, childClass: string) =>
  t.level === 'smp_sma' && !!t.homeroomClass && t.homeroomClass.trim().toUpperCase() !== childClass.trim().toUpperCase();

export function homeroomIds(teachers: RuleTeacher[], childClass: string): string[] {
  const cls = childClass.trim().toUpperCase();
  return teachers.filter((t) => t.level === 'smp_sma' && t.available && (t.homeroomClass ?? '').toUpperCase() === cls).map((t) => t.id);
}

/** Must this child book the homeroom teacher before `teacherId`? (`booked` = teacher ids this child already has.) */
export function needsHomeroomFirst(teachers: RuleTeacher[], childClass: string, teacherId: string, booked: string[]): boolean {
  const ids = homeroomIds(teachers, childClass);
  return ids.length > 0 && !ids.includes(teacherId) && !booked.some((id) => ids.includes(id));
}
