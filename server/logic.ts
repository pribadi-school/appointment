/**
 * Every rule of the booking system, ported from the old Postgres functions
 * (supabase/migrations/0001_schema.sql in git history). One function per
 * call the app can make; server/http.ts exposes them.
 *
 * The guarantees (README "How double booking is prevented"):
 *   - one booking per teacher per slot: UNIQUE bookings_teacher_slot_key;
 *     of two simultaneous inserts MySQL lets exactly one win.
 *   - a parent is in one room at a time: every booking/move by a phone number
 *     runs under that number's GET_LOCK, and checks for an overlapping
 *     booking inside the lock.
 *   - one slot per teacher per child: UNIQUE bookings_child_teacher_key.
 *
 * Errors are thrown as ApiError(code); the codes match ERROR_CODES in
 * src/lib/types.ts.
 */
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { childKey, firstNameKey, normalizePhone } from '../src/lib/phone.ts';
import { homeroomIds, homeroomOfOtherClass, parentClash } from '../src/lib/rules.ts';
import { teacherMinutes, teacherSlots, type OwnSchedule } from '../src/lib/time.ts';
import type { Booking, BusySlot, EventDay, Level, PublicSlot, Settings, Teacher } from '../src/lib/types.ts';
import { namesInRow, plainName } from './names.ts';
import { duplicateKey, exec, one, parentLockName, rows, tx, type Conn, type Pool, type Row } from './db.ts';

export class ApiError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
const fail = (code: string): never => {
  throw new ApiError(code);
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const CLASS_RE = /^((7|8|9|10|11|12)[A-Z]|[1-6])$/;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)(:00)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['booked', 'done', 'no_show'] as const;

/** epoch ms → 'YYYY-MM-DD HH:MM:SS.mmm' (UTC) for DATETIME columns */
export const sqlTime = (ms: number) => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');
/** DATETIME string (UTC) → epoch ms */
export const fromSqlTime = (s: unknown) => Date.parse(String(s).replace(' ', 'T') + 'Z');
/** 'HH:MM[:SS]' → minutes after midnight */
const minutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
/** 'HH:MM:SS' → 'HH:MM' */
const hhmm = (t: unknown) => (t == null ? null : String(t).slice(0, 5).padStart(5, '0'));
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const trimOrNull = (v: unknown) => str(v).trim() || null;
const charLen = (s: string) => [...s].length;

const randomToken = () => randomBytes(32).toString('hex');
export const hashSecret = (salt: string, secret: string) => createHash('sha256').update(`${salt}:${secret}`, 'utf8').digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[randomInt(32)]).join('');

function parseSlot(v: unknown): number {
  const ms = typeof v === 'number' ? v : Date.parse(str(v));
  if (!Number.isFinite(ms)) fail('INVALID_SLOT');
  return ms;
}

/** The phone typed by a parent, normalised, or INVALID_PHONE. */
function phoneOrFail(p: unknown): string {
  return normalizePhone(str(p)) ?? fail('INVALID_PHONE');
}

// ---------------------------------------------------------------------------
// Row mapping
// ---------------------------------------------------------------------------

/** The settings row (its old day columns are unused since event_days). */
type SettingsRow = Row & { booking_open: number; sd_booking_open: number; slc_start: string | null; slc_minutes: number | null };
type DayRow = Row & {
  id: string; level: string; date: string; day_start: string; day_end: string; slot_minutes: number; pause_minutes: number;
  break_start: string | null; break_end: string | null;
};
type TeacherRow = Row & {
  id: string; level: string; available: number; slot_count: number | null; day_start: string | null; slot_minutes: number | null;
  homeroom_class: string | null; off_days: string | null;
};
type BookingRow = Row & {
  id: string; code: string; teacher_id: string; slot_start: string; kind: string; status: string;
  parent_name: string | null; child_name: string | null; child_class: string | null; phone: string | null;
  child_key: string | null; note: string | null; lang: string; created_by: string; created_at: string;
};

const toDay = (d: DayRow): EventDay => ({
  id: d.id,
  level: d.level === 'sd' ? 'sd' : 'smp_sma',
  date: d.date,
  dayStart: hhmm(d.day_start)!,
  dayEnd: hhmm(d.day_end)!,
  slotMinutes: Number(d.slot_minutes),
  pauseMinutes: Number(d.pause_minutes ?? 0),
  breakStart: hhmm(d.break_start),
  breakEnd: hhmm(d.break_end),
});

export const toSettings = (r: SettingsRow, days: DayRow[]): Settings => ({
  bookingOpen: Boolean(r.booking_open),
  sdBookingOpen: Boolean(r.sd_booking_open),
  slcStart: hhmm(r.slc_start),
  slcMinutes: r.slc_minutes == null ? null : Number(r.slc_minutes),
  days: days.map(toDay).sort((a, b) => a.date.localeCompare(b.date) || a.level.localeCompare(b.level)),
});

/**
 * The settings fields of the app before event days (one SMP–SMA day plus an
 * optional second, one SD day), worked out from the days. Only so a page opened
 * before the update keeps working until it is reloaded; the app reads `days`.
 */
export function legacySettings(s: Settings) {
  const smp = s.days.filter((d) => d.level === 'smp_sma');
  const sd = s.days.filter((d) => d.level === 'sd');
  const eventDate = (sd[0] ?? smp[0])?.date ?? '';
  const main = smp.find((d) => d.date === eventDate) ?? smp[0];
  const second = smp.find((d) => d !== main) ?? null;
  const hasBreak = (d: EventDay | null | undefined) => Boolean(d?.breakStart && d?.breakEnd);
  const withBreak = hasBreak(main) ? main : hasBreak(second) ? second : null;
  return {
    eventDate,
    smpSecondDate: second?.date ?? null,
    dayStart: main?.dayStart ?? '08:30',
    dayEnd: main?.dayEnd ?? '12:30',
    slotMinutes: main?.slotMinutes ?? 10,
    pauseMinutes: main?.pauseMinutes ?? 0,
    breakStart: withBreak?.breakStart ?? null,
    breakEnd: withBreak?.breakEnd ?? null,
    breakDays: !second || (hasBreak(main) && hasBreak(second)) ? 'both' : withBreak === second ? 'second' : 'event',
    sdDayStart: sd[0]?.dayStart ?? '08:00',
    sdDayEnd: sd[0]?.dayEnd ?? '12:00',
    sdSlotMinutes: sd[0]?.slotMinutes ?? 15,
    sdPauseMinutes: sd[0]?.pauseMinutes ?? 0,
    sdBreakStart: sd[0]?.breakStart ?? null,
    sdBreakEnd: sd[0]?.breakEnd ?? null,
  };
}

export const toTeacher = (r: Row): Teacher => ({
  id: r.id as string,
  name: r.name as string,
  level: r.level === 'sd' ? 'sd' : 'smp_sma',
  slotCount: (r.slot_count as number | null) ?? null,
  dayStart: hhmm(r.day_start),
  slotMinutes: (r.slot_minutes as number | null) ?? null,
  subject: (r.subject as string | null) ?? null,
  grades: str(r.grades).split(',').filter(Boolean).map(Number),
  role: (r.role as string | null) ?? null,
  homeroomClass: (r.homeroom_class as string | null) ?? null,
  isLeadership: Boolean(r.is_leadership),
  room: (r.room as string | null) ?? null,
  available: Boolean(r.available),
  offDays: str(r.off_days).split(',').filter(Boolean),
  sortOrder: Number(r.sort_order ?? 0),
});

const toBooking = (b: BookingRow): Booking => ({
  id: b.id,
  code: b.code,
  teacherId: b.teacher_id,
  slotStart: fromSqlTime(b.slot_start),
  kind: b.kind as Booking['kind'],
  status: b.status as Booking['status'],
  parentName: b.parent_name,
  childName: b.child_name,
  childClass: b.child_class,
  phone: b.phone,
  note: b.note,
  lang: b.lang === 'id' ? 'id' : 'en',
  createdBy: b.created_by === 'admin' ? 'admin' : 'parent',
  createdAt: fromSqlTime(b.created_at),
});

// ---------------------------------------------------------------------------
// The slot grid
// ---------------------------------------------------------------------------

type Grid = { level: string; slot_count: number | null; day_start: string | null; slot_minutes: number | null; homeroom_class: string | null; off_days: string | null };

const ownOf = (t: Grid): OwnSchedule => ({
  level: t.level === 'sd' ? 'sd' : 'smp_sma',
  slotCount: t.slot_count ?? null,
  dayStart: hhmm(t.day_start),
  slotMinutes: t.slot_minutes ?? null,
  homeroomClass: t.homeroom_class,
  offDays: t.off_days ? t.off_days.split(',') : [],
});

/**
 * Is this the start of one of this teacher's slots, on one of their level's
 * days? Each day gives its own start, end, slot length, break and pause; a
 * teacher can override the first slot, the length and the number of slots.
 * Same helpers as the browser (src/lib/time.ts), so both always agree.
 */
export const teacherSlotOk = (s: Settings, t: Grid, slotMs: number): boolean => teacherSlots(s, ownOf(t)).includes(slotMs);

/** A teacher's slot length on the day of `slotMs` (days can differ). */
const minutesAt = (s: Settings, t: Grid, slotMs: number) => teacherMinutes(s, ownOf(t), slotMs);

/** SD: '1'…'6'; SMP–SMA: '7A'…'12Z'. */
const classFitsLevel = (cls: string | null, level: string) =>
  level === 'sd' ? /^[1-6]$/.test(cls ?? '') : /^(7|8|9|10|11|12)[A-Z]$/.test(cls ?? '');

// ---------------------------------------------------------------------------
// Live versions (what /api/live reports)
// ---------------------------------------------------------------------------

type Topic = 'slots' | 'teachers' | 'settings';

/** Tell polling phones that something changed. Called after the change is committed. */
async function bump(pool: Pool, ...topics: Topic[]) {
  await pool.query('UPDATE live_versions SET version = version + 1 WHERE topic IN (?)', [topics]);
}

// ---------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------

export type BookArgs = {
  teacherId: string; slotStart: number | string; parentName: string; childName: string;
  childClass: string; phone: string; lang?: string;
};

/** `fixedAdmins` come from the server settings (SYNAPSE_ADMIN_EMAILS); they cannot be removed on the page. */
export function createBackend(pool: Pool, database: string, clock: () => number = Date.now, fixedAdmins: string[] = []) {
  /** Settings with every level's days. `lock` on the settings row: it guards the days too (every writer locks it first). */
  const loadSettings = async (c: Pool | Conn, lock = '') => {
    const r = (await one<SettingsRow>(c, `SELECT * FROM settings WHERE id = 1 ${lock}`))!;
    return toSettings(r, await rows<DayRow>(c, 'SELECT * FROM event_days'));
  };

  async function requireSession(token: unknown, role: 'admin' | 'teacher') {
    const s = await one<{ token: string; teacher_id: string | null }>(
      pool,
      'SELECT token, teacher_id FROM sessions WHERE token = ? AND role = ? AND expires_at > ?',
      [str(token), role, sqlTime(clock())],
    );
    return s ?? fail('SESSION_EXPIRED');
  }

  const failures = async (key: string, windowMin: number) =>
    (await one<{ n: number }>(pool, 'SELECT COUNT(*) AS n FROM login_failures WHERE lock_key = ? AND at > ?', [
      key,
      sqlTime(clock() - windowMin * 60_000),
    ]))!.n;
  const addFailure = (key: string) =>
    pool.query('INSERT INTO login_failures (lock_key, at) VALUES (?, ?)', [key, sqlTime(clock())]);
  const secret = (name: string) => one<{ salt: string; hash: string }>(pool, 'SELECT salt, hash FROM secrets WHERE name = ?', [name]);

  async function newSession(role: 'admin' | 'teacher', teacherId: string | null, hours: number) {
    const token = randomToken();
    const expiresAt = clock() + hours * 3600_000;
    await pool.query('DELETE FROM sessions WHERE expires_at < ?', [sqlTime(clock())]);
    await pool.query('INSERT INTO sessions (token, role, teacher_id, expires_at) VALUES (?, ?, ?, ?)', [
      token, role, teacherId, sqlTime(expiresAt),
    ]);
    return { token, expiresAt, ...(teacherId ? { teacherId } : {}) };
  }

  /** The admin must type the password again for dangerous actions; counts toward the admin lock-out. */
  async function recheckAdminPassword(password: unknown) {
    if ((await failures('admin', 15)) >= 30) fail('LOCKED');
    const sec = await secret('admin_password');
    if (!sec || !sameHash(hashSecret(sec.salt, str(password)), sec.hash)) {
      await addFailure('admin');
      fail('BAD_PASSWORD');
    }
  }

  async function storeTeacherPin(pin: unknown) {
    const p = str(pin);
    if (!/^[0-9]{4,10}$/.test(p)) fail('INVALID_PIN');
    const salt = randomToken();
    await tx(pool, async (c) => {
      await c.query(
        'INSERT INTO secrets (name, salt, hash) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE salt = VALUES(salt), hash = VALUES(hash)',
        ['teacher_pin', salt, hashSecret(salt, p)],
      );
      await c.query(`DELETE FROM sessions WHERE role = 'teacher'`);
      await c.query(`DELETE FROM login_failures WHERE lock_key LIKE 'teacher:%'`);
    });
  }

  /**
   * Would [slot, slot + len) at `level` clash with this phone's bookings?
   * Fails PARENT_BUSY on an overlap (any level) and, when `walkGap` (parents),
   * PARENT_TOO_CLOSE for SMP–SMA back to back. (Caller holds the phone's lock.)
   */
  async function checkParentClash(c: Conn, s: Settings, phone: string, slotMs: number, len: number, level: string, teacherId: string, exclude: string | null, walkGap: boolean) {
    const mine = await rows<BookingRow & Grid>(
      c,
      `SELECT b.id, b.teacher_id, b.slot_start, t.level, t.slot_count, t.day_start, t.slot_minutes, t.homeroom_class, t.off_days
         FROM bookings b JOIN teachers t ON t.id = b.teacher_id
        WHERE b.phone = ? AND b.kind = 'booking'`,
      [phone],
    );
    const held = mine
      .filter((b) => b.id !== exclude)
      .map((b) => ({ start: fromSqlTime(b.slot_start), minutes: minutesAt(s, b, fromSqlTime(b.slot_start)), level: b.level === 'sd' ? ('sd' as const) : ('smp_sma' as const), teacherId: b.teacher_id }));
    const clash = parentClash(slotMs, len, level === 'sd' ? 'sd' : 'smp_sma', teacherId, held, walkGap);
    if (clash === 'busy') fail('PARENT_BUSY');
    if (clash === 'tooClose') fail('PARENT_TOO_CLOSE');
  }

  /** SMP–SMA parents: the class's homeroom teacher (Student Led Conference) first. Ids of the homeroom teacher(s), or []. */
  async function homeroomOf(c: Conn, childClass: string) {
    const list = await rows<TeacherRow>(c, `SELECT id, level, available, homeroom_class FROM teachers WHERE level = 'smp_sma' AND homeroom_class = ?`, [childClass]);
    return homeroomIds(list.map((t) => ({ id: t.id, level: 'smp_sma', homeroomClass: t.homeroom_class, available: Boolean(t.available) })), childClass);
  }

  /** Turn a duplicate-key error into the friendly code; rethrow anything else. */
  function mapDuplicate(e: unknown): never {
    const key = duplicateKey(e);
    if (key === 'bookings_teacher_slot_key') fail('SLOT_TAKEN');
    if (key === 'bookings_parent_slot_key') fail('PARENT_BUSY');
    if (key === 'bookings_child_teacher_key') fail('ALREADY_BOOKED_TEACHER');
    if (key) fail('UNKNOWN');
    throw e;
  }

  /** Insert a row, drawing a new booking code if the random one already exists. */
  async function insertWithCode(c: Conn, sql: string, params: (code: string) => unknown[]) {
    for (let tries = 0; ; tries++) {
      const code = newCode();
      try {
        await c.query(sql, params(code));
        return code;
      } catch (e) {
        if (duplicateKey(e) === 'bookings_code_key' && tries < 5) continue;
        throw e;
      }
    }
  }

  /**
   * The one place a parent booking is inserted: by parents (book) and by the
   * admin for walk-ins (adminBook, where the phone is optional).
   */
  async function insertBooking(a: BookArgs, createdBy: 'parent' | 'admin', checkOpen: boolean) {
    const parentName = str(a.parentName).trim();
    const childName = str(a.childName).trim().replace(/\s+/g, ' ');
    const childClass = str(a.childClass).trim().toUpperCase();
    if (
      charLen(parentName) < 2 || charLen(parentName) > 80 ||
      charLen(childName) < 2 || charLen(childName) > 80 ||
      !CLASS_RE.test(childClass)
    ) fail('INVALID_INPUT');
    const phone = createdBy === 'admin' && str(a.phone).trim() === '' ? null : phoneOrFail(a.phone);
    const slotMs = parseSlot(a.slotStart);
    const teacherId = str(a.teacherId);

    const run = async (c: Conn) => {
      // Shared locks: settings and the teacher can't change under this booking.
      const s = await loadSettings(c, 'LOCK IN SHARE MODE');
      const t = await one<TeacherRow>(c, 'SELECT * FROM teachers WHERE id = ? LOCK IN SHARE MODE', [teacherId]);
      if (!t || !t.available) fail('TEACHER_UNAVAILABLE');
      // Each level has its own booking switch.
      if (checkOpen && !(t!.level === 'sd' ? s.sdBookingOpen : s.bookingOpen)) fail('BOOKING_CLOSED');
      // An SD child books SD classes only, an SMP–SMA child SMP–SMA teachers only.
      if (!classFitsLevel(childClass, t!.level)) fail('INVALID_INPUT');
      if (!teacherSlotOk(s, t!, slotMs)) fail('INVALID_SLOT');
      if (phone) await checkParentClash(c, s, phone, slotMs, minutesAt(s, t!, slotMs), t!.level, teacherId, null, createdBy === 'parent');
      if (createdBy === 'parent' && phone && t!.level === 'smp_sma') {
        // Homeroom teachers only see their own class's parents (Student Led Conference).
        if (homeroomOfOtherClass({ level: 'smp_sma', homeroomClass: t!.homeroom_class }, childClass)) fail('HOMEROOM_OTHER_CLASS');
        const ids = await homeroomOf(c, childClass);
        if (ids.length && !ids.includes(teacherId)) {
          const slc = await one(
            c,
            `SELECT 1 FROM bookings WHERE phone = ? AND kind = 'booking' AND child_key = ? AND teacher_id IN (${ids.map(() => '?').join(',')})`,
            [phone, childKey(childName), ...ids],
          );
          if (!slc) fail('HOMEROOM_FIRST');
        }
      }
      const id = randomUUID();
      try {
        const code = await insertWithCode(
          c,
          `INSERT INTO bookings (id, code, teacher_id, slot_start, kind, parent_name, child_name, child_class, phone, child_key, lang, created_by, created_at)
           VALUES (?, ?, ?, ?, 'booking', ?, ?, ?, ?, ?, ?, ?, ?)`,
          (code) => [
            id, code, teacherId, sqlTime(slotMs), parentName, childName, childClass, phone, childKey(childName),
            a.lang === 'id' ? 'id' : 'en', createdBy, sqlTime(clock()),
          ],
        );
        return { id, code };
      } catch (e) {
        return mapDuplicate(e);
      }
    };
    // The per-phone lock makes "one room at a time" safe against a parent
    // booking two overlapping slots at the same instant.
    const out = await tx(pool, run, phone ? parentLockName(database, phone) : undefined);
    await bump(pool, 'slots');
    return out;
  }

  const bookingsWhere = async (where: string, params: unknown[], order = 'slot_start') =>
    (await rows<BookingRow>(pool, `SELECT * FROM bookings WHERE ${where} ORDER BY ${order}`, params)).map(toBooking);

  const notesMap = (list: { booking_id: string; note: string }[]) => Object.fromEntries(list.map((n) => [n.booking_id, n.note]));

  return {
    // ----------------------------------------------------------- public data
    async getSettings(): Promise<Settings> {
      return loadSettings(pool);
    },

    async getTeachers(): Promise<Teacher[]> {
      return (await rows(pool, 'SELECT * FROM teachers ORDER BY sort_order, name')).map(toTeacher);
    },

    /** What the public may know about each slot: taken/done and "8B – A.". Never names or phones. */
    async getSlots(): Promise<PublicSlot[]> {
      const list = await rows<BookingRow>(pool, 'SELECT teacher_id, slot_start, kind, status, child_class, child_name FROM bookings');
      return list.map((b) => ({
        teacherId: b.teacher_id,
        slotStart: fromSqlTime(b.slot_start),
        status: b.status === 'done' || b.status === 'no_show' ? 'done' : 'taken',
        label: b.kind === 'booking' ? `${b.child_class} – ${([...(b.child_name ?? '')][0] ?? '').toUpperCase()}.` : null,
      }));
    },

    async liveVersions(): Promise<Record<Topic, number>> {
      const list = await rows<{ topic: Topic; version: number | string }>(pool, 'SELECT topic, version FROM live_versions');
      return Object.fromEntries(list.map((r) => [r.topic, Number(r.version)])) as Record<Topic, number>;
    },

    /**
     * Live dashboard (/now, public, no sign-in): consultations within 3 hours
     * of now. Only code, teacher, time, status, class and the child's name:
     * never the parent's name or phone.
     */
    async nowBoard() {
      const list = await rows<BookingRow>(
        pool,
        `SELECT id, code, teacher_id, slot_start, kind, status, child_class, child_name FROM bookings
          WHERE kind = 'booking' AND slot_start BETWEEN ? AND ? ORDER BY slot_start`,
        [sqlTime(clock() - 3 * 3600_000), sqlTime(clock() + 3 * 3600_000)],
      );
      return list.map((b) => ({
        id: b.id, code: b.code, teacherId: b.teacher_id, slotStart: fromSqlTime(b.slot_start),
        kind: b.kind, status: b.status, childClass: b.child_class, childName: b.child_name,
      }));
    },

    // ----------------------------------------------------------- parents
    /** Book a slot. Of two simultaneous calls for the same teacher and time, exactly one succeeds. */
    async book(a: BookArgs) {
      const s = await loadSettings(pool);
      if (!s.bookingOpen && !s.sdBookingOpen) fail('BOOKING_CLOSED'); // per level: checked in insertBooking
      if (parseSlot(a.slotStart) <= clock()) fail('SLOT_PASSED');
      return insertBooking(a, 'parent', true);
    },

    /** Times this phone is already booked; no names, only whether it's for this child. */
    async busySlots(phone: unknown, childName: unknown): Promise<BusySlot[]> {
      const p = normalizePhone(str(phone));
      if (!p) return [];
      const key = childKey(str(childName));
      const list = await rows<BookingRow>(pool, `SELECT slot_start, teacher_id, child_key FROM bookings WHERE phone = ? AND kind = 'booking'`, [p]);
      return list.map((b) => ({ slotStart: fromSqlTime(b.slot_start), teacherId: b.teacher_id, sameChild: b.child_key === key }));
    },

    /** "My schedule": all bookings for this phone, if the child's first name matches one of them (siblings included). */
    async parentBookings(phone: unknown, childName: unknown): Promise<Booking[]> {
      const p = phoneOrFail(phone);
      const first = firstNameKey(str(childName));
      const list = await bookingsWhere(`phone = ? AND kind = 'booking'`, [p]);
      if (!first || !list.some((b) => firstNameKey(b.childName ?? '') === first)) return [];
      return list;
    },

    /** Cancel one of your own bookings. The slot frees up instantly. */
    async parentCancel(bookingId: unknown, phone: unknown, childName: unknown) {
      const p = phoneOrFail(phone);
      const first = firstNameKey(str(childName));
      const mine = await rows<BookingRow>(pool, `SELECT * FROM bookings WHERE phone = ? AND kind = 'booking'`, [p]);
      if (!first || !mine.some((b) => firstNameKey(b.child_name ?? '') === first)) fail('NOT_FOUND');
      const b = mine.find((x) => x.id === str(bookingId)) ?? fail('NOT_FOUND');
      if (b.status !== 'booked' || fromSqlTime(b.slot_start) <= clock()) fail('CANNOT_CANCEL');
      await tx(
        pool,
        async (c) => {
          // The Student Led Conference goes last: not while this child has other SMP–SMA bookings.
          if (b.child_class && (await homeroomOf(c, b.child_class)).includes(b.teacher_id)) {
            const others = await one(
              c,
              `SELECT 1 FROM bookings x JOIN teachers t ON t.id = x.teacher_id
                WHERE x.phone = ? AND x.kind = 'booking' AND x.child_key = ? AND x.id <> ? AND t.level = 'smp_sma'`,
              [p, b.child_key, b.id],
            );
            if (others) fail('CANCEL_OTHERS_FIRST');
          }
          await c.query('DELETE FROM bookings WHERE id = ?', [b.id]);
        },
        parentLockName(database, p),
      );
      await bump(pool, 'slots');
    },

    // ----------------------------------------------------------- teachers
    /**
     * Name + the PIN shared by all teachers. Wrong PINs lock out only that
     * teacher ('teacher:<id>'), never everyone: a global counter would let
     * anyone lock all teachers out on the day. 10 tries per 10 minutes.
     */
    async teacherLogin(teacherId: unknown, pin: unknown) {
      const id = str(teacherId);
      const key = `teacher:${id}`;
      if (!(await one(pool, 'SELECT 1 FROM teachers WHERE id = ?', [id]))) fail('NOT_FOUND');
      if ((await failures(key, 10)) >= 10) fail('LOCKED');
      const sec = (await secret('teacher_pin')) ?? fail('PIN_NOT_SET');
      if (!sameHash(hashSecret(sec.salt, str(pin)), sec.hash)) {
        await addFailure(key);
        fail('BAD_PIN');
      }
      await pool.query('DELETE FROM login_failures WHERE lock_key = ?', [key]);
      return newSession('teacher', id, 18);
    },

    async teacherSchedule(token: unknown) {
      const s = await requireSession(token, 'teacher');
      return bookingsWhere('teacher_id = ?', [s.teacher_id]);
    },

    async teacherSetStatus(token: unknown, bookingId: unknown, status: unknown) {
      const s = await requireSession(token, 'teacher');
      if (!STATUSES.includes(status as never)) fail('INVALID_INPUT');
      const n = await exec(pool, `UPDATE bookings SET status = ? WHERE id = ? AND teacher_id = ? AND kind = 'booking'`, [
        status, str(bookingId), s.teacher_id,
      ]);
      if (!n) fail('NOT_FOUND');
      await bump(pool, 'slots');
    },

    /** A teacher books one of their own free times for a parent (like an admin walk-in: phone optional, any time). */
    async teacherBook(token: unknown, a: BookArgs) {
      const s = await requireSession(token, 'teacher');
      return insertBooking({ ...a, teacherId: s.teacher_id ?? '' }, 'admin', false);
    },

    /** {bookingId: note} for the signed-in teacher's own consultations. */
    async teacherNotes(token: unknown) {
      const s = await requireSession(token, 'teacher');
      return notesMap(
        await rows(pool, 'SELECT n.booking_id, n.note FROM teacher_notes n JOIN bookings b ON b.id = n.booking_id WHERE b.teacher_id = ?', [
          s.teacher_id,
        ]),
      );
    },

    /** Save (or clear, with empty text) the note on one of your own consultations. Never shown to parents. */
    async teacherSetNote(token: unknown, bookingId: unknown, note: unknown) {
      const s = await requireSession(token, 'teacher');
      const id = str(bookingId);
      const text = str(note).trim();
      if (!(await one(pool, `SELECT 1 FROM bookings WHERE id = ? AND teacher_id = ? AND kind = 'booking'`, [id, s.teacher_id]))) fail('NOT_FOUND');
      if (charLen(text) > 2000) fail('INVALID_INPUT');
      if (!text) await pool.query('DELETE FROM teacher_notes WHERE booking_id = ?', [id]);
      else
        await pool.query(
          'INSERT INTO teacher_notes (booking_id, note, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE note = VALUES(note), updated_at = VALUES(updated_at)',
          [id, text, sqlTime(clock())],
        );
    },

    async logout(token: unknown) {
      await pool.query('DELETE FROM sessions WHERE token = ?', [str(token)]);
    },

    // ----------------------------------------------- school sign-in (Synapse)
    // Only server/synapse.ts calls these, after Synapse has proved the email.
    // They are not in http.ts's POSTS, so a browser can't call them.
    async teachersByEmail(email: string) {
      return rows<{ id: string; name: string }>(
        pool,
        'SELECT t.id, t.name FROM teacher_emails e JOIN teachers t ON t.id = e.teacher_id WHERE e.email = ? ORDER BY t.level, t.sort_order',
        [email],
      );
    },

    async ssoTeacher(email: string, teacherId: string) {
      if (!(await one(pool, 'SELECT 1 FROM teacher_emails WHERE email = ? AND teacher_id = ?', [email, teacherId]))) fail('NOT_FOUND');
      return newSession('teacher', teacherId, 18);
    },

    ssoAdmin: () => newSession('admin', null, 12),

    /** Link school emails to teacher rows by name (titles ignored). Safe to run again. */
    async linkTeacherEmails(people: { name: string; email: string }[]) {
      const byName = new Map(people.filter((p) => p.email).map((p) => [plainName(p.name), p.email.trim().toLowerCase()]));
      let linked = 0;
      const unmatched: string[] = [];
      for (const t of await rows<{ id: string; name: string }>(pool, 'SELECT id, name FROM teachers')) {
        for (const n of namesInRow(t.name)) {
          const email = byName.get(n);
          if (!email) unmatched.push(n);
          else {
            await pool.query('INSERT IGNORE INTO teacher_emails (email, teacher_id) VALUES (?, ?)', [email, t.id]);
            linked++;
          }
        }
      }
      return { linked, unmatched };
    },

    // ----------------------------------------------------------- admin
    async adminLogin(password: unknown) {
      if ((await failures('admin', 15)) >= 30) fail('LOCKED');
      const sec = (await secret('admin_password')) ?? fail('ADMIN_NOT_SET');
      if (!sameHash(hashSecret(sec.salt, str(password)), sec.hash)) {
        await addFailure('admin');
        fail('BAD_PASSWORD');
      }
      return newSession('admin', null, 12);
    },

    async adminBookings(token: unknown) {
      await requireSession(token, 'admin');
      return bookingsWhere('1 = 1', [], 'slot_start, teacher_id');
    },

    /** {bookingId: note} for every consultation. */
    async adminNotes(token: unknown) {
      await requireSession(token, 'admin');
      return notesMap(await rows(pool, 'SELECT n.booking_id, n.note FROM teacher_notes n JOIN bookings b ON b.id = n.booking_id'));
    },

    /** Walk-ins: works even when booking is closed or the slot has started. Phone optional. */
    async adminBook(token: unknown, a: BookArgs) {
      await requireSession(token, 'admin');
      return insertBooking(a, 'admin', false);
    },

    async adminMove(token: unknown, bookingId: unknown, teacherId: unknown, slotStart: unknown) {
      await requireSession(token, 'admin');
      const id = str(bookingId);
      const tId = str(teacherId);
      const slotMs = parseSlot(slotStart);
      const before = (await one<BookingRow>(pool, 'SELECT * FROM bookings WHERE id = ?', [id])) ?? fail('NOT_FOUND');
      const lock = before.kind === 'booking' && before.phone ? parentLockName(database, before.phone) : undefined;
      await tx(
        pool,
        async (c) => {
          const s = await loadSettings(c, 'LOCK IN SHARE MODE');
          const b = (await one<BookingRow>(c, 'SELECT * FROM bookings WHERE id = ? FOR UPDATE', [id])) ?? fail('NOT_FOUND');
          const t = (await one<TeacherRow>(c, 'SELECT * FROM teachers WHERE id = ? LOCK IN SHARE MODE', [tId])) ?? fail('NOT_FOUND');
          if (!teacherSlotOk(s, t, slotMs)) fail('INVALID_SLOT');
          if (b.kind === 'booking' && !classFitsLevel(b.child_class, t.level)) fail('INVALID_INPUT');
          if (b.kind === 'booking' && b.phone) await checkParentClash(c, s, b.phone, slotMs, minutesAt(s, t, slotMs), t.level, tId, b.id, false);
          try {
            await c.query('UPDATE bookings SET teacher_id = ?, slot_start = ? WHERE id = ?', [tId, sqlTime(slotMs), id]);
          } catch (e) {
            mapDuplicate(e);
          }
        },
        lock,
      );
      await bump(pool, 'slots');
    },

    /** Cancels a booking or removes a block. */
    async adminCancel(token: unknown, bookingId: unknown) {
      await requireSession(token, 'admin');
      await pool.query('DELETE FROM bookings WHERE id = ?', [str(bookingId)]);
      await bump(pool, 'slots');
    },

    async adminSetStatus(token: unknown, bookingId: unknown, status: unknown) {
      await requireSession(token, 'admin');
      if (!STATUSES.includes(status as never)) fail('INVALID_INPUT');
      await pool.query(`UPDATE bookings SET status = ? WHERE id = ? AND kind = 'booking'`, [status, str(bookingId)]);
      await bump(pool, 'slots');
    },

    /** Block a slot, e.g. a teacher's break. Shows as "Taken" to parents. */
    async adminBlock(token: unknown, teacherId: unknown, slotStart: unknown, note: unknown) {
      await requireSession(token, 'admin');
      const tId = str(teacherId);
      const slotMs = parseSlot(slotStart);
      await tx(pool, async (c) => {
        const s = await loadSettings(c, 'LOCK IN SHARE MODE');
        const t = await one<TeacherRow>(c, 'SELECT * FROM teachers WHERE id = ? LOCK IN SHARE MODE', [tId]);
        if (!t || !teacherSlotOk(s, t, slotMs)) fail('INVALID_SLOT');
        try {
          await insertWithCode(
            c,
            `INSERT INTO bookings (id, code, teacher_id, slot_start, kind, note, created_by, created_at) VALUES (?, ?, ?, ?, 'blocked', ?, 'admin', ?)`,
            (code) => [randomUUID(), code, tId, sqlTime(slotMs), trimOrNull(note), sqlTime(clock())],
          );
        } catch (e) {
          if (duplicateKey(e)) fail('SLOT_TAKEN');
          throw e;
        }
      });
      await bump(pool, 'slots');
    },

    /** Create (no id) or update a teacher. Returns the teacher id. */
    async adminSaveTeacher(token: unknown, input: Partial<Teacher> & { name: string }) {
      await requireSession(token, 'admin');
      const t = (input ?? {}) as Record<string, unknown>;
      const level = str(t.level) || 'smp_sma';
      const name = str(t.name).trim();
      const subject = trimOrNull(t.subject);
      const role = trimOrNull(t.role);
      const room = trimOrNull(t.room);
      const homeroom = str(t.homeroomClass).trim().toUpperCase() || null;
      const rawGrades = Array.isArray(t.grades) ? t.grades : [];
      const grades = rawGrades.map(Number);
      const optInt = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
      const slotCount = optInt(t.slotCount);
      const slotMinutes = optInt(t.slotMinutes);
      const dayStart = str(t.dayStart) || null;
      const sortOrder = optInt(t.sortOrder);
      // Not sent (a page opened before this existed) = leave as it is.
      const offDays = t.offDays == null ? null : Array.isArray(t.offDays) ? [...new Set(t.offDays.map(str))] : [''];
      const bool = (v: unknown, dflt: boolean) => (v === null || v === undefined ? dflt : v === true || v === 'true');

      const bad =
        charLen(name) < 2 || charLen(name) > 120 ||
        (level !== 'sd' && level !== 'smp_sma') ||
        [subject, role, room].some((v) => v !== null && charLen(v) > 200) ||
        grades.some((g) => !Number.isInteger(g) || (level === 'sd' ? g < 1 || g > 6 : g < 7 || g > 12)) ||
        (homeroom !== null && !CLASS_RE.test(homeroom)) ||
        (level === 'sd' ? !/^[1-6]$/.test(homeroom ?? '') : homeroom !== null && /^[1-6]$/.test(homeroom)) ||
        (slotCount !== null && (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 96)) ||
        (slotMinutes !== null && (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 60)) ||
        (dayStart !== null && !TIME_RE.test(dayStart)) ||
        (sortOrder !== null && !Number.isInteger(sortOrder)) ||
        (offDays !== null && (offDays.length > 30 || offDays.some((d) => !/^[0-9a-f-]{36}$/i.test(d))));
      if (bad) fail('INVALID_INPUT');

      const values = {
        name, level, subject, grades: grades.join(','), role, homeroom_class: homeroom,
        is_leadership: bool(t.isLeadership, false) ? 1 : 0, room, available: bool(t.available, true) ? 1 : 0,
        slot_count: slotCount, day_start: dayStart, slot_minutes: slotMinutes,
        ...(offDays === null ? {} : { off_days: offDays.join(',') || null }),
      };
      // Left out (the quick switches in the table) = keep the linked emails; blank = remove them.
      const typed = (t as { email?: unknown }).email;
      const emails = typed === undefined ? null : [...new Set(str(typed).toLowerCase().split(/[\s,;]+/).filter(Boolean))];
      if (emails && (emails.length > 5 || emails.some((e) => e.length > 190 || !/^[^@]+@pribadidepok\.sch\.id$/.test(e)))) fail('INVALID_INPUT');
      const linkEmails = async (c: Parameters<Parameters<typeof tx>[1]>[0], teacherId: string) => {
        if (!emails) return;
        await c.query('DELETE FROM teacher_emails WHERE teacher_id = ?', [teacherId]);
        for (const e of emails) await c.query('INSERT INTO teacher_emails (email, teacher_id) VALUES (?, ?)', [e, teacherId]);
      };
      const id = str(t.id) || null;
      const out = await tx(pool, async (c) => {
        if (!id) {
          const newId = randomUUID();
          const order = sortOrder ?? Number((await one<{ n: number }>(c, 'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM teachers'))!.n);
          await c.query('INSERT INTO teachers SET ?', [{ ...values, id: newId, sort_order: order, created_at: sqlTime(clock()) }]);
          await linkEmails(c, newId);
          return newId;
        }
        const s = await loadSettings(c, 'LOCK IN SHARE MODE');
        const found = await one<TeacherRow>(c, 'SELECT id, off_days FROM teachers WHERE id = ? FOR UPDATE', [id]);
        if (!found) fail('NOT_FOUND');
        await c.query('UPDATE teachers SET ? WHERE id = ?', [sortOrder === null ? values : { ...values, sort_order: sortOrder }, id]);
        // Changing the level or grid must not strand existing bookings off the
        // new grid, or with a child of the other level.
        const grid = { level, slot_count: slotCount, day_start: dayStart, slot_minutes: slotMinutes, homeroom_class: homeroom, off_days: offDays === null ? found!.off_days : offDays.join(',') || null };
        const mine = await rows<BookingRow>(c, 'SELECT slot_start, kind, child_class FROM bookings WHERE teacher_id = ?', [id]);
        if (mine.some((b) => !teacherSlotOk(s, grid, fromSqlTime(b.slot_start)) || (b.kind === 'booking' && !classFitsLevel(b.child_class, level))))
          fail('SCHEDULE_CONFLICT'); // rolls back the update
        await linkEmails(c, id);
        return id;
      });
      await bump(pool, 'teachers');
      return out;
    },

    /** Set the room for every teacher of one subject at once. Returns how many changed. */
    async adminSetRoomForSubject(token: unknown, subject: unknown, room: unknown) {
      await requireSession(token, 'admin');
      const r = trimOrNull(room);
      if (r !== null && charLen(r) > 200) fail('INVALID_INPUT');
      const n = await exec(pool, `UPDATE teachers SET room = ? WHERE COALESCE(subject, '') = ?`, [r, str(subject)]);
      await bump(pool, 'teachers');
      return n;
    },

    /** Deletes the teacher AND their bookings. */
    /** School emails linked to each teacher. Admins only: the public teacher list never carries them. */
    async adminTeacherEmails(token: unknown) {
      await requireSession(token, 'admin');
      const map: Record<string, string> = {};
      for (const r of await rows<{ teacher_id: string; email: string }>(pool, 'SELECT teacher_id, email FROM teacher_emails ORDER BY email'))
        map[r.teacher_id] = map[r.teacher_id] ? `${map[r.teacher_id]}, ${r.email}` : r.email;
      return map;
    },

    async isAdminEmail(email: string) {
      return fixedAdmins.includes(email) || Boolean(await one(pool, 'SELECT 1 AS x FROM admin_emails WHERE email = ?', [email]));
    },

    async adminAccounts(token: unknown) {
      await requireSession(token, 'admin');
      const added = await rows<{ email: string }>(pool, 'SELECT email FROM admin_emails ORDER BY email');
      return [
        ...fixedAdmins.map((email) => ({ email, fixed: true })),
        ...added.filter((r) => !fixedAdmins.includes(r.email)).map((r) => ({ email: r.email, fixed: false })),
      ];
    },

    async adminAddAccount(token: unknown, email: unknown) {
      await requireSession(token, 'admin');
      const e = str(email).trim().toLowerCase();
      if (e.length > 190 || !/^[^@\s,]+@pribadidepok\.sch\.id$/.test(e)) fail('INVALID_INPUT');
      await pool.query('INSERT IGNORE INTO admin_emails (email) VALUES (?)', [e]);
    },

    /** Removing an admin also signs out every other admin device, so the removed one cannot carry on. */
    async adminRemoveAccount(token: unknown, email: unknown) {
      const s = await requireSession(token, 'admin');
      if (await exec(pool, 'DELETE FROM admin_emails WHERE email = ?', [str(email).toLowerCase()]))
        await exec(pool, "DELETE FROM sessions WHERE role = 'admin' AND token <> ?", [s.token]);
    },

    async adminDeleteTeacher(token: unknown, teacherId: unknown) {
      await requireSession(token, 'admin');
      await pool.query('DELETE FROM teachers WHERE id = ?', [str(teacherId)]);
      await bump(pool, 'teachers', 'slots');
    },

    /**
     * Save one level from Event settings: its booking switch, its days (each
     * with its own times) and, for SMP–SMA, the Student Led Conference times.
     * A day whose date changes takes that level's bookings with it. Refuses
     * (SCHEDULE_CONFLICT, nothing saved) if any booking of the level wouldn't fit.
     */
    async adminSaveLevel(token: unknown, levelArg: unknown, input: unknown) {
      await requireSession(token, 'admin');
      if (levelArg !== 'sd' && levelArg !== 'smp_sma') fail('INVALID_INPUT');
      const level = levelArg as Level;
      const x = (input ?? {}) as Record<string, unknown>;
      const len = (v: unknown) => Number.isInteger(v) && (v as number) >= 5 && (v as number) <= 60;
      const pause = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 30;
      const time = (v: unknown) => TIME_RE.test(str(v)) && minutes(str(v)) % 5 === 0;
      const realDate = (v: unknown) => DATE_RE.test(str(v)) && !Number.isNaN(Date.parse(str(v) + 'T00:00:00Z')) && new Date(str(v) + 'T00:00:00Z').toISOString().startsWith(str(v));
      if (typeof x.bookingOpen !== 'boolean' || !Array.isArray(x.days) || x.days.length < 1 || x.days.length > 14) fail('INVALID_INPUT');
      const days = (x.days as Record<string, unknown>[]).map((d) => {
        const brk = [trimOrNull(d?.breakStart), trimOrNull(d?.breakEnd)];
        if (
          !d || !realDate(d.date) || !time(d.dayStart) || !time(d.dayEnd) || minutes(str(d.dayStart)) >= minutes(str(d.dayEnd)) ||
          !len(d.slotMinutes) || !pause(d.pauseMinutes)
        ) fail('INVALID_INPUT');
        // A break: both empty (none), or start < end, on 5-minute steps.
        if ((brk[0] || brk[1]) && (!time(brk[0]) || !time(brk[1]) || minutes(brk[0]!) >= minutes(brk[1]!))) fail('INVALID_INPUT');
        return {
          id: trimOrNull(d.id), date: str(d.date), dayStart: str(d.dayStart), dayEnd: str(d.dayEnd),
          slotMinutes: d.slotMinutes as number, pauseMinutes: d.pauseMinutes as number, breakStart: brk[0], breakEnd: brk[1],
        };
      });
      if (new Set(days.map((d) => d.date)).size !== days.length) fail('INVALID_INPUT'); // one day per date
      // Student Led Conference times (SMP–SMA): both empty, or a start on 5 minutes + 5–60 min.
      const slcStart = trimOrNull(x.slcStart);
      const slcMin = x.slcMinutes === null || x.slcMinutes === undefined ? null : x.slcMinutes;
      if (level === 'smp_sma') {
        if ((slcStart === null) !== (slcMin === null)) fail('INVALID_INPUT');
        if (slcStart !== null && (!time(slcStart) || !len(slcMin))) fail('INVALID_INPUT');
      }
      await tx(pool, async (c) => {
        await one(c, 'SELECT id FROM settings WHERE id = 1 FOR UPDATE'); // bookings hold it shared: no booking in between
        const old = await rows<DayRow>(c, 'SELECT * FROM event_days WHERE level = ?', [level]);
        const oldById = new Map(old.map((d) => [d.id, d]));
        // Bookings move with their day (this level's teachers only: SD and SMP–SMA can share a date).
        // Parked 100 years ahead first, so swapping two days can't trip the unique keys.
        const PARK = 36500;
        const moving = days.filter((d) => d.id && oldById.has(d.id) && oldById.get(d.id)!.date !== d.date);
        for (const d of moving) {
          const from = oldById.get(d.id!)!.date;
          const shift = Math.round((Date.parse(d.date) - Date.parse(from)) / 86_400_000);
          const start = Date.parse(from + 'T00:00:00+07:00');
          await c.query(
            `UPDATE bookings b JOIN teachers t ON t.id = b.teacher_id SET b.slot_start = b.slot_start + INTERVAL ? DAY
              WHERE t.level = ? AND b.slot_start >= ? AND b.slot_start < ?`,
            [shift + PARK, level, sqlTime(start), sqlTime(start + 86_400_000)],
          );
        }
        if (moving.length) await c.query('UPDATE bookings SET slot_start = slot_start - INTERVAL ? DAY WHERE slot_start >= ?', [PARK, sqlTime(Date.parse('2090-01-01T00:00:00Z'))]);
        // Replace the level's days (same ids where they were given).
        await c.query('DELETE FROM event_days WHERE level = ?', [level]);
        for (const d of days) {
          await c.query(
            `INSERT INTO event_days (id, level, date, day_start, day_end, slot_minutes, pause_minutes, break_start, break_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [d.id && oldById.has(d.id) ? d.id : randomUUID(), level, d.date, d.dayStart, d.dayEnd, d.slotMinutes, d.pauseMinutes, d.breakStart, d.breakEnd],
          );
        }
        if (level === 'sd') await c.query('UPDATE settings SET sd_booking_open = ?, updated_at = ? WHERE id = 1', [x.bookingOpen ? 1 : 0, sqlTime(clock())]);
        else
          await c.query('UPDATE settings SET booking_open = ?, slc_start = ?, slc_minutes = ?, updated_at = ? WHERE id = 1', [
            x.bookingOpen ? 1 : 0, slcStart, slcMin, sqlTime(clock()),
          ]);
        const s = await loadSettings(c);
        const mine = await rows<BookingRow & Grid>(
          c,
          'SELECT b.slot_start, t.level, t.slot_count, t.day_start, t.slot_minutes, t.homeroom_class, t.off_days FROM bookings b JOIN teachers t ON t.id = b.teacher_id WHERE t.level = ?',
          [level],
        );
        if (mine.some((b) => !teacherSlotOk(s, b, fromSqlTime(b.slot_start)))) fail('SCHEDULE_CONFLICT'); // rolls back everything
      });
      await bump(pool, 'settings', 'slots');
    },

    /**
     * Needs the admin password again, even while signed in.
     *   sign_out_teachers  ends every teacher session
     *   sign_out_all       ends every session except this one
     *   clear_bookings     deletes ALL bookings and blocks (teachers and settings kept)
     */
    async adminMaintenance(token: unknown, action: unknown) {
      const s = await requireSession(token, 'admin');
      if (action === 'sign_out_teachers') return exec(pool, `DELETE FROM sessions WHERE role = 'teacher'`);
      if (action === 'sign_out_all') return exec(pool, 'DELETE FROM sessions WHERE token <> ?', [s.token]);
      if (action === 'clear_bookings') {
        const count = await exec(pool, 'DELETE FROM bookings');
        await bump(pool, 'slots');
        return count;
      }
      return fail('INVALID_INPUT');
    },

    /** Change the shared teacher PIN. Needs the admin password again; signs every teacher out. */
    async adminSetTeacherPin(token: unknown, password: unknown, pin: unknown) {
      await requireSession(token, 'admin');
      await recheckAdminPassword(password);
      await storeTeacherPin(pin);
    },

    // ----------------------------------------------------------- server-side only (setup CLI)
    setTeacherPin: storeTeacherPin,

    async setAdminPassword(password: string) {
      if (charLen(password ?? '') < 8) throw new Error('Admin password must be at least 8 characters');
      const salt = randomToken();
      await pool.query(
        'INSERT INTO secrets (name, salt, hash) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE salt = VALUES(salt), hash = VALUES(hash)',
        ['admin_password', salt, hashSecret(salt, password)],
      );
      await pool.query(`DELETE FROM sessions WHERE role = 'admin'`);
    },

    async hasSecret(name: 'teacher_pin' | 'admin_password') {
      return Boolean(await secret(name));
    },
  };
}

export type Backend = ReturnType<typeof createBackend>;
