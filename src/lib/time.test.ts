/** Per-day schedule helpers (pure). `npx vitest run src/lib/time.test.ts` */
import { describe, expect, it } from 'vitest';
import { eventDates, fmtTime, levelDates, levelDays, onDay, scheduleFor, teacherMinutes, teacherSchedule, teacherSlots } from './time';
import type { EventDay, Settings } from './types';

const day = (level: EventDay['level'], date: string, o: Partial<EventDay> = {}): EventDay => ({
  id: `${level}-${date}`, level, date, dayStart: '08:30', dayEnd: '09:30', slotMinutes: 10, pauseMinutes: 0, breakStart: null, breakEnd: null, ...o,
});
const settings: Settings = {
  bookingOpen: true, sdBookingOpen: true, slcStart: null, slcMinutes: null,
  days: [
    // Out of order on purpose: helpers sort by date.
    day('smp_sma', '2026-12-19', { dayStart: '09:00', dayEnd: '10:00', slotMinutes: 15, breakStart: '09:30', breakEnd: '09:45' }),
    day('smp_sma', '2026-12-18'),
    day('sd', '2026-12-19', { dayStart: '08:00', dayEnd: '09:00', slotMinutes: 20 }),
  ],
};
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+07:00`);
const times = (list: number[], date: string) => list.filter((s) => s >= at(date, '00:00') && s < at(date, '23:59')).map(fmtTime);
const subject = { level: 'smp_sma' as const, slotCount: null };

describe('event days (helpers)', () => {
  it('lists each level’s days in date order', () => {
    expect(levelDays(settings, 'smp_sma').map((d) => d.date)).toEqual(['2026-12-18', '2026-12-19']);
    expect(levelDates(settings, 'sd')).toEqual(['2026-12-19']);
    expect(eventDates(settings)).toEqual(['2026-12-18', '2026-12-19']);
  });

  it('each day has its own start, end, slot length and break', () => {
    const all = teacherSlots(settings, subject);
    expect(times(all, '2026-12-18')).toEqual(['08.30', '08.40', '08.50', '09.00', '09.10', '09.20']);
    expect(times(all, '2026-12-19')).toEqual(['09.00', '09.15', '09.45']); // 09.30–09.45 break
    expect(teacherSlots(settings, { level: 'sd', slotCount: null }).map(fmtTime)).toEqual(['08.00', '08.20', '08.40']);
  });

  it('slot length is the one of the slot’s own day', () => {
    expect(teacherMinutes(settings, subject, at('2026-12-18', '08:30'))).toBe(10);
    expect(teacherMinutes(settings, subject, at('2026-12-19', '09:00'))).toBe(15);
    expect(teacherMinutes(settings, subject)).toBe(10); // first day by default
  });

  it('a teacher’s own times and the SLC times apply on every day', () => {
    const own = { level: 'smp_sma' as const, slotCount: 2, dayStart: '09:00', slotMinutes: 5 };
    const all = teacherSlots(settings, own);
    expect(times(all, '2026-12-18')).toEqual(['09.00', '09.05']);
    expect(times(all, '2026-12-19')).toEqual(['09.00', '09.05']);
    const slc = { ...settings, slcStart: '08:00', slcMinutes: 20 };
    const homeroom = { level: 'smp_sma' as const, slotCount: null, homeroomClass: '8B' };
    expect(times(teacherSlots(slc, homeroom), '2026-12-18')).toEqual(['08.00', '08.20', '08.40', '09.00']);
    expect(times(teacherSlots(slc, homeroom), '2026-12-19')).toEqual(['08.00', '08.20', '08.40', '09.00']);
  });

  it('one day at a time', () => {
    const d19 = onDay(settings, '2026-12-19');
    expect(d19.days.map((d) => d.id)).toEqual(['smp_sma-2026-12-19', 'sd-2026-12-19']);
    expect(scheduleFor(d19, 'smp_sma').slotMinutes).toBe(15);
    expect(teacherSchedule(settings, subject, '2026-12-19').breakStart).toBe('09:30');
    expect(teacherSchedule(settings, subject).eventDate).toBe('2026-12-18');
  });
});
