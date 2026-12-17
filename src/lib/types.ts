/** Shared data types used across the app. */

export type Lang = 'en' | 'id';

/** 'sd' = primary school (grades 1–6), 'smp_sma' = junior/senior high (7–12). */
export type Level = 'sd' | 'smp_sma';

/** One event day of one level, with its own times. A level has one or more days. */
export type EventDay = {
  id: string;
  level: Level;
  date: string; // "2026-12-19" (Asia/Jakarta calendar date); one day per level per date
  dayStart: string; // "08:30" first slot
  dayEnd: string; // "12:30" last slot ends by
  slotMinutes: number; // 5–60
  pauseMinutes: number; // 0–30: transition pause after every slot
  breakStart: string | null; // "10:00", or null = no break
  breakEnd: string | null; // "10:15"
};

/** Public event settings: per-level switches and SLC times, plus every level's days. */
export type Settings = {
  bookingOpen: boolean; // SMP–SMA parents can book online
  sdBookingOpen: boolean; // SD parents can book online
  slcStart: string | null; // "08:00" — SMP–SMA homeroom teachers (Student Led Conference) start here…
  slcMinutes: number | null; // 15 — …with slots this long; null = same as the other SMP–SMA teachers
  days: EventDay[];
};

/** A day as the admin sends it (new days have no id yet). */
export type DayInput = Omit<EventDay, 'id' | 'level'> & { id?: string };

/** Everything saved for one level from Event settings. SLC times: SMP–SMA only. */
export type LevelInput = { bookingOpen: boolean; days: DayInput[]; slcStart?: string | null; slcMinutes?: number | null };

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
  /** Ids of their level's event days this teacher does not attend. */
  offDays: string[];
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
