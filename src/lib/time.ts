/**
 * Time helpers. The whole app runs on Asia/Jakarta time (WIB, UTC+7, no
 * daylight saving), whatever timezone the visitor's phone is set to.
 */
import type { Lang, Level, Settings } from './types';

export const TZ = 'Asia/Jakarta';
const MINUTE = 60_000;

/** "08:30:00" → "08:30" */
export const hhmm = (t: string) => t.slice(0, 5);

/** Epoch ms for a wall-clock time on the event day in Jakarta. */
export const jakartaTime = (date: string, time: string) => Date.parse(`${date}T${hhmm(time)}:00+07:00`);

/**
 * One level's (or teacher's) day: SMP–SMA and SD have their own times, slot
 * lengths, break and transition pause (minutes between one slot's end and the
 * next one's start). With a slot count the day is that many slots (skipping
 * the break), otherwise it runs until dayEnd.
 */
export type Schedule = {
  eventDate: string;
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
  breakStart: string | null;
  breakEnd: string | null;
  pauseMinutes: number;
  slotCount?: number | null;
  /** Every day this schedule runs (sorted); missing = eventDate only. Same times each day. */
  dates?: string[];
  /** Days that have the break; missing = every day. */
  breakDates?: string[];
};

/** The days a level runs: SD on the event date, SMP–SMA also on its second day. */
export function levelDates(s: Settings, level: Level): string[] {
  const second = level === 'smp_sma' && s.smpSecondDate && s.smpSecondDate !== s.eventDate ? [s.smpSecondDate] : [];
  return [s.eventDate, ...second].sort();
}

/** The days SMP–SMA's break applies to, or undefined for every day. */
export function smpBreakDates(s: Settings): string[] | undefined {
  if (!s.smpSecondDate || s.smpSecondDate === s.eventDate || !s.breakDays || s.breakDays === 'both') return undefined;
  return [s.breakDays === 'second' ? s.smpSecondDate : s.eventDate];
}

/** Settings narrowed to one day (for per-day grids): every level runs on `date` only, with that day's break. */
export function onDay(s: Settings, date: string): Settings {
  const brk = smpBreakDates(s);
  const on = !brk || brk.includes(date);
  return { ...s, eventDate: date, smpSecondDate: null, breakDays: 'both', breakStart: on ? s.breakStart : null, breakEnd: on ? s.breakEnd : null };
}

export function scheduleFor(s: Settings, level: Level): Schedule {
  return { ...levelDay(s, level), dates: levelDates(s, level) };
}

function levelDay(s: Settings, level: Level): Schedule {
  return level === 'sd'
    ? { eventDate: s.eventDate, dayStart: s.sdDayStart, dayEnd: s.sdDayEnd, slotMinutes: s.sdSlotMinutes, breakStart: s.sdBreakStart ?? null, breakEnd: s.sdBreakEnd ?? null, pauseMinutes: s.sdPauseMinutes ?? 0 }
    : { eventDate: s.eventDate, dayStart: s.dayStart, dayEnd: s.dayEnd, slotMinutes: s.slotMinutes, breakStart: s.breakStart ?? null, breakEnd: s.breakEnd ?? null, pauseMinutes: s.pauseMinutes ?? 0, breakDates: smpBreakDates(s) };
}

/**
 * Slot starts in minutes after midnight. Slots run from `start`, `len` long,
 * until `end` (or for `count` slots when count is set). A slot that would
 * touch the break [brk[0], brk[1]) is skipped and the run continues at the
 * break's end. `gap` minutes of transition pause follow each slot (none is
 * added after the break). Shared with the server (teacherSlotOk), so both agree.
 */
export function slotMinuteList(start: number, len: number, end: number | null, count: number | null, brk: [number, number] | null, gap = 0): number[] {
  const out: number[] = [];
  if (!(len > 0)) return out;
  let t = start;
  while (count != null ? out.length < count : t + len <= (end ?? -1)) {
    if (brk && t < brk[1] && t + len > brk[0]) {
      t = brk[1];
      continue;
    }
    out.push(t);
    t += len + gap;
  }
  return out;
}

/** The break as [start, end) minutes after midnight, or null when there is none (or it's invalid). */
export function breakMinutes(s: { breakStart?: string | null; breakEnd?: string | null }): [number, number] | null {
  if (!s.breakStart || !s.breakEnd) return null;
  const a = toMin(s.breakStart);
  const b = toMin(s.breakEnd);
  return a < b ? [a, b] : null;
}

/** A level's or teacher's break as epoch ms [start, end) on the event day, or null. */
// (Not Settings: those hold both levels' breaks — use scheduleFor/teacherSchedule first.)
export function breakOf(s: Schedule & { sdBreakStart?: never }): [number, number] | null {
  if (!breakMinutes(s) || (s.breakDates && !s.breakDates.includes(s.eventDate))) return null;
  return [jakartaTime(s.eventDate, s.breakStart!), jakartaTime(s.eventDate, s.breakEnd!)];
}

/** What a teacher can override about their level's day (each null = the level's). */
export type OwnSchedule = { level: Level; slotCount: number | null; dayStart?: string | null; slotMinutes?: number | null; homeroomClass?: string | null };

/** SMP–SMA homeroom teachers run the Student Led Conference on their own timetable (when set). */
export const slcTimes = (s: Settings, t: OwnSchedule) =>
  t.level === 'smp_sma' && t.homeroomClass && s.slcStart && s.slcMinutes ? { start: s.slcStart, minutes: s.slcMinutes } : null;

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const toHhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * A teacher's (or SD class's) own day: their level's, with their own first slot,
 * slot length and number of slots where set. Without a slot count the day ends
 * at the level's end.
 */
export function teacherSchedule(s: Settings, t: OwnSchedule): Schedule {
  const lvl = scheduleFor(s, t.level);
  // Own times win, then the Student Led Conference times (SMP–SMA homeroom teachers), then the level's.
  const slc = slcTimes(s, t);
  const dayStart = t.dayStart ?? slc?.start ?? lvl.dayStart;
  const slotMinutes = t.slotMinutes ?? slc?.minutes ?? lvl.slotMinutes;
  const slotCount = t.slotCount || null;
  let dayEnd = lvl.dayEnd;
  if (slotCount) {
    // Counted day: ends when its last slot ends (later by the break, if the break falls inside it).
    const list = slotMinuteList(toMin(dayStart), slotMinutes, null, slotCount, breakMinutes(lvl), lvl.pauseMinutes);
    dayEnd = toHhmm(list.length ? list[list.length - 1] + slotMinutes : toMin(dayStart));
  }
  return { ...lvl, dayStart, dayEnd, slotMinutes, slotCount };
}

/** A teacher's slot length. */
export const teacherMinutes = (s: Settings, t: OwnSchedule | undefined) => (t ? teacherSchedule(s, t).slotMinutes : s.slotMinutes);

/**
 * A whole level's grid when classes/teachers can differ: every slot start any of
 * them has (sorted), when the grid's day ends, and the slot lengths in use.
 */
export function levelGrid(s: Settings, level: Level, teachers: OwnSchedule[]) {
  const list = teachers.filter((t) => t.level === level);
  const schedules = (list.length ? list : [{ level, slotCount: null }]).map((t) => teacherSchedule(s, t));
  const starts = [...new Set(schedules.flatMap(slotStarts))].sort((a, b) => a - b);
  const end = Math.max(...schedules.map((x) => jakartaTime(x.eventDate, x.dayEnd)));
  const lengths = [...new Set(schedules.map((x) => x.slotMinutes))].sort((a, b) => a - b);
  return { starts, end, lengths };
}

/** Column of a mixed grid that holds `now`: the last start at or before now, while the day runs. */
export function gridCurrentIndex(starts: number[], now: number, end: number, brk: [number, number] | null = null) {
  if (!starts.length || now < starts[0] || now >= end) return -1;
  if (brk && now >= brk[0] && now < brk[1]) return -1; // during the break no slot column is current
  let i = starts.length - 1;
  while (i > 0 && starts[i] > now) i--;
  return i;
}

/** Slot length for a level. */
export const minutesFor = (s: Settings, level: Level) => scheduleFor(s, level).slotMinutes;

/** Do [a, a+aMin) and [b, b+bMin) overlap? Used for "one room at a time". */
export const overlaps = (a: number, aMin: number, b: number, bMin: number) => a < b + bMin * MINUTE && b < a + aMin * MINUTE;

/** All slot start times (epoch ms) for one level's or teacher's day(s), skipping the break. */
export function slotStarts(s: Schedule): number[] {
  const list = (brk: [number, number] | null) => slotMinuteList(toMin(s.dayStart), s.slotMinutes, toMin(s.dayEnd), s.slotCount ?? null, brk, s.pauseMinutes ?? 0);
  const withBreak = list(breakMinutes(s));
  const noBreak = s.breakDates ? list(null) : withBreak;
  return (s.dates ?? [s.eventDate]).flatMap((d) => {
    const day = jakartaTime(d, '00:00');
    return (!s.breakDates || s.breakDates.includes(d) ? withBreak : noBreak).map((m) => day + m * MINUTE);
  });
}

const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 09.10 (Indonesian style, used in both languages) */
export const fmtTime = (ms: number) => timeFmt.format(ms).replace(':', '.');

/** 09.10 – 09.20 */
export const fmtRange = (ms: number, minutes: number) => `${fmtTime(ms)} – ${fmtTime(ms + minutes * MINUTE)}`;

/** Saturday, 17 October 2026 / Sabtu, 17 Oktober 2026 */
export function fmtDate(date: string, lang: Lang, opts: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat(lang === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...opts,
  }).format(jakartaTime(date, '12:00'));
}

/** Short day label for day switches: "Fri 18 Dec" / "Jum 18 Des" */
export const fmtDay = (date: string, lang: Lang) => fmtDate(date, lang, { weekday: 'short', month: 'short', year: undefined });

/** One or more days: "Friday, 18 December & Saturday, 19 December 2026" */
export const fmtDates = (dates: string[], lang: Lang) =>
  dates.map((d, i) => fmtDate(d, lang, i < dates.length - 1 ? { year: undefined } : {})).join(' & ');

/** Jakarta calendar date of an instant, "2026-10-17" */
export const jakartaDate = (ms: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

/**
 * Demo mode's default event day: the first Saturday at least 14 days after
 * `now` (Jakarta calendar), so a fresh demo always has bookable future slots
 * whatever today is. The e2e tests use it too, to know which date to expect.
 */
export function demoEventDate(now = Date.now()) {
  const d = new Date(`${jakartaDate(now)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 14);
  d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

/** Hour bucket label for grouping slot chips, e.g. "08.00" */
export const hourOf = (ms: number) => `${fmtTime(ms).slice(0, 2)}.00`;

export type SlotState = 'available' | 'taken' | 'inProgress' | 'done' | 'passed';

/**
 * What a slot is right now, from public data + the clock.
 * Booked slots become "In progress" during their time and "Done" afterwards
 * (or earlier, when the teacher taps Done).
 */
export function slotState(entry: { status: 'taken' | 'done' } | undefined, start: number, minutes: number, now: number): SlotState {
  const end = start + minutes * MINUTE;
  if (entry?.status === 'done') return 'done';
  if (entry) {
    if (now >= end) return 'done';
    if (now >= start) return 'inProgress';
    return 'taken';
  }
  return now >= start ? 'passed' : 'available';
}

/** Index of the slot running at `now`, or -1. */
export function currentSlotIndex(starts: number[], minutes: number, now: number) {
  return starts.findIndex((s) => now >= s && now < s + minutes * MINUTE);
}

/**
 * Optional clock override for rehearsals and demos: add ?now=09:12 to the URL
 * to see the board/teacher view as if it were 09.12 on the first event day
 * (or a full time, e.g. ?now=2026-12-19T09:12+07:00, for another day).
 */
export function clockOverride(eventDate: string | undefined): number | null {
  if (typeof window === 'undefined' || !eventDate) return null;
  const v = new URLSearchParams(window.location.search).get('now');
  if (!v) return null;
  if (/^\d{1,2}[:.]\d{2}$/.test(v)) return jakartaTime(eventDate, v.replace('.', ':').padStart(5, '0'));
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}
