/**
 * OFFLINE DEMO backend. Used automatically when no API URL (VITE_API_URL) is set.
 * Data lives in this browser's localStorage and is shared live between tabs
 * (open the board in one tab and book in another to see real-time updates).
 *
 * It follows the same rules as the SQL functions (one parent per slot, one
 * slot per teacher per child, no two rooms at once), but it is NOT secure and
 * NOT shared between devices. Never use it for the real event.
 *
 * Demo admin password: "demo". Teachers sign in by picking their name.
 */
import { parseSeed } from '../../data/seedTeachers';
import { childKey, firstNameKey, normalizePhone } from '../phone';
import { homeroomIds, homeroomOfOtherClass, needsHomeroomFirst, parentClash } from '../rules';
import { demoEventDate, jakartaDate, jakartaTime, levelDays, teacherMinutes, teacherSlots } from '../time';
import { AppError, bookingOpenFor, classesFor, levelOfClass, type Booking, type EventDay, type Settings, type Teacher } from '../types';
import { KEYS, load, save } from '../storage';
import type { Api, BookInput, LiveTopic } from './api';

type Db = {
  settings: Settings;
  teachers: Teacher[];
  bookings: Booking[];
  sessions: { token: string; role: 'admin' | 'teacher'; teacherId?: string; expiresAt: number }[];
  /** Shared teacher PIN; missing in demo data saved before PINs existed. */
  teacherPin?: string;
  /** Teachers' private notes, { bookingId: note } (same rules as private.teacher_notes). */
  notes?: Record<string, string>;
};

const DEMO_ADMIN_PASSWORD = 'demo';
const DEMO_TEACHER_PIN = '1234';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const uid = () => crypto.randomUUID();
const code = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * 32)]).join('');
const wait = (ms = 220 + Math.random() * 200) => new Promise((r) => setTimeout(r, ms));
const isTest = typeof navigator !== 'undefined' && navigator.webdriver;

const DEMO_NAMES = ['Aisyah', 'Bima', 'Citra', 'Dimas', 'Elena', 'Farhan', 'Gita', 'Hafiz', 'Intan', 'Jovan', 'Kirana', 'Raka', 'Salma', 'Yusuf'];

function freshDb(): Db {
  const teachers: Teacher[] = parseSeed().map((t) => ({ ...t, dayStart: null, slotMinutes: null, offDays: [], id: uid() }));
  const date = demoEventDate();
  // SMP–SMA also runs the day before (like Fri 18 + Sat 19 Dec); SD on the Saturday only.
  const dayBefore = jakartaDate(jakartaTime(date, '12:00') - 86_400_000);
  const smp = (d: string): EventDay => ({ id: uid(), level: 'smp_sma', date: d, dayStart: '08:30', dayEnd: '12:30', slotMinutes: 10, pauseMinutes: 0, breakStart: null, breakEnd: null });
  const settings: Settings = {
    bookingOpen: true, sdBookingOpen: true, slcStart: '08:00', slcMinutes: 15,
    days: [smp(dayBefore), smp(date), { id: uid(), level: 'sd', date, dayStart: '08:00', dayEnd: '12:00', slotMinutes: 15, pauseMinutes: 0, breakStart: null, breakEnd: null }],
  };
  const db: Db = { settings, teachers, bookings: [], sessions: [] };
  // Pre-fill some bookings so the board looks like a real morning.
  if (!isTest) {
    let n = 0;
    for (const t of teachers.filter((t) => t.available)) {
      for (const s of teacherSlots(settings, t)) {
        if (Math.random() < 0.32) {
          const child = DEMO_NAMES[n % DEMO_NAMES.length];
          db.bookings.push(demoBooking(t, s, child, n));
          n++;
        }
      }
    }
  }
  return db;
}

function demoBooking(teacher: Teacher, slotStart: number, child: string, n: number): Booking {
  const classes = teacher.level === 'sd' ? [teacher.homeroomClass ?? '1'] : classesFor('smp_sma');
  const cls = classes[n % classes.length];
  const teacherId = teacher.id;
  return {
    id: uid(),
    code: code(),
    teacherId,
    slotStart,
    kind: 'booking',
    status: 'booked',
    parentName: `Parent of ${child}`,
    childName: `${child} (demo ${n})`,
    childClass: cls,
    phone: `62811000${String(1000 + n).slice(-4)}`,
    note: null,
    lang: 'en',
    createdBy: 'parent',
    createdAt: Date.now(),
  };
}

function read(): Db {
  const db = load<Db | null>(KEYS.demoDb, null);
  if (db) return db;
  const fresh = freshDb();
  save(KEYS.demoDb, fresh);
  return fresh;
}

const listeners = new Set<(t: LiveTopic) => void>();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ptc-demo') : null;
channel?.addEventListener('message', (e) => listeners.forEach((l) => l(e.data as LiveTopic)));

function write(db: Db, topic: LiveTopic) {
  save(KEYS.demoDb, db);
  listeners.forEach((l) => l(topic));
  channel?.postMessage(topic);
}

function isValidSlot(db: Db, slot: number, teacher: Teacher | undefined) {
  return Boolean(teacher) && teacherSlots(db.settings, teacher!).includes(slot);
}

/** Same rule as the server (src/lib/rules.ts): overlap anywhere; parents also keep SMP–SMA walking time. */
function checkParentClash(db: Db, phone: string, slot: number, teacher: Teacher, walkGap: boolean, excludeId?: string) {
  const byId = new Map(db.teachers.map((t) => [t.id, t]));
  const held = db.bookings
    .filter((b) => b.kind === 'booking' && b.phone === phone && b.id !== excludeId)
    .map((b) => ({ start: b.slotStart, minutes: teacherMinutes(db.settings, byId.get(b.teacherId), b.slotStart), level: byId.get(b.teacherId)?.level ?? 'smp_sma', teacherId: b.teacherId }));
  const clash = parentClash(slot, teacherMinutes(db.settings, teacher, slot), teacher.level, teacher.id, held, walkGap);
  if (clash === 'busy') throw new AppError('PARENT_BUSY');
  if (clash === 'tooClose') throw new AppError('PARENT_TOO_CLOSE');
}

function session(db: Db, token: string, role: 'admin' | 'teacher') {
  const s = db.sessions.find((x) => x.token === token && x.role === role && x.expiresAt > Date.now());
  if (!s) throw new AppError('SESSION_EXPIRED');
  return s;
}

/** Same checks, same order, as private.insert_booking() in SQL. */
function insertBooking(db: Db, i: BookInput, by: 'parent' | 'admin'): Booking {
  const parentName = i.parentName.trim();
  const childName = i.childName.trim().replace(/\s+/g, ' ');
  if (parentName.length < 2 || childName.length < 2 || !levelOfClass(i.childClass)) {
    throw new AppError('INVALID_INPUT');
  }
  let phone: string | null = null;
  if (!(by === 'admin' && !i.phone.trim())) {
    phone = normalizePhone(i.phone);
    if (!phone) throw new AppError('INVALID_PHONE');
  }
  const teacher = db.teachers.find((t) => t.id === i.teacherId && t.available);
  if (!teacher) throw new AppError('TEACHER_UNAVAILABLE');
  if (levelOfClass(i.childClass) !== teacher.level) throw new AppError('INVALID_INPUT');
  if (!isValidSlot(db, i.slotStart, teacher)) throw new AppError('INVALID_SLOT');
  if (phone) checkParentClash(db, phone, i.slotStart, teacher, by === 'parent');
  if (by === 'parent' && phone && teacher.level === 'smp_sma') {
    // Homeroom teachers only see their own class's parents (Student Led Conference).
    if (homeroomOfOtherClass(teacher, i.childClass)) throw new AppError('HOMEROOM_OTHER_CLASS');
    const booked = db.bookings.filter((b) => b.kind === 'booking' && b.phone === phone && childKey(b.childName ?? '') === childKey(childName)).map((b) => b.teacherId);
    if (needsHomeroomFirst(db.teachers, i.childClass, teacher.id, booked)) throw new AppError('HOMEROOM_FIRST');
  }
  if (db.bookings.some((b) => b.teacherId === i.teacherId && b.slotStart === i.slotStart)) throw new AppError('SLOT_TAKEN');
  if (phone) {
    const mine = db.bookings.filter((b) => b.kind === 'booking' && b.phone === phone);
    if (mine.some((b) => b.teacherId === i.teacherId && childKey(b.childName ?? '') === childKey(childName))) {
      throw new AppError('ALREADY_BOOKED_TEACHER');
    }
  }
  const b: Booking = {
    id: uid(),
    code: code(),
    teacherId: i.teacherId,
    slotStart: i.slotStart,
    kind: 'booking',
    status: 'booked',
    parentName,
    childName,
    childClass: i.childClass,
    phone,
    note: null,
    lang: i.lang,
    createdBy: by,
    createdAt: Date.now(),
  };
  db.bookings.push(b);
  return b;
}

function familyBookings(db: Db, phoneRaw: string, childName: string) {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new AppError('INVALID_PHONE');
  const first = firstNameKey(childName);
  const mine = db.bookings.filter((b) => b.kind === 'booking' && b.phone === phone);
  if (!first || !mine.some((b) => firstNameKey(b.childName ?? '') === first)) return { phone, list: [] as Booking[] };
  return { phone, list: mine.sort((a, b) => a.slotStart - b.slotStart) };
}

function newSession(db: Db, role: 'admin' | 'teacher', teacherId?: string) {
  const s = { token: uid(), role, teacherId, expiresAt: Date.now() + 12 * 3600_000 };
  db.sessions.push(s);
  save(KEYS.demoDb, db);
  return { token: s.token, expiresAt: s.expiresAt, teacherId };
}

// A gentle "other parents are booking" simulation so live updates are visible
// in the demo. Disabled in automated tests.
let simTimer: ReturnType<typeof setInterval> | null = null;
function startSimulation() {
  if (simTimer || isTest) return;
  simTimer = setInterval(() => {
    if (document.hidden) return;
    const db = read();
    const free: [Teacher, number][] = [];
    for (const t of db.teachers.filter((t) => t.available))
      for (const s of teacherSlots(db.settings, t))
        if (s > Date.now() && !db.bookings.some((b) => b.teacherId === t.id && b.slotStart === s)) free.push([t, s]);
    if (!free.length) return;
    const [teacher, slot] = free[Math.floor(Math.random() * free.length)];
    const n = db.bookings.length;
    db.bookings.push(demoBooking(teacher, slot, DEMO_NAMES[n % DEMO_NAMES.length], n));
    write(db, 'slots');
  }, 35_000);
}

export function createDemoApi(): Api {
  return {
    mode: 'demo',

    async getSettings() {
      await wait(150);
      return read().settings;
    },
    async getTeachers() {
      await wait(150);
      return [...read().teachers].sort((a, b) => a.sortOrder - b.sortOrder);
    },
    async getSlots() {
      await wait(150);
      return read().bookings.map((b) => ({
        teacherId: b.teacherId,
        slotStart: b.slotStart,
        status: b.status === 'booked' ? 'taken' : 'done',
        label: b.kind === 'booking' ? `${b.childClass} – ${(b.childName ?? '?')[0].toUpperCase()}.` : null,
      }));
    },
    subscribe(onChange, onConnection) {
      listeners.add(onChange);
      const onStorage = (e: StorageEvent) => e.key === KEYS.demoDb && onChange('slots');
      window.addEventListener('storage', onStorage);
      setTimeout(() => onConnection(true), 300);
      startSimulation();
      return () => {
        listeners.delete(onChange);
        window.removeEventListener('storage', onStorage);
      };
    },

    async book(i) {
      await wait();
      const db = read();
      const level = db.teachers.find((t) => t.id === i.teacherId)?.level;
      if (level && !bookingOpenFor(db.settings, level)) throw new AppError('BOOKING_CLOSED'); // each level has its own switch
      if (i.slotStart <= Date.now()) throw new AppError('SLOT_PASSED');
      const b = insertBooking(db, i, 'parent');
      write(db, 'slots');
      return { id: b.id, code: b.code };
    },
    async busySlots(phoneRaw, childName) {
      await wait(120);
      const phone = normalizePhone(phoneRaw);
      return read()
        .bookings.filter((b) => b.kind === 'booking' && phone && b.phone === phone)
        .map((b) => ({ slotStart: b.slotStart, teacherId: b.teacherId, sameChild: childKey(b.childName ?? '') === childKey(childName) }));
    },
    async parentBookings(phone, childName) {
      await wait();
      return familyBookings(read(), phone, childName).list;
    },
    async parentCancel(id, phoneRaw, childName) {
      await wait();
      const db = read();
      const { list } = familyBookings(db, phoneRaw, childName);
      const b = list.find((x) => x.id === id);
      if (!b) throw new AppError('NOT_FOUND');
      if (b.status !== 'booked' || b.slotStart <= Date.now()) throw new AppError('CANNOT_CANCEL');
      // The Student Led Conference goes last: not while this child has other SMP–SMA bookings.
      if (homeroomIds(db.teachers, b.childClass ?? '').includes(b.teacherId)) {
        const smp = new Set(db.teachers.filter((t) => t.level === 'smp_sma').map((t) => t.id));
        const key = childKey(b.childName ?? '');
        if (list.some((x) => x.id !== b.id && smp.has(x.teacherId) && childKey(x.childName ?? '') === key)) throw new AppError('CANCEL_OTHERS_FIRST');
      }
      db.bookings = db.bookings.filter((x) => x.id !== id);
      write(db, 'slots');
    },

    async teacherLogin(teacherId, pin) {
      await wait();
      const db = read();
      if (!db.teachers.some((t) => t.id === teacherId)) throw new AppError('NOT_FOUND');
      if (pin !== (db.teacherPin ?? DEMO_TEACHER_PIN)) throw new AppError('BAD_PIN');
      return newSession(db, 'teacher', teacherId);
    },
    async teacherSchedule(token) {
      await wait(150);
      const db = read();
      const s = session(db, token, 'teacher');
      return db.bookings.filter((b) => b.teacherId === s.teacherId).sort((a, b) => a.slotStart - b.slotStart);
    },
    async teacherSetStatus(token, id, status) {
      await wait(150);
      const db = read();
      const s = session(db, token, 'teacher');
      const b = db.bookings.find((x) => x.id === id && x.teacherId === s.teacherId && x.kind === 'booking');
      if (!b) throw new AppError('NOT_FOUND');
      b.status = status;
      write(db, 'slots');
    },
    async teacherBook(token, i) {
      await wait();
      const db = read();
      const s = session(db, token, 'teacher');
      const b = insertBooking(db, { ...i, teacherId: s.teacherId ?? '' }, 'admin');
      write(db, 'slots');
      return { id: b.id, code: b.code };
    },
    async teacherNotes(token) {
      await wait(120);
      const db = read();
      const s = session(db, token, 'teacher');
      const mine = new Set(db.bookings.filter((b) => b.teacherId === s.teacherId).map((b) => b.id));
      return Object.fromEntries(Object.entries(db.notes ?? {}).filter(([id]) => mine.has(id)));
    },
    async teacherSetNote(token, id, note) {
      await wait(150);
      const db = read();
      const s = session(db, token, 'teacher');
      if (!db.bookings.some((b) => b.id === id && b.teacherId === s.teacherId && b.kind === 'booking')) throw new AppError('NOT_FOUND');
      const text = note.trim();
      if (text.length > 2000) throw new AppError('INVALID_INPUT');
      const notes = { ...(db.notes ?? {}) };
      if (text) notes[id] = text;
      else delete notes[id];
      db.notes = notes;
      save(KEYS.demoDb, db);
    },
    async logout(token) {
      const db = read();
      db.sessions = db.sessions.filter((s) => s.token !== token);
      save(KEYS.demoDb, db);
    },

    async adminLogin(password) {
      await wait();
      if (password !== DEMO_ADMIN_PASSWORD) throw new AppError('BAD_PASSWORD');
      return newSession(read(), 'admin');
    },
    async nowBoard() {
      await wait(120);
      // Demo data is made up, so no time window (the tests use ?now=).
      return read()
        .bookings.filter((b) => b.kind === 'booking')
        .map((b) => ({ ...b, parentName: null, phone: null, note: null }))
        .sort((a, b) => a.slotStart - b.slotStart);
    },
    async adminBookings(token) {
      await wait(150);
      const db = read();
      session(db, token, 'admin');
      return [...db.bookings].sort((a, b) => a.slotStart - b.slotStart);
    },
    async adminTeacherEmails(token) {
      await wait();
      session(read(), token, 'admin');
      return {};
    },
    async adminAccounts(token) {
      session(read(), token, 'admin');
      return [];
    },
    async adminAddAccount(token) {
      session(read(), token, 'admin');
    },
    async adminRemoveAccount(token) {
      session(read(), token, 'admin');
    },
    async adminNotes(token) {
      await wait(120);
      const db = read();
      session(db, token, 'admin');
      const ids = new Set(db.bookings.map((b) => b.id));
      return Object.fromEntries(Object.entries(db.notes ?? {}).filter(([id]) => ids.has(id)));
    },
    async adminBook(token, i) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      const b = insertBooking(db, i, 'admin');
      write(db, 'slots');
      return { id: b.id, code: b.code };
    },
    async adminMove(token, id, teacherId, slotStart) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      const b = db.bookings.find((x) => x.id === id);
      const teacher = db.teachers.find((t) => t.id === teacherId);
      if (!b || !teacher) throw new AppError('NOT_FOUND');
      if (!isValidSlot(db, slotStart, teacher)) throw new AppError('INVALID_SLOT');
      if (b.kind === 'booking' && levelOfClass(b.childClass ?? '') !== teacher.level) throw new AppError('INVALID_INPUT');
      if (b.kind === 'booking' && b.phone) checkParentClash(db, b.phone, slotStart, teacher, false, b.id);
      if (db.bookings.some((x) => x.id !== id && x.teacherId === teacherId && x.slotStart === slotStart)) throw new AppError('SLOT_TAKEN');
      b.teacherId = teacherId;
      b.slotStart = slotStart;
      write(db, 'slots');
    },
    async adminCancel(token, id) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      db.bookings = db.bookings.filter((b) => b.id !== id);
      write(db, 'slots');
    },
    async adminSetStatus(token, id, status) {
      await wait(150);
      const db = read();
      session(db, token, 'admin');
      const b = db.bookings.find((x) => x.id === id && x.kind === 'booking');
      if (b) b.status = status;
      write(db, 'slots');
    },
    async adminBlock(token, teacherId, slotStart, note) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      if (!isValidSlot(db, slotStart, db.teachers.find((t) => t.id === teacherId))) throw new AppError('INVALID_SLOT');
      if (db.bookings.some((b) => b.teacherId === teacherId && b.slotStart === slotStart)) throw new AppError('SLOT_TAKEN');
      db.bookings.push({
        id: uid(), code: code(), teacherId, slotStart, kind: 'blocked', status: 'booked', parentName: null, childName: null,
        childClass: null, phone: null, note: note.trim() || null, lang: 'en', createdBy: 'admin', createdAt: Date.now(),
      });
      write(db, 'slots');
    },
    async adminSaveTeacher(token, t) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      const level = t.level ?? 'smp_sma';
      const grades = t.grades ?? [];
      const homeroom = t.homeroomClass || null;
      if (
        t.name.trim().length < 2 ||
        grades.some((g) => (level === 'sd' ? g < 1 || g > 6 : g < 7 || g > 12)) ||
        (t.slotCount != null && (!Number.isInteger(t.slotCount) || t.slotCount < 1 || t.slotCount > 96)) ||
        (t.slotMinutes != null && (!Number.isInteger(t.slotMinutes) || t.slotMinutes < 5 || t.slotMinutes > 60)) ||
        (t.dayStart != null && !/^\d{2}:\d{2}$/.test(t.dayStart)) ||
        (level === 'sd' ? !homeroom || levelOfClass(homeroom) !== 'sd' : homeroom !== null && levelOfClass(homeroom) !== 'smp_sma')
      ) {
        throw new AppError('INVALID_INPUT');
      }
      const clean: Omit<Teacher, 'id' | 'sortOrder'> = {
        offDays: t.offDays ?? db.teachers.find((x) => x.id === t.id)?.offDays ?? [],
        name: t.name.trim(),
        level,
        slotCount: t.slotCount ?? null,
        dayStart: t.dayStart || null,
        slotMinutes: t.slotMinutes ?? null,
        subject: t.subject?.trim() || null,
        grades: t.grades ?? [],
        role: t.role?.trim() || null,
        homeroomClass: t.homeroomClass || null,
        isLeadership: Boolean(t.isLeadership),
        room: t.room?.trim() || null,
        available: t.available ?? true,
      };
      if (t.id) {
        const existing = db.teachers.find((x) => x.id === t.id);
        if (!existing) throw new AppError('NOT_FOUND');
        // Changing the level must not strand existing bookings (same as SQL).
        const after = { ...existing, ...clean };
        const stranded = db.bookings.some(
          (b) =>
            b.teacherId === existing.id &&
            (!isValidSlot(db, b.slotStart, after) || (b.kind === 'booking' && levelOfClass(b.childClass ?? '') !== level)),
        );
        if (stranded) throw new AppError('SCHEDULE_CONFLICT');
        Object.assign(existing, clean);
        write(db, 'teachers');
        return existing.id;
      }
      const id = uid();
      db.teachers.push({ ...clean, id, sortOrder: Math.max(0, ...db.teachers.map((x) => x.sortOrder)) + 1 });
      write(db, 'teachers');
      return id;
    },
    async adminSetRoomForSubject(token, subject, room) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      const list = db.teachers.filter((t) => (t.subject ?? '') === (subject ?? ''));
      list.forEach((t) => (t.room = room.trim() || null));
      write(db, 'teachers');
      return list.length;
    },
    async adminDeleteTeacher(token, id) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      db.teachers = db.teachers.filter((t) => t.id !== id);
      db.bookings = db.bookings.filter((b) => b.teacherId !== id);
      write(db, 'teachers');
      write(db, 'slots');
    },
    async adminSaveLevel(token, level, input) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      // Same rules as the server (server/logic.ts adminSaveLevel).
      if (level !== 'sd' && level !== 'smp_sma') throw new AppError('INVALID_INPUT');
      const bad = () => new AppError('INVALID_INPUT');
      const time = (v: unknown) => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) && Number(v.slice(3)) % 5 === 0;
      const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
      if (typeof input?.bookingOpen !== 'boolean' || !Array.isArray(input.days) || input.days.length < 1 || input.days.length > 14) throw bad();
      const oldDays = levelDays(db.settings, level);
      const oldById = new Map(oldDays.map((d) => [d.id, d]));
      const days: EventDay[] = input.days.map((d) => {
        const breakStart = d.breakStart?.trim() || null;
        const breakEnd = d.breakEnd?.trim() || null;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || Number.isNaN(Date.parse(d.date + 'T00:00:00Z'))) throw bad();
        if (!time(d.dayStart) || !time(d.dayEnd) || d.dayStart >= d.dayEnd || !int(d.slotMinutes, 5, 60) || !int(d.pauseMinutes, 0, 30)) throw bad();
        if ((breakStart || breakEnd) && (!time(breakStart) || !time(breakEnd) || breakStart! >= breakEnd!)) throw bad();
        return { ...d, id: d.id && oldById.has(d.id) ? d.id : uid(), level, breakStart, breakEnd };
      });
      if (new Set(days.map((d) => d.date)).size !== days.length) throw bad();
      let slc = { slcStart: db.settings.slcStart, slcMinutes: db.settings.slcMinutes };
      if (level === 'smp_sma') {
        const slcStart = input.slcStart?.trim() || null;
        const slcMinutes = input.slcMinutes ?? null;
        if ((slcStart === null) !== (slcMinutes === null)) throw bad();
        if (slcStart !== null && (!time(slcStart) || !int(slcMinutes, 5, 60))) throw bad();
        slc = { slcStart, slcMinutes };
      }
      // This level's bookings move with their day (SD and SMP–SMA can share a date).
      const moves = new Map(days.filter((d) => oldById.has(d.id) && oldById.get(d.id)!.date !== d.date).map((d) => [oldById.get(d.id)!.date, d.date]));
      const levelOf = new Map(db.teachers.map((t) => [t.id, t.level]));
      const move = (b: Booking) => {
        const from = jakartaDate(b.slotStart);
        const to = levelOf.get(b.teacherId) === level ? moves.get(from) : undefined;
        return to ? { ...b, slotStart: b.slotStart + jakartaTime(to, '00:00') - jakartaTime(from, '00:00') } : b;
      };
      const settings: Settings = {
        ...db.settings,
        ...slc,
        [level === 'sd' ? 'sdBookingOpen' : 'bookingOpen']: input.bookingOpen,
        days: [...db.settings.days.filter((d) => d.level !== level), ...days],
      };
      const next = { ...db, settings, bookings: db.bookings.map(move) };
      if (next.bookings.some((b) => levelOf.get(b.teacherId) === level && !isValidSlot(next, b.slotStart, db.teachers.find((t) => t.id === b.teacherId))))
        throw new AppError('SCHEDULE_CONFLICT');
      write(next, 'settings');
      write(next, 'slots');
    },
    async adminMaintenance(token, password, action) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      if (password !== DEMO_ADMIN_PASSWORD) throw new AppError('BAD_PASSWORD');
      let count: number;
      if (action === 'clear_bookings') {
        count = db.bookings.length;
        db.bookings = [];
        write(db, 'slots');
      } else {
        const keep = (s: Db['sessions'][number]) => (action === 'sign_out_teachers' ? s.role !== 'teacher' : s.token === token);
        count = db.sessions.filter((s) => !keep(s)).length;
        db.sessions = db.sessions.filter(keep);
        save(KEYS.demoDb, db);
      }
      return count;
    },
    async adminSetTeacherPin(token, password, pin) {
      await wait();
      const db = read();
      session(db, token, 'admin');
      if (password !== DEMO_ADMIN_PASSWORD) throw new AppError('BAD_PASSWORD');
      if (!/^[0-9]{4,10}$/.test(pin)) throw new AppError('INVALID_PIN');
      db.teacherPin = pin;
      db.sessions = db.sessions.filter((s) => s.role !== 'teacher');
      save(KEYS.demoDb, db);
    },
  };
}

/** Wipe the demo data (Admin → Settings → "Reset demo data"). */
export function resetDemo() {
  save(KEYS.demoDb, null);
  read();
  listeners.forEach((l) => {
    l('settings');
    l('teachers');
    l('slots');
  });
  channel?.postMessage('slots');
}
