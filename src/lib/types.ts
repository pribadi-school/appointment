/** Shared data types used across the app. */

export type Lang = 'en' | 'id';

/** 'sd' = primary school (grades 1–6), 'smp_sma' = junior/senior high (7–12). */
export type Level = 'sd' | 'smp_sma';

/** SMP–SMA's break days: both, only the event date, or only the second day. */
export type BreakDays = 'both' | 'event' | 'second';

export type Settings = {
  eventDate: string; // "2026-10-17" (Asia/Jakarta calendar date)
  dayStart: string; // "08:30"  — SMP–SMA
  dayEnd: string; // "12:30"
  slotMinutes: number; // 10
  bookingOpen: boolean; // SMP–SMA parents can book online
  sdBookingOpen: boolean; // SD parents can book online
  sdDayStart: string; // "08:00" — SD has its own day
  sdDayEnd: string; // "12:00"
  sdSlotMinutes: number; // 15
  breakStart: string | null; // "10:00" — SMP–SMA break, or null
  breakEnd: string | null; // "10:15"
  breakDays: BreakDays; // which SMP–SMA day(s) have the break (with only one day: that day)
  sdBreakStart: string | null; // "09:30" — SD has its own break, or null
  sdBreakEnd: string | null; // "09:45"
  pauseMinutes: number; // 0–30: SMP–SMA transition pause between slots
  sdPauseMinutes: number; // 0–30: SD's
  smpSecondDate: string | null; // "2026-12-18" — SMP–SMA also runs on this day (SD: eventDate only), or null
  slcStart: string | null; // "08:00" — SMP–SMA homeroom teachers (Student Led Conference) start here…
  slcMinutes: number | null; // 15 — …with slots this long; null = same as the other SMP–SMA teachers
};

export type Teacher = {
  id: string;
  name: string;
  /** SD records are one per class, named after its two homeroom teachers. */
  level: Level;
  /** Own number of slots from the level's start (a bigger class gets more); null = the level's day. */
  slotCount: number | null;
  /** Own first slot ("08:00") and slot length; null = the level's. */
  dayStart: string | null;
  slotMinutes: number | null;
  subject: string | null;
  grades: number[]; // empty = every grade
  role: string | null;
  homeroomClass: string | null; // "8B", or "3" for an SD class
  isLeadership: boolean;
  room: string | null;
  available: boolean;
  sortOrder: number;
};

/** Public information about a slot. No row = Available. */
export type PublicSlot = {
  teacherId: string;
  slotStart: number; // epoch ms
  status: 'taken' | 'done';
  label: string | null; // "8B – A."
};

export type ParentDetails = {
  parentName: string;
  childName: string;
  childClass: string;
  phone: string;
};

/** A booking with private details (teacher, admin and "my schedule" views). */
export type Booking = {
  id: string;
  code: string;
  teacherId: string;
  slotStart: number;
  kind: 'booking' | 'blocked';
  status: 'booked' | 'done' | 'no_show';
  parentName: string | null;
  childName: string | null;
  childClass: string | null;
  phone: string | null;
  note: string | null;
  lang: Lang;
  createdBy: 'parent' | 'admin';
  createdAt: number;
};

/** A time this parent (phone number) is already booked. sameChild = for the child being booked now. */
export type BusySlot = { slotStart: number; teacherId: string; sameChild: boolean };

export type Session = { token: string; expiresAt: number; teacherId?: string };

export const CLASSES = ['7A', '7B', '7C', '8A', '8B', '9A', '9B', '10A', '10B', '11A', '11B', '12A', '12B'] as const;
/** SD has one class per grade, named by the grade alone ("1" … "6"). */
export const SD_CLASSES = ['1', '2', '3', '4', '5', '6'] as const;

export const classesFor = (level: Level): readonly string[] => (level === 'sd' ? SD_CLASSES : CLASSES);
export const levelOfClass = (cls: string): Level | null =>
  /^[1-6]$/.test(cls) ? 'sd' : /^(7|8|9|10|11|12)[A-Z]$/.test(cls) ? 'smp_sma' : null;

export const gradeOf = (cls: string) => parseInt(cls, 10);

/** Every error the server can return, mapped to friendly text in i18n.ts. */
export const ERROR_CODES = [
  'SLOT_TAKEN',
  'PARENT_BUSY',
  'ALREADY_BOOKED_TEACHER',
  'BOOKING_CLOSED',
  'SLOT_PASSED',
  'INVALID_SLOT',
  'TEACHER_UNAVAILABLE',
  'INVALID_INPUT',
  'INVALID_PHONE',
  'NOT_FOUND',
  'CANNOT_CANCEL',
  'LOCKED',
  'BAD_PASSWORD',
  'BAD_PIN',
  'PIN_NOT_SET',
  'INVALID_PIN',
  'ADMIN_NOT_SET',
  'SESSION_EXPIRED',
  'SCHEDULE_CONFLICT',
  'PARENT_TOO_CLOSE',
  'HOMEROOM_FIRST',
  'CANCEL_OTHERS_FIRST',
  'ONE_DAY',
  'HOMEROOM_OTHER_CLASS',
  'NETWORK',
  'UNKNOWN',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class AppError extends Error {
  code: ErrorCode;
  constructor(code: string) {
    const known = (ERROR_CODES as readonly string[]).includes(code) ? (code as ErrorCode) : 'UNKNOWN';
    super(known);
    this.code = known;
  }
}

export const errorCode = (e: unknown): ErrorCode => (e instanceof AppError ? e.code : 'UNKNOWN');

/** Can parents of this level book online right now? Each level has its own switch. */
export const bookingOpenFor = (s: Pick<Settings, 'bookingOpen' | 'sdBookingOpen'>, level: Level) =>
  level === 'sd' ? s.sdBookingOpen : s.bookingOpen;
