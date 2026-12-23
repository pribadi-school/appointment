/**
 * The booking guarantees, proven against a real MariaDB/MySQL server and the
 * real HTTP API (see harness.ts), called the way the browser calls it.
 *
 *   npm run test:db
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startDatabase, type Harness } from './harness';
import { parentLockName } from '../../server/db.ts';
import type { DayInput, Level, LevelInput, Settings, Teacher } from '../../src/lib/types.ts';
import { levelDays, scheduleFor, slotMinuteList, teacherSlots } from '../../src/lib/time.ts';
import { fillEventDays } from '../../server/schema.ts';

let db: Harness;
/** SMP–SMA subject teachers (not homeroom teachers: those only see their own class). */
let teacherA: string;
let teacherB: string;
let teacherC: string;
/** 10A's homeroom teacher (Student Led Conference). */
let homeroom10A: string;
let eventDate: string;

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.pool.query(sql, params))[0] as T[];
/** Slot start on the event day, Asia/Jakarta time, e.g. at('09:10') */
const at = (hhmm: string) => Date.parse(`${eventDate}T${hhmm}:00+07:00`);
/** Jakarta calendar date, `days` from today. */
const jakartaDay = (days: number) => new Date(Date.now() + 7 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

// Default class 9C has no homeroom teacher in the seed, so the homeroom-first rule doesn't apply
// (it has its own tests below).
function book(teacherId: string, slot: number, phone: string, child = 'Aisyah Putri', cls = '9C') {
  return db.api.book({ teacherId, slotStart: slot, parentName: 'Ibu Rina', childName: child, childClass: cls, phone, lang: 'en' });
}

/** The error code a call failed with (e.g. "SLOT_TAKEN"), or "OK". */
const outcome = (p: Promise<unknown>) => p.then(() => 'OK', (e: Error) => e.message);

const ADMIN_PW = 'correct horse';
async function adminToken() {
  await db.backend.setAdminPassword(ADMIN_PW);
  return (await db.backend.adminLogin(ADMIN_PW)).token;
}
/** One level as Event settings sends it; `patch` changes the day on the event date. */
function levelInput(s: Settings, level: Level, patch: Partial<DayInput> = {}, extra: Partial<LevelInput> = {}): LevelInput {
  const days = levelDays(s, level).map(({ level: _l, ...d }) => (d.date === eventDate ? { ...d, ...patch } : d));
  return { bookingOpen: level === 'sd' ? s.sdBookingOpen : s.bookingOpen, slcStart: s.slcStart, slcMinutes: s.slcMinutes, days, ...extra };
}
/** Save one level with a change to its event-date day (and/or other fields); the error code or "OK". */
async function saveLevel(token: string, level: Level, patch: Partial<DayInput> = {}, extra: Partial<LevelInput> = {}) {
  return outcome(db.api.adminSaveLevel(token, level, levelInput(await db.api.getSettings(), level, patch, extra)));
}
/** Add an SMP–SMA day on `date`, a copy of the event-date day with `o` changed. */
async function addSmpDay(token: string, date: string, o: Partial<DayInput> = {}) {
  const s = await db.api.getSettings();
  const input = levelInput(s, 'smp_sma');
  const { id: _id, ...copy } = input.days.find((d) => d.date === eventDate)!;
  return outcome(db.api.adminSaveLevel(token, 'smp_sma', { ...input, days: [...input.days, { ...copy, date, ...o }] }));
}
/** The SMP–SMA (or SD) day on `date` as now saved. */
const savedDay = async (level: Level, date = eventDate) => scheduleFor(await db.api.getSettings(), level, date);

const teacherById = async (id: string) => (await db.api.getTeachers()).find((t) => t.id === id)!;
const sdTeacher = async (grade: number) => (await db.api.getTeachers()).find((t) => t.level === 'sd' && t.homeroomClass === String(grade))!.id;

beforeAll(async () => {
  db = await startDatabase();
  const t = await q<{ id: string }>(`SELECT id FROM teachers WHERE available = 1 AND level = 'smp_sma' AND homeroom_class IS NULL ORDER BY sort_order LIMIT 3`);
  [teacherA, teacherB, teacherC] = t.map((r) => r.id);
  homeroom10A = (await q<{ id: string }>(`SELECT id FROM teachers WHERE level = 'smp_sma' AND homeroom_class = '10A'`))[0].id;
}, 180_000);

afterAll(async () => {
  await db?.stop();
});

beforeEach(async () => {
  await q('DELETE FROM bookings');
  eventDate = jakartaDay(30);
  await q('UPDATE settings SET booking_open = 1, sd_booking_open = 1, slc_start = NULL, slc_minutes = NULL');
  await q('DELETE FROM event_days');
  await q(
    `INSERT INTO event_days (id, level, date, day_start, day_end, slot_minutes) VALUES (UUID(), 'smp_sma', ?, '08:30', '12:30', 10), (UUID(), 'sd', ?, '08:00', '12:00', 15)`,
    [eventDate, eventDate],
  );
});

describe('double booking is impossible', () => {
  it('two parents booking the same teacher + slot at the same moment: exactly one succeeds', async () => {
    // Hold parent 1's booking inside an open transaction so parent 2's request
    // is genuinely in flight at the same time and has to wait on it.
    const p1 = await db.connect();
    try {
      await p1.query('START TRANSACTION');
      await p1.query(
        `INSERT INTO bookings (id, code, teacher_id, slot_start, parent_name, child_name, child_class, phone, child_key, created_at)
         VALUES (UUID(), 'AAAAA', ?, ?, 'Ibu Satu', 'Child One', '8B', '6281111111111', 'child one', UTC_TIMESTAMP(3))`,
        [teacherA, new Date(at('09:10')).toISOString().slice(0, 19).replace('T', ' ')],
      );
      const second = outcome(book(teacherA, at('09:10'), '082222222222', 'Child Two'));
      await new Promise((r) => setTimeout(r, 300));
      await p1.query('COMMIT');
      expect(await second).toBe('SLOT_TAKEN');
      expect((await q<{ n: number }>('SELECT COUNT(*) n FROM bookings'))[0].n).toBe(1);
    } finally {
      await p1.end();
    }
  });

  it('ten simultaneous attempts on one slot → 1 success, 9 × SLOT_TAKEN', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => outcome(book(teacherA, at('10:00'), `08133300000${i}`, `Child ${i}`))));
    expect(results.filter((r) => r === 'OK')).toHaveLength(1);
    expect(results.filter((r) => r === 'SLOT_TAKEN')).toHaveLength(9);
  });

  it('the winner gets a 5-character code, and the slot shows as taken', async () => {
    const b = await book(teacherA, at('09:00'), '081234567890');
    expect(b.code).toMatch(/^[A-Z2-9]{5}$/);
    expect((await db.api.getSlots()).map((s) => s.slotStart)).toEqual([at('09:00')]);
  });

  it('a cancelled slot can be booked again', async () => {
    const b = await book(teacherA, at('09:00'), '081234567890');
    await db.api.parentCancel(b.id, '+62 812-3456-7890', 'aisyah');
    expect(await db.api.getSlots()).toEqual([]);
    expect(await outcome(book(teacherA, at('09:00'), '089999999999', 'Other'))).toBe('OK');
  });
});

describe('parent rules', () => {
  it('one parent cannot book two teachers at the same time', async () => {
    await book(teacherA, at('09:20'), '081234567890');
    // Same phone, written differently, different teacher, same time.
    expect(await outcome(book(teacherB, at('09:20'), '+62 812 3456 7890'))).toBe('PARENT_BUSY');
    // A different time is fine.
    // A different time, with a slot free to walk, is fine.
    expect(await outcome(book(teacherB, at('09:40'), '0812-3456-7890'))).toBe('OK');
  });

  it('one slot per teacher per child', async () => {
    await book(teacherA, at('08:30'), '081234567890', 'Aisyah Putri');
    expect(await outcome(book(teacherA, at('08:40'), '081234567890', '  aisyah   PUTRI '))).toBe('ALREADY_BOOKED_TEACHER');
    // A sibling may see the same teacher.
    expect(await outcome(book(teacherA, at('08:50'), '081234567890', 'Bima'))).toBe('OK');
  });

  it('rejects closed booking, invalid slots, past slots and bad phone numbers with friendly codes', async () => {
    expect(await outcome(book(teacherA, at('09:05'), '081234567890'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, at('12:30'), '081234567890'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, at('12:20'), '12'))).toBe('INVALID_PHONE');
    expect(await outcome(book(teacherA, at('12:20'), '081234567890', 'A'))).toBe('INVALID_INPUT');
    expect(await outcome(book(teacherA, at('12:20'), '081234567890', 'Aisyah', '13Z'))).toBe('INVALID_INPUT');
    await q('UPDATE settings SET booking_open = 0');
    expect(await outcome(book(teacherA, at('12:20'), '081234567890'))).toBe('BOOKING_CLOSED');
    await q('UPDATE settings SET booking_open = 1');
    await q('UPDATE event_days SET date = ?', [jakartaDay(-1)]);
    eventDate = jakartaDay(-1);
    expect(await outcome(book(teacherA, at('09:00'), '081234567890'))).toBe('SLOT_PASSED');
  });

  it('each level has its own booking switch', async () => {
    const token = await adminToken();
    expect(await db.api.getSettings()).toMatchObject({ bookingOpen: true, sdBookingOpen: true });
    // SD open, SMP–SMA closed.
    expect(await saveLevel(token, 'smp_sma', {}, { bookingOpen: false })).toBe('OK');
    expect(await db.api.getSettings()).toMatchObject({ bookingOpen: false, sdBookingOpen: true });
    expect(await outcome(book(await sdTeacher(2), at('09:00'), '081277700091', 'Dua', '2'))).toBe('OK');
    expect(await outcome(book(teacherA, at('09:00'), '081277700092'))).toBe('BOOKING_CLOSED');
    // The admin can still place a walk-in at a closed level.
    expect(await outcome(db.api.adminBook(token, { teacherId: teacherA, slotStart: at('09:00'), parentName: 'Ibu', childName: 'Dodi', childClass: '9C', phone: '081277700092', lang: 'en' }))).toBe('OK');
    // The other way round.
    await saveLevel(token, 'smp_sma', {}, { bookingOpen: true });
    await saveLevel(token, 'sd', {}, { bookingOpen: false });
    expect(await outcome(book(await sdTeacher(2), at('10:00'), '081277700093', 'Tiga', '2'))).toBe('BOOKING_CLOSED');
    expect(await outcome(book(teacherB, at('10:00'), '081277700094'))).toBe('OK');
  });

  it('hidden (unavailable) teachers cannot be booked', async () => {
    const [t] = await q<{ id: string }>(`SELECT id FROM teachers WHERE available = 0 LIMIT 1`);
    expect(await outcome(book(t.id, at('09:00'), '081234567890'))).toBe('TEACHER_UNAVAILABLE');
  });

  it('"My schedule" lookup needs the matching phone AND child name', async () => {
    await book(teacherA, at('09:00'), '081234567890', 'Aisyah Putri');
    expect(await db.api.parentBookings('081234567890', 'Aisyah')).toHaveLength(1);
    expect(await db.api.parentBookings('081234567890', 'Budi')).toHaveLength(0);
    expect(await outcome(db.api.parentBookings('12', 'Aisyah'))).toBe('INVALID_PHONE');
  });

  it('a parent can only cancel their own future booking', async () => {
    const b = await book(teacherA, at('09:00'), '081234567890', 'Aisyah Putri');
    expect(await outcome(db.api.parentCancel(b.id, '089999999999', 'Aisyah'))).toBe('NOT_FOUND');
    expect(await outcome(db.api.parentCancel(b.id, '081234567890', 'Budi'))).toBe('NOT_FOUND');
    await q(`UPDATE bookings SET status = 'done'`);
    expect(await outcome(db.api.parentCancel(b.id, '081234567890', 'Aisyah'))).toBe('CANNOT_CANCEL');
  });
});

describe('primary school (SD)', () => {
  it('seeds one class per grade 1–6, with 15-minute slots from 08.00', async () => {
    const r = await q<{ homeroom_class: string }>(`SELECT homeroom_class FROM teachers WHERE level = 'sd' ORDER BY homeroom_class`);
    expect(r.map((x) => x.homeroom_class)).toEqual(['1', '2', '3', '4', '5', '6']);
    const d = await savedDay('sd');
    expect([d.dayStart, d.dayEnd, d.slotMinutes]).toEqual(['08:00', '12:00', 15]);
  });

  it('SD slots follow the 15-minute grid; SD classes only book SD, SMP classes only SMP', async () => {
    const g3 = await sdTeacher(3);
    expect(await outcome(book(g3, at('08:15'), '081200000001', 'Kecil', '3'))).toBe('OK');
    expect(await outcome(book(g3, at('08:10'), '081200000002', 'Kecil Dua', '3'))).toBe('INVALID_SLOT');
    expect(await outcome(book(g3, at('11:45'), '081200000003', 'Kecil Tiga', '3'))).toBe('OK');
    expect(await outcome(book(g3, at('12:00'), '081200000004', 'Kecil Empat', '3'))).toBe('INVALID_SLOT');
    // Class from the other level is refused both ways.
    expect(await outcome(book(g3, at('09:00'), '081200000005', 'Besar', '8B'))).toBe('INVALID_INPUT');
    expect(await outcome(book(teacherA, at('09:00'), '081200000006', 'Kecil', '3'))).toBe('INVALID_INPUT');
  });

  it('one room at a time across levels: overlapping SD and SMP slots are refused', async () => {
    const g1 = await sdTeacher(1);
    // SD 08.30–08.45 …
    expect(await outcome(book(g1, at('08:30'), '081277777777', 'Adik', '1'))).toBe('OK');
    // … overlaps SMP 08.40–08.50 (different start time) → refused.
    expect(await outcome(book(teacherA, at('08:40'), '081277777777', 'Kakak', '9C'))).toBe('PARENT_BUSY');
    // SMP 08.50 starts after the SD slot ends → fine.
    expect(await outcome(book(teacherA, at('08:50'), '081277777777', 'Kakak', '9C'))).toBe('OK');
  });

  it('a parent booking two overlapping slots at the same instant: exactly one succeeds (lock held)', async () => {
    const g2 = await sdTeacher(2);
    // Hold the parent's lock and an uncommitted booking, the way the server does.
    const p1 = await db.connect();
    try {
      await p1.query('SELECT GET_LOCK(?, 5)', [parentLockName(db.database, '6281288888888')]);
      await p1.query('START TRANSACTION');
      await p1.query(
        `INSERT INTO bookings (id, code, teacher_id, slot_start, parent_name, child_name, child_class, phone, child_key, created_at)
         VALUES (UUID(), 'BBBBB', ?, ?, 'Ibu', 'Adik', '2', '6281288888888', 'adik', UTC_TIMESTAMP(3))`,
        [g2, new Date(at('09:00')).toISOString().slice(0, 19).replace('T', ' ')],
      );
      const second = outcome(book(teacherA, at('09:10'), '081288888888', 'Kakak', '9A'));
      await new Promise((r) => setTimeout(r, 300));
      await p1.query('COMMIT');
      await p1.query('SELECT RELEASE_LOCK(?)', [parentLockName(db.database, '6281288888888')]);
      expect(await second).toBe('PARENT_BUSY');
    } finally {
      await p1.end();
    }
  });

  it('a parent firing many overlapping bookings at once: exactly one succeeds', async () => {
    const g2 = await sdTeacher(2);
    const teachers = (await db.api.getTeachers()).filter((t) => t.level === 'smp_sma' && t.available).slice(0, 8);
    const attempts = [
      book(g2, at('10:00'), '081299999999', 'Adik', '2'),
      // 10.00–10.15 overlaps every SMP slot starting 10.00 or 10.10.
      ...teachers.map((t, i) => book(t.id, at(i % 2 ? '10:00' : '10:10'), '+62 812 9999 9999', `Kakak ${i}`, '9A')),
    ];
    const results = await Promise.all(attempts.map(outcome));
    expect(results.filter((r) => r === 'OK')).toHaveLength(1);
    expect(results.filter((r) => r !== 'OK').every((r) => r === 'PARENT_BUSY')).toBe(true);
  });

  it('a class with its own slot count: grade 5 has 20 slots (to 13.00), others keep 08.00–12.00', async () => {
    const g5 = await sdTeacher(5);
    const g1 = await sdTeacher(1);
    const t = await teacherById(g5);
    expect(t.slotCount).toBe(20);
    expect(await outcome(book(g5, at('12:45'), '081255500001', 'Lima', '5'))).toBe('OK');
    expect(await outcome(book(g5, at('13:00'), '081255500002', 'Lima Dua', '5'))).toBe('INVALID_SLOT');
    expect(await outcome(book(g1, at('12:00'), '081255500003', 'Satu', '1'))).toBe('INVALID_SLOT');
    // Lowering the count below an existing booking is refused.
    const token = await adminToken();
    const save = (x: Partial<Teacher>) => outcome(db.api.adminSaveTeacher(token, { ...t, ...x }));
    expect(await save({ slotCount: 18 })).toBe('SCHEDULE_CONFLICT');
    expect((await teacherById(g5)).slotCount).toBe(20); // rolled back
    expect(await save({ slotCount: 21 })).toBe('OK');
    expect(await save({ slotCount: 0 })).toBe('INVALID_INPUT');
    expect(await save({ homeroomClass: '8B' })).toBe('INVALID_INPUT');
    expect(await save({ grades: [7] })).toBe('INVALID_INPUT');
    await save({ slotCount: 20 });
  });

  it('per-grade times: Grade 1 at 10 min, Grade 2 at 15; no parent overlap across them', async () => {
    const g1 = await sdTeacher(1);
    const g2 = await sdTeacher(2);
    await q(`UPDATE teachers SET slot_minutes = 10 WHERE id = ?`, [g1]);
    try {
      expect(await outcome(book(g1, at('08:10'), '081266600001', 'Satu', '1'))).toBe('OK');
      expect(await outcome(book(g1, at('08:15'), '081266600002', 'Satu Dua', '1'))).toBe('INVALID_SLOT');
      expect(await outcome(book(g2, at('08:10'), '081266600003', 'Dua', '2'))).toBe('INVALID_SLOT');
      // Same parent: Grade 2 08.15–08.30 overlaps Grade 1 08.20–08.30.
      expect(await outcome(book(g2, at('08:15'), '081266600009', 'Kakak', '2'))).toBe('OK');
      expect(await outcome(book(g1, at('08:20'), '081266600009', 'Adik', '1'))).toBe('PARENT_BUSY');
      expect(await outcome(book(g1, at('08:30'), '081266600009', 'Adik', '1'))).toBe('OK');
      // Own first slot: Grade 1 from 09.00 → 08.40 is no longer a slot.
      await q(`UPDATE teachers SET day_start = '09:00' WHERE id = ?`, [g1]);
      expect(await outcome(book(g1, at('08:40'), '081266600004', 'Satu Tiga', '1'))).toBe('INVALID_SLOT');
      expect(await outcome(book(g1, at('09:10'), '081266600004', 'Satu Tiga', '1'))).toBe('OK');
    } finally {
      await q('DELETE FROM bookings');
      await q(`UPDATE teachers SET slot_minutes = NULL, day_start = NULL WHERE id = ?`, [g1]);
    }
  });

  it('admin: SD times are saved separately; a booking off the new SD grid is refused', async () => {
    const token = await adminToken();
    const g4 = await sdTeacher(4);
    await book(g4, at('08:15'), '081211112222', 'Rafi', '4');
    const save = (dayStart: string, slotMinutes: number) => saveLevel(token, 'sd', { dayStart, slotMinutes });
    // 20-minute SD slots would put 08.15 off the grid → refused, nothing changes.
    expect(await save('08:00', 20)).toBe('SCHEDULE_CONFLICT');
    expect((await savedDay('sd')).slotMinutes).toBe(15);
    expect(await save('08:15', 15)).toBe('OK');
    expect([(await savedDay('sd')).dayStart, (await savedDay('smp_sma')).slotMinutes]).toEqual(['08:15', 10]);
    expect(await saveLevel(token, 'smp_sma', { dayStart: '13:00' })).toBe('INVALID_INPUT');
    await save('08:00', 15);
  });
});

describe('break time', () => {
  const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const list = (start: string, len: number, end: string | null, count: number | null, brk: [string, string] | null) =>
    slotMinuteList(m(start), len, end ? m(end) : null, count, brk && [m(brk[0]), m(brk[1])]).map(hm);

  it('slots stop before the break and continue at its end', () => {
    const l = list('08:30', 10, '12:30', null, ['10:00', '10:15']);
    expect(l).toContain('09:50');
    expect(l).not.toContain('10:00');
    expect(l).not.toContain('10:10');
    expect(l[l.indexOf('09:50') + 1]).toBe('10:15');
    expect(l.at(-1)).toBe('12:15'); // fixed end: 12.15–12.25 is the last that fits
    expect(l).toHaveLength(22);
  });

  it('a slot that would run into the break is dropped', () => {
    const l = list('08:00', 15, '12:00', null, ['10:05', '10:20']);
    expect(l).toContain('09:45'); // 09.45–10.00 fits
    expect(l).not.toContain('10:00'); // 10.00–10.15 touches the break
    expect(l[l.indexOf('09:45') + 1]).toBe('10:20');
  });

  it('a break over the day start, after the day end, or none', () => {
    expect(list('08:30', 10, '12:30', null, ['08:00', '08:45'])[0]).toBe('08:45');
    expect(list('08:30', 10, '12:30', null, ['13:00', '13:30'])).toEqual(list('08:30', 10, '12:30', null, null));
  });

  it('a counted day keeps its number of slots and ends later', () => {
    const l = list('08:00', 15, null, 20, ['10:00', '10:30']);
    expect(l).toHaveLength(20);
    expect(l.at(-1)).toBe('13:15'); // was 12.45 without the break
  });

  it('each level has its own break: the server refuses bookings in it and takes them after it; counted grades keep their count', async () => {
    const token = await adminToken();
    await saveLevel(token, 'smp_sma', { breakStart: '10:00', breakEnd: '10:15' });
    await saveLevel(token, 'sd', { breakStart: '09:30', breakEnd: '09:45' });
    expect(await savedDay('smp_sma')).toMatchObject({ breakStart: '10:00', breakEnd: '10:15' });
    expect(await savedDay('sd')).toMatchObject({ breakStart: '09:30', breakEnd: '09:45' });
    // SMP–SMA: 10-min slots from 08.30, break 10.00–10.15.
    expect(await outcome(book(teacherA, at('10:00'), '081277700001'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, at('10:10'), '081277700002'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, at('10:15'), '081277700003'))).toBe('OK');
    expect(await outcome(book(teacherA, at('12:20'), '081277700004'))).toBe('INVALID_SLOT'); // grid shifted by 5 min
    expect(await outcome(book(teacherB, at('09:30'), '081277700010'))).toBe('OK'); // the SD break doesn't touch SMP–SMA
    // SD: 15-min slots from 08.00, its own break 09.30–09.45; the SMP–SMA break doesn't apply.
    const g1 = await sdTeacher(1);
    expect(await outcome(book(g1, at('09:30'), '081277700005', 'Satu', '1'))).toBe('INVALID_SLOT');
    expect(await outcome(book(g1, at('09:45'), '081277700006', 'Satu', '1'))).toBe('OK');
    expect(await outcome(book(g1, at('10:00'), '081277700011', 'Satu Dua', '1'))).toBe('OK');
    // Grade 5 (20 slots) keeps all 20: its last slot moves from 12.45 to 13.00.
    const g5 = await sdTeacher(5);
    expect(await outcome(book(g5, at('13:00'), '081277700007', 'Lima', '5'))).toBe('OK');
    expect(await outcome(book(g5, at('13:15'), '081277700008', 'Lima', '5'))).toBe('INVALID_SLOT');
  });

  it('a break over an existing booking is refused; bad breaks are refused; clearing works', async () => {
    const token = await adminToken();
    await book(teacherA, at('10:00'), '081277700009');
    const save = (breakStart: string | null, breakEnd: string | null) => saveLevel(token, 'smp_sma', { breakStart, breakEnd });
    expect(await save('10:00', '10:15')).toBe('SCHEDULE_CONFLICT');
    expect((await savedDay('smp_sma')).breakStart).toBeNull(); // rolled back
    expect(await save('10:15', '10:00')).toBe('INVALID_INPUT');
    expect(await save('10:00', null)).toBe('INVALID_INPUT');
    expect(await save('10:03', '10:20')).toBe('INVALID_INPUT');
    expect(await save('11:00', '11:10')).toBe('OK');
    expect(await save(null, null)).toBe('OK');
    expect((await savedDay('smp_sma')).breakStart).toBeNull();
    // The SD break follows the same rules, separately.
    const sdSave = (breakStart: string | null, breakEnd: string | null) => saveLevel(token, 'sd', { breakStart, breakEnd });
    await book(await sdTeacher(2), at('09:00'), '081277700012', 'Dua', '2');
    expect(await sdSave('09:00', '09:15')).toBe('SCHEDULE_CONFLICT');
    expect(await sdSave('09:20', '09:10')).toBe('INVALID_INPUT');
    expect(await sdSave('11:00', '11:15')).toBe('OK');
    expect((await savedDay('smp_sma')).breakStart).toBeNull(); // SMP–SMA untouched
  });
});

describe('transition pause', () => {
  const m = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  const list = (start: string, len: number, end: string | null, count: number | null, brk: [string, string] | null, gap: number) =>
    slotMinuteList(m(start), len, end ? m(end) : null, count, brk && [m(brk[0]), m(brk[1])], gap).map(hm);

  it('the next slot starts a pause after the previous one ends; a fixed end keeps its end', () => {
    const l = list('09:00', 10, '10:00', null, null, 2);
    expect(l).toEqual(['09:00', '09:12', '09:24', '09:36', '09:48']); // 09.48–09.58 is the last that fits
    expect(list('09:00', 10, '10:00', null, null, 0)).toHaveLength(6);
  });

  it('after the break the first slot starts at its end, with no pause added', () => {
    const l = list('09:00', 10, '11:00', null, ['09:30', '09:45'], 5);
    expect(l.slice(0, 4)).toEqual(['09:00', '09:15', '09:45', '10:00']);
  });

  it('a counted day keeps its number of slots and ends later', () => {
    const l = list('08:00', 15, null, 4, null, 5);
    expect(l).toEqual(['08:00', '08:20', '08:40', '09:00']);
  });

  it('each level has its own pause: the server follows it; a pause over a booking or out of range is refused', async () => {
    const token = await adminToken();
    expect([(await savedDay('smp_sma')).pauseMinutes, (await savedDay('sd')).pauseMinutes]).toEqual([0, 0]);
    const save = async (pauseMinutes: unknown, sdPauseMinutes: unknown = 0) => {
      const a = await saveLevel(token, 'smp_sma', { pauseMinutes } as Partial<DayInput>);
      return a === 'OK' ? saveLevel(token, 'sd', { pauseMinutes: sdPauseMinutes } as Partial<DayInput>) : a;
    };
    expect(await save(5, 5)).toBe('OK');
    expect([(await savedDay('smp_sma')).pauseMinutes, (await savedDay('sd')).pauseMinutes]).toEqual([5, 5]);
    // SMP–SMA: 10-min slots from 08.30 + 5 → 08.30, 08.45, 09.00…
    expect(await outcome(book(teacherA, at('08:40'), '081277800001'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, at('08:45'), '081277800002'))).toBe('OK');
    // SD: 15-min slots from 08.00 + 5 → 08.00, 08.20, 08.40…
    const g1 = await sdTeacher(1);
    expect(await outcome(book(g1, at('08:15'), '081277800003', 'Satu', '1'))).toBe('INVALID_SLOT');
    expect(await outcome(book(g1, at('08:20'), '081277800004', 'Satu', '1'))).toBe('OK');
    // Back to no pause would put 08.45 (SMP–SMA) and 08.20 (SD) off the grid.
    expect(await save(0, 5)).toBe('SCHEDULE_CONFLICT');
    expect(await save(5, 0)).toBe('SCHEDULE_CONFLICT');
    expect((await savedDay('smp_sma')).pauseMinutes).toBe(5); // rolled back
    for (const bad of [-1, 31, 2.5, '5', null]) expect(await save(bad, 5)).toBe('INVALID_INPUT');
  });
});

describe('SMP–SMA: two days, walking time, homeroom first', () => {
  /** The day before the event date (SMP–SMA's second day in these tests). */
  const dayBefore = () => new Date(Date.parse(eventDate + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const onDay = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+07:00`);

  it('SMP–SMA books on both days, SD on the event date only; bad days are refused', async () => {
    const token = await adminToken();
    expect((await db.api.getSettings()).days).toHaveLength(2);
    expect(await outcome(book(teacherA, onDay(dayBefore(), '09:00'), '081288800001'))).toBe('INVALID_SLOT');
    expect(await addSmpDay(token, dayBefore())).toBe('OK');
    expect(levelDays(await db.api.getSettings(), 'smp_sma').map((d) => d.date)).toEqual([dayBefore(), eventDate]);
    expect(await outcome(book(teacherA, onDay(dayBefore(), '09:00'), '081288800001'))).toBe('OK');
    expect(await outcome(book(teacherA, at('09:00'), '081288800002', 'Dua'))).toBe('OK');
    const g1 = await sdTeacher(1);
    expect(await outcome(book(g1, onDay(dayBefore(), '09:00'), '081288800003', 'Satu', '1'))).toBe('INVALID_SLOT');
    expect(await outcome(book(g1, at('09:00'), '081288800003', 'Satu', '1'))).toBe('OK');
    for (const bad of [eventDate, '2026-13-01', 'tomorrow']) expect(await addSmpDay(token, bad)).toBe('INVALID_INPUT');
    // No days at all, an unknown level, a break off 5 minutes: refused.
    expect(await saveLevel(token, 'smp_sma', {}, { days: [] })).toBe('INVALID_INPUT');
    expect(await outcome(db.api.adminSaveLevel(token, 'college' as Level, levelInput(await db.api.getSettings(), 'sd')))).toBe('INVALID_INPUT');
    expect(await saveLevel(token, 'smp_sma', { breakStart: '08:03', breakEnd: '08:20' })).toBe('INVALID_INPUT');
  });

  it('bookings move with their day (only that level); removing a day that has bookings is refused', async () => {
    const token = await adminToken();
    await addSmpDay(token, dayBefore());
    await book(teacherA, onDay(dayBefore(), '09:00'), '081288800011');
    await book(teacherA, at('09:00'), '081288800012', 'Dua');
    const g1 = await sdTeacher(1);
    await book(g1, at('09:00'), '081288800013', 'Satu', '1'); // SD, same date
    const s = await db.api.getSettings();
    const input = levelInput(s, 'smp_sma');
    expect(await outcome(db.api.adminSaveLevel(token, 'smp_sma', { ...input, days: input.days.filter((d) => d.date === eventDate) }))).toBe('SCHEDULE_CONFLICT');
    // Swap the two SMP–SMA days: each booking follows its own day; the SD booking stays.
    const swapped = input.days.map((d) => ({ ...d, date: d.date === eventDate ? dayBefore() : eventDate }));
    expect(await outcome(db.api.adminSaveLevel(token, 'smp_sma', { ...input, days: swapped }))).toBe('OK');
    const rows = await q<{ child_name: string; d: string }>(`SELECT child_name, DATE_FORMAT(slot_start + INTERVAL 7 HOUR, '%Y-%m-%d') d FROM bookings ORDER BY child_name`);
    expect(rows).toEqual([{ child_name: 'Aisyah Putri', d: eventDate }, { child_name: 'Dua', d: dayBefore() }, { child_name: 'Satu', d: eventDate }]);
  });

  it('each day has its own times, break and slot length', async () => {
    const token = await adminToken();
    // Day before: starts 09.00, 30-minute slots. Event date: 15-minute slots, break 10.00–10.15.
    expect(await addSmpDay(token, dayBefore(), { dayStart: '09:00', slotMinutes: 30 })).toBe('OK');
    expect(await saveLevel(token, 'smp_sma', { slotMinutes: 15, breakStart: '10:00', breakEnd: '10:15' })).toBe('OK');
    expect(await outcome(book(teacherA, onDay(dayBefore(), '08:30'), '081288800041'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherA, onDay(dayBefore(), '10:00'), '081288800042'))).toBe('OK'); // no break that day
    expect(await outcome(book(teacherA, at('10:00'), '081288800043'))).toBe('INVALID_SLOT'); // break
    expect(await outcome(book(teacherA, at('10:15'), '081288800044'))).toBe('OK');
    // A 15-minute booking on the event date: an admin walk-in at its end is fine (not the 30 minutes of the first day).
    await book(teacherA, at('08:30'), '081288800045');
    expect(await outcome(db.api.adminBook(token, { teacherId: teacherB, slotStart: at('08:45'), parentName: 'Ibu', childName: 'Dua', childClass: '9C', phone: '081288800045', lang: 'en' }))).toBe('OK');
    // The browser draws the same grids.
    const all = teacherSlots(await db.api.getSettings(), { level: 'smp_sma', slotCount: null });
    expect(all).toContain(onDay(dayBefore(), '10:00'));
    expect(all).not.toContain(at('10:00'));
    // Putting a break over the day-before booking is refused.
    const s = await db.api.getSettings();
    const input = levelInput(s, 'smp_sma');
    const days = input.days.map((d) => (d.date === dayBefore() ? { ...d, breakStart: '10:00', breakEnd: '10:30' } : d));
    expect(await outcome(db.api.adminSaveLevel(token, 'smp_sma', { ...input, days }))).toBe('SCHEDULE_CONFLICT');
  });

  it('the migration copies the old settings exactly (second day, break on one day only)', async () => {
    await q('DELETE FROM event_days');
    await q(
      `UPDATE settings SET event_date = ?, smp_second_date = ?, day_start = '08:30', day_end = '12:30', slot_minutes = 10, pause_minutes = 0,
         break_start = '10:00', break_end = '10:15', break_days = 'event', sd_day_start = '08:00', sd_day_end = '12:00', sd_slot_minutes = 10,
         sd_pause_minutes = 5, sd_break_start = NULL, sd_break_end = NULL`,
      [eventDate, dayBefore()],
    );
    await fillEventDays(db.pool);
    await fillEventDays(db.pool); // safe to run again: nothing added
    const days = (await db.api.getSettings()).days.map(({ id: _id, ...d }) => d);
    expect(days).toEqual([
      { level: 'smp_sma', date: dayBefore(), dayStart: '08:30', dayEnd: '12:30', slotMinutes: 10, pauseMinutes: 0, breakStart: null, breakEnd: null },
      { level: 'sd', date: eventDate, dayStart: '08:00', dayEnd: '12:00', slotMinutes: 10, pauseMinutes: 5, breakStart: null, breakEnd: null },
      { level: 'smp_sma', date: eventDate, dayStart: '08:30', dayEnd: '12:30', slotMinutes: 10, pauseMinutes: 0, breakStart: '10:00', breakEnd: '10:15' },
    ]);
    // Pages opened before the update still read the old fields: same values as before.
    const raw = (await (await fetch(`${db.url}/settings`)).json()).data;
    expect(raw).toMatchObject({
      eventDate, smpSecondDate: dayBefore(), dayStart: '08:30', dayEnd: '12:30', slotMinutes: 10, pauseMinutes: 0,
      breakStart: '10:00', breakEnd: '10:15', breakDays: 'event',
      sdDayStart: '08:00', sdDayEnd: '12:00', sdSlotMinutes: 10, sdPauseMinutes: 5, sdBreakStart: null, sdBreakEnd: null,
    });
  });

  it('a parent needs a slot free between two SMP–SMA teachers; same teacher, SD or the admin need not', async () => {
    const token = await adminToken();
    await book(teacherA, at('08:40'), '081288800021'); // 08.40–08.50
    expect(await outcome(book(teacherB, at('08:50'), '081288800021'))).toBe('PARENT_TOO_CLOSE'); // right after
    expect(await outcome(book(teacherB, at('08:30'), '081288800021'))).toBe('PARENT_TOO_CLOSE'); // right before
    expect(await outcome(book(teacherA, at('08:30'), '081288800021', 'Adik'))).toBe('OK'); // sibling, same room
    expect(await outcome(book(teacherB, at('09:00'), '081288800021'))).toBe('OK'); // 08.50 stays free
    const g1 = await sdTeacher(1);
    expect(await outcome(book(g1, at('09:15'), '081288800021', 'Kecil', '1'))).toBe('OK'); // SD 5 min after: no walking rule
    const p = await db.api.adminBook(token, { teacherId: teacherB, slotStart: at('10:10'), parentName: 'Ibu', childName: 'Tiga', childClass: '9C', phone: '081288800021', lang: 'en' });
    expect(p.code).toBeTruthy();
    expect(await outcome(db.api.adminBook(token, { teacherId: teacherA, slotStart: at('10:00'), parentName: 'Ibu', childName: 'Empat', childClass: '9C', phone: '081288800021', lang: 'en' }))).toBe('OK');
  });

  it('with a transition pause, the next free time is one slot later', async () => {
    const token = await adminToken();
    await saveLevel(token, 'smp_sma', { pauseMinutes: 2 }); // 08.30, 08.42, 08.54…
    await book(teacherA, at('08:30'), '081288800031');
    expect(await outcome(book(teacherB, at('08:42'), '081288800031'))).toBe('PARENT_TOO_CLOSE');
    expect(await outcome(book(teacherB, at('08:54'), '081288800031'))).toBe('OK');
  });

  it('homeroom (Student Led Conference) first, per child; its cancel waits for the others', async () => {
    // teacherB is a subject teacher.
    expect((await teacherById(homeroom10A)).homeroomClass).toBe('10A');
    expect(await outcome(book(teacherB, at('09:00'), '081288800041', 'Raka', '10A'))).toBe('HOMEROOM_FIRST');
    const slc = await book(homeroom10A, at('10:00'), '081288800041', 'Raka', '10A');
    expect(await outcome(book(teacherB, at('09:00'), '081288800041', 'Raka', '10A'))).toBe('OK'); // earlier time is fine
    // A sibling in 10A needs their own SLC first.
    expect(await outcome(book(teacherB, at('11:00'), '081288800041', 'Salma', '10A'))).toBe('HOMEROOM_FIRST');
    // Admin walk-ins may go in any order.
    const token = await adminToken();
    expect(await outcome(db.api.adminBook(token, { teacherId: teacherB, slotStart: at('11:30'), parentName: 'Ibu', childName: 'Yusuf', childClass: '10A', phone: '081288800042', lang: 'en' }))).toBe('OK');
    // The SLC can't be cancelled while Raka has another SMP–SMA booking; after that it can.
    expect(await outcome(db.api.parentCancel(slc.id, '081288800041', 'Raka'))).toBe('CANCEL_OTHERS_FIRST');
    const other = (await db.api.parentBookings('081288800041', 'Raka')).find((b) => b.teacherId === teacherB)!;
    await db.api.parentCancel(other.id, '081288800041', 'Raka');
    expect(await outcome(db.api.parentCancel(slc.id, '081288800041', 'Raka'))).toBe('OK');
  });

  it('homeroom teachers only meet their own class; the admin may still place anyone', async () => {
    expect(await outcome(book(homeroom10A, at('09:00'), '081288800061', 'Dodi', '9C'))).toBe('HOMEROOM_OTHER_CLASS');
    expect(await outcome(book(homeroom10A, at('09:00'), '081288800062', 'Raka', '10B'))).toBe('HOMEROOM_OTHER_CLASS');
    expect(await outcome(book(homeroom10A, at('09:00'), '081288800063', 'Raka', '10A'))).toBe('OK');
    const token = await adminToken();
    expect(await outcome(db.api.adminBook(token, { teacherId: homeroom10A, slotStart: at('09:30'), parentName: 'Ibu', childName: 'Dodi', childClass: '9C', phone: '081288800061', lang: 'en' }))).toBe('OK');
  });

  it('a class whose homeroom teacher is unavailable books in any order', async () => {
    const token = await adminToken();
    const a = await teacherById(homeroom10A);
    await db.api.adminSaveTeacher(token, { ...a, available: false });
    try {
      expect(await outcome(book(teacherB, at('09:00'), '081288800051', 'Raka', '10A'))).toBe('OK');
    } finally {
      await db.api.adminSaveTeacher(token, { ...a, available: true });
    }
  });
});

describe('SMP–SMA: Student Led Conference timetable, one day per child', () => {
  const dayBefore = () => new Date(Date.parse(eventDate + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const onDay = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+07:00`);

  it('homeroom teachers run 15-minute slots from 08.00; other teachers keep 10 minutes from 08.30', async () => {
    const token = await adminToken();
    await saveLevel(token, 'smp_sma', {}, { slcStart: '08:00', slcMinutes: 15 });
    expect(await db.api.getSettings()).toMatchObject({ slcStart: '08:00', slcMinutes: 15 });
    expect(await outcome(book(homeroom10A, at('08:15'), '081299900001', 'Raka', '10A'))).toBe('OK');
    expect(await outcome(book(homeroom10A, at('08:40'), '081299900002', 'Salma', '10A'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherC, at('08:00'), '081299900003'))).toBe('INVALID_SLOT');
    expect(await outcome(book(teacherC, at('08:40'), '081299900003'))).toBe('OK');
    // A 15-minute SLC then a 10-minute slot: one 10-minute slot free between them.
    expect(await outcome(book(teacherC, at('08:30'), '081299900001', 'Raka', '10A'))).toBe('PARENT_TOO_CLOSE');
    expect(await outcome(book(teacherC, at('08:50'), '081299900001', 'Raka', '10A'))).toBe('OK');
  });

  it('SLC times: both or neither, on 5 minutes; a change that strands a booking is refused', async () => {
    const token = await adminToken();
    const save = (slcStart: string | null, slcMinutes: number | null) => saveLevel(token, 'smp_sma', {}, { slcStart, slcMinutes });
    expect(await save('08:00', null)).toBe('INVALID_INPUT');
    expect(await save(null, 15)).toBe('INVALID_INPUT');
    expect(await save('08:03', 15)).toBe('INVALID_INPUT');
    expect(await save('08:00', 90)).toBe('INVALID_INPUT');
    await book(homeroom10A, at('08:40'), '081299900011', 'Raka', '10A'); // on the 10-minute grid
    expect(await save('08:00', 15)).toBe('SCHEDULE_CONFLICT');
    expect((await db.api.getSettings()).slcStart).toBeNull();
  });

  it('after the Student Led Conference, a child’s other SMP–SMA teachers may be on any day', async () => {
    const token = await adminToken();
    await addSmpDay(token, dayBefore());
    await book(homeroom10A, onDay(dayBefore(), '09:00'), '081299900021', 'Raka', '10A'); // SLC on the first day
    expect(await outcome(book(teacherC, at('10:00'), '081299900021', 'Raka', '10A'))).toBe('OK'); // another teacher, the other day
    expect(await outcome(book(teacherA, onDay(dayBefore(), '10:00'), '081299900021', 'Raka', '10A'))).toBe('OK');
    expect(await outcome(book(homeroom10A, at('09:00'), '081299900021', 'Salma', '10A'))).toBe('OK'); // sibling, other day
    // The admin may place a walk-in on either day.
    expect(await outcome(db.api.adminBook(token, { teacherId: teacherB, slotStart: at('11:00'), parentName: 'Ibu', childName: 'Raka', childClass: '10A', phone: '081299900021', lang: 'en' }))).toBe('OK');
  });

  it('a teacher switched off for one day can only be booked on the others', async () => {
    const token = await adminToken();
    await addSmpDay(token, dayBefore());
    const day = (await db.api.getSettings()).days.find((d) => d.level === 'smp_sma' && d.date === dayBefore())!;
    const get = async () => (await db.api.getTeachers()).find((t) => t.id === teacherA)!;
    const save = async (patch: object) => outcome(db.api.adminSaveTeacher(token, { ...(await get()), ...patch }));
    try {
      expect(await save({ offDays: [day.id] })).toBe('OK');
      expect((await get()).offDays).toEqual([day.id]);
      expect(await outcome(book(teacherA, onDay(dayBefore(), '09:00'), '081299900031'))).toBe('INVALID_SLOT');
      expect(await outcome(book(teacherA, at('09:00'), '081299900031'))).toBe('OK');
      // A save that doesn't mention the days (an older page) keeps them.
      expect(await save({ offDays: undefined })).toBe('OK');
      expect((await get()).offDays).toEqual([day.id]);
      // A day that already has a booking can't be switched off.
      expect(await save({ offDays: [] })).toBe('OK');
      expect(await outcome(book(teacherA, onDay(dayBefore(), '09:30'), '081299900032', 'Salma'))).toBe('OK');
      expect(await save({ offDays: [day.id] })).toBe('SCHEDULE_CONFLICT');
      expect((await get()).offDays).toEqual([]);
    } finally {
      await q('UPDATE teachers SET off_days = NULL');
    }
  });
});

describe('privacy: the public sees no names or phone numbers', () => {
  it('the public slot list shows only taken/done and a class + initial', async () => {
    await book(teacherA, at('09:00'), '081234567890', 'Aisyah Putri');
    const r = await db.api.getSlots();
    expect(r).toHaveLength(1);
    expect(Object.keys(r[0]).sort()).toEqual(['label', 'slotStart', 'status', 'teacherId']);
    expect(r[0]).toMatchObject({ status: 'taken', label: '9C – A.' });
  });

  it('"busy slots" lookup by phone returns times only — no names', async () => {
    await book(teacherA, at('09:00'), '081234567890', 'Aisyah Putri');
    const r = await db.api.busySlots('081234567890', 'Someone Else');
    expect(r).toHaveLength(1);
    expect(Object.keys(r[0]).sort()).toEqual(['sameChild', 'slotStart', 'teacherId']);
    expect(r[0].sameChild).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/aisyah|rina/i);
    expect(await db.api.busySlots('not a phone', 'x')).toEqual([]);
  });

  it('the live board has the child but never the parent name or phone', async () => {
    eventDate = jakartaDay(0);
    await q('UPDATE event_days SET date = ?', [eventDate]);
    const token = await adminToken();
    // A walk-in an hour from now (admin bookings may be at any time of the day).
    const slot = Math.ceil((Date.now() + 3600_000) / 600_000) * 600_000;
    await q(`UPDATE event_days SET day_start = '00:00', day_end = '23:50' WHERE level = 'smp_sma'`);
    try {
      await db.api.adminBook(token, { teacherId: teacherA, slotStart: slot, parentName: 'Ibu Rina', childName: 'Aisyah', childClass: '8B', phone: '081234567890', lang: 'en' });
      const board = JSON.stringify(await db.api.nowBoard());
      expect(board).toContain('Aisyah');
      expect(board).not.toMatch(/Rina|6281234567890/);
    } finally {
      await q(`UPDATE event_days SET day_start = '08:30', day_end = '12:30' WHERE level = 'smp_sma'`);
    }
  });

  it('every teacher/admin call needs a valid session', async () => {
    const t = 'not-a-token';
    const calls: Promise<unknown>[] = [
      db.api.teacherSchedule(t), db.api.teacherNotes(t), db.api.teacherSetStatus(t, 'x', 'done'), db.api.teacherSetNote(t, 'x', 'n'),
      db.api.adminBookings(t), db.api.adminNotes(t), db.api.adminCancel(t, 'x'), db.api.adminSetStatus(t, 'x', 'done'),
      db.api.adminBlock(t, teacherA, at('09:00'), ''), db.api.adminDeleteTeacher(t, teacherA), db.api.adminSetRoomForSubject(t, null, 'X'),
      db.api.adminMove(t, 'x', teacherA, at('09:00')), db.api.adminMaintenance(t, '', 'clear_bookings'),
      db.backend.adminSetTeacherPin(t, ADMIN_PW, '1234'), db.api.adminSaveTeacher(t, { name: 'Hacker' }),
      db.api.adminBook(t, { teacherId: teacherA, slotStart: at('09:00'), parentName: 'X Y', childName: 'X Y', childClass: '8B', phone: '', lang: 'en' }),
    ];
    const results = await Promise.all(calls.map(outcome));
    expect(results.every((r) => r === 'SESSION_EXPIRED')).toBe(true);
    expect(results).toHaveLength(16);
    expect((await q<{ n: number }>('SELECT COUNT(*) n FROM teachers WHERE id = ?', [teacherA]))[0].n).toBe(1);
  });

  it('server-only commands are not reachable over HTTP, and only JSON is accepted', async () => {
    const post = (name: string, type = 'application/json') =>
      fetch(`${db.url}/${name}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify({ password: 'hacked-password' }) });
    expect((await post('setAdminPassword')).status).toBe(404);
    expect((await post('setTeacherPin')).status).toBe(404);
    expect((await post('adminBookings', 'text/plain')).status).toBe(415);
    // School sign-in is the only way in: no PIN or password route exists.
    for (const gone of ['adminLogin', 'teacherLogin', 'adminSetTeacherPin']) expect((await post(gone)).status).toBe(404);
    expect((await fetch(`${db.url}/health`)).status).toBe(200);
  });
});

describe('teacher and admin sessions', () => {
  const tLogin = (teacherId: string, pin: string) => db.backend.teacherLogin(teacherId, pin);

  it('teacher login needs the shared PIN; schedule and Done marking', async () => {
    await q(`DELETE FROM secrets WHERE name = 'teacher_pin'`);
    expect(await outcome(tLogin(teacherA, '13579246'))).toBe('PIN_NOT_SET');
    await db.backend.setTeacherPin('13579246');
    expect(await outcome(tLogin('00000000-0000-0000-0000-000000000000', '13579246'))).toBe('NOT_FOUND');
    expect(await outcome(tLogin(teacherA, '11111111'))).toBe('BAD_PIN');
    expect(await outcome(tLogin(teacherA, ''))).toBe('BAD_PIN');
    const t = await tLogin(teacherA, '13579246');
    expect(t.token).toBeTruthy();
    expect(t.teacherId).toBe(teacherA);

    const b = await book(teacherA, at('09:00'), '081234567890');
    const sched = await db.api.teacherSchedule(t.token);
    expect(sched[0].parentName).toBe('Ibu Rina');
    expect(sched[0].slotStart).toBe(at('09:00'));
    await db.api.teacherSetStatus(t.token, b.id, 'done');
    expect((await db.api.getSlots())[0].status).toBe('done');
    expect(await outcome(db.api.teacherSetStatus(t.token, b.id, 'weird' as never))).toBe('INVALID_INPUT');
  });

  it('a teacher can book only their own free times for a parent', async () => {
    await db.backend.setTeacherPin('13579246');
    const ta = await tLogin(teacherA, '13579246');
    const args = { teacherId: teacherB, slotStart: at('09:00'), parentName: 'Ibu Rina', childName: 'Aisyah', childClass: '8B', phone: '081234567890', lang: 'en' as const };
    expect(await outcome(db.api.teacherBook(ta.token, args))).toBe('OK'); // teacherId in the request is ignored
    const rowsA = await q<{ teacher_id: string }>('SELECT teacher_id FROM bookings');
    expect(rowsA.map((r) => r.teacher_id)).toEqual([teacherA]);
    expect(await outcome(db.api.teacherBook(ta.token, { ...args, childName: 'Salma', phone: '081299900077' }))).toBe('SLOT_TAKEN');
    expect(await outcome(db.api.teacherBook(ta.token, { ...args, slotStart: at('09:05'), phone: '' }))).toBe('INVALID_SLOT');
    expect(await outcome(db.api.teacherBook('not-a-token', args))).toBe('SESSION_EXPIRED');
    // Works while booking is closed for parents.
    await q('UPDATE settings SET booking_open = 0');
    expect(await outcome(book(teacherA, at('09:10'), '081299900078', 'Salma'))).toBe('BOOKING_CLOSED');
    expect(await outcome(db.api.teacherBook(ta.token, { ...args, slotStart: at('09:10'), childName: 'Salma', phone: '081299900078' }))).toBe('OK');
  });

  it('teacher notes: own teacher + admin only; parents never get them; bookings untouched', async () => {
    await db.backend.setTeacherPin('13579246');
    const ta = await tLogin(teacherA, '13579246');
    const tb = await tLogin(teacherB, '13579246');
    const admin = await adminToken();
    const b = await book(teacherA, at('09:00'), '081234567890', 'Aisyah Putri');
    const before = await q('SELECT * FROM bookings WHERE id = ?', [b.id]);

    await db.api.teacherSetNote(ta.token, b.id, '  Needs extra reading practice  ');
    expect((await db.api.teacherNotes(ta.token))[b.id]).toBe('Needs extra reading practice');
    expect((await db.api.adminNotes(admin))[b.id]).toBe('Needs extra reading practice');
    // Another teacher can neither write nor read it; too long is refused.
    expect(await outcome(db.api.teacherSetNote(tb.token, b.id, 'hacked'))).toBe('NOT_FOUND');
    expect(await db.api.teacherNotes(tb.token)).toEqual({});
    expect(await outcome(db.api.teacherSetNote(ta.token, b.id, 'x'.repeat(2001)))).toBe('INVALID_INPUT');
    // Parents: My schedule has no note.
    expect(JSON.stringify(await db.api.parentBookings('081234567890', 'Aisyah'))).not.toContain('reading practice');
    // The booking row itself is unchanged by notes.
    expect(await q('SELECT * FROM bookings WHERE id = ?', [b.id])).toEqual(before);
    // Empty text clears it.
    await db.api.teacherSetNote(ta.token, b.id, '   ');
    expect(await db.api.teacherNotes(ta.token)).toEqual({});
  });

  it('wrong PINs lock out only that teacher, and only for a while', async () => {
    await db.backend.setTeacherPin('13579246');
    for (let i = 0; i < 10; i++) expect(await outcome(tLogin(teacherA, '00000000'))).toBe('BAD_PIN');
    expect(await outcome(tLogin(teacherA, '13579246'))).toBe('LOCKED');
    expect((await tLogin(teacherB, '13579246')).token).toBeTruthy();
    await q('UPDATE login_failures SET at = at - INTERVAL 11 MINUTE WHERE lock_key = ?', ['teacher:' + teacherA]);
    expect((await tLogin(teacherA, '13579246')).token).toBeTruthy();
  });

  it('the PIN is never stored in plain text', async () => {
    await db.backend.setTeacherPin('13579246');
    const [row] = await q<{ salt: string; hash: string }>(`SELECT salt, hash FROM secrets WHERE name = 'teacher_pin'`);
    expect(row.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.hash + row.salt).not.toContain('13579246');
  });

  it('admin changes the teacher PIN: needs the password, validates, signs teachers out', async () => {
    await q('DELETE FROM sessions');
    await db.backend.setTeacherPin('13579246');
    const admin = await adminToken();
    const teacher = await tLogin(teacherA, '13579246');
    const set = (password: string, pin: string) => outcome(db.backend.adminSetTeacherPin(admin, password, pin));

    expect(await set('wrong', '55556666')).toBe('BAD_PASSWORD');
    expect(await set(ADMIN_PW, '12a4')).toBe('INVALID_PIN');
    expect(await set(ADMIN_PW, '123')).toBe('INVALID_PIN');
    expect((await tLogin(teacherA, '13579246')).token).toBeTruthy();
    expect(await set(ADMIN_PW, '55556666')).toBe('OK');
    expect(await outcome(db.api.teacherSchedule(teacher.token))).toBe('SESSION_EXPIRED');
    expect(await outcome(tLogin(teacherA, '13579246'))).toBe('BAD_PIN');
    expect((await tLogin(teacherA, '55556666')).token).toBeTruthy();
  });

  it('wrong admin password, expired and signed-out tokens are refused', async () => {
    const token = await adminToken();
    expect(await outcome(db.backend.adminLogin('nope'))).toBe('BAD_PASSWORD');
    await q('UPDATE sessions SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE token = ?', [token]);
    expect(await outcome(db.api.adminBookings(token))).toBe('SESSION_EXPIRED');
    const fresh = (await db.backend.adminLogin(ADMIN_PW)).token;
    await db.api.logout(fresh);
    expect(await outcome(db.api.adminBookings(fresh))).toBe('SESSION_EXPIRED');
  });

  it('maintenance: sign everyone out, clear bookings', async () => {
    await q('DELETE FROM sessions');
    const admin = await adminToken();
    const other = (await db.backend.adminLogin(ADMIN_PW)).token;
    await db.backend.setTeacherPin('13579246');
    const teacher = await tLogin(teacherA, '13579246');
    await book(teacherA, at('09:00'), '081234567890');
    const run = (action: string) => db.api.adminMaintenance(admin, '', action as never);

    expect(await db.api.getSlots()).toHaveLength(1);

    expect(await run('sign_out_teachers')).toBe(1);
    expect(await outcome(db.api.teacherSchedule(teacher.token))).toBe('SESSION_EXPIRED');

    expect(await run('sign_out_all')).toBe(1);
    expect(await outcome(db.api.adminBookings(other))).toBe('SESSION_EXPIRED');
    expect(await outcome(db.api.adminBookings(admin))).toBe('OK');

    expect(await run('clear_bookings')).toBe(1);
    expect(await db.api.getSlots()).toHaveLength(0);
  });

  it('changing the event date moves bookings with it; impossible time changes are refused', async () => {
    const token = await adminToken();
    await book(teacherA, at('12:20'), '081234567890');
    const newDate = new Date(Date.parse(eventDate) + 7 * 86_400_000).toISOString().slice(0, 10);
    expect(await saveLevel(token, 'smp_sma', { date: newDate })).toBe('OK');
    expect((await db.api.getSlots())[0].slotStart).toBe(Date.parse(`${newDate}T12:20:00+07:00`));
    // Ending at 12.00 would orphan the 12.20 booking → refused, nothing changes.
    eventDate = newDate;
    expect(await saveLevel(token, 'smp_sma', { dayEnd: '12:00' })).toBe('SCHEDULE_CONFLICT');
    expect((await savedDay('smp_sma')).dayEnd).toBe('12:30');
  });

  it('admin walk-ins, moves and blocks follow the same rules', async () => {
    const token = await adminToken();
    // Walk-in without a phone number, even when booking is closed.
    await q('UPDATE settings SET booking_open = 0');
    const w = await db.api.adminBook(token, { teacherId: teacherA, slotStart: at('09:00'), parentName: 'Pak Budi', childName: 'Cici', childClass: '8A', phone: '', lang: 'id' });
    const b = await book(teacherB, at('09:00'), '081234567890').catch((e) => e.message);
    expect(b).toBe('BOOKING_CLOSED');
    await q('UPDATE settings SET booking_open = 1');
    const p = await book(teacherB, at('09:10'), '081234567890', 'Dodi', '9C');

    expect(await outcome(db.api.adminBlock(token, teacherA, at('09:00'), 'Break'))).toBe('SLOT_TAKEN');
    expect(await outcome(db.api.adminBlock(token, teacherA, at('09:05'), 'Break'))).toBe('INVALID_SLOT');
    await db.api.adminBlock(token, teacherA, at('09:10'), ' Break ');
    expect(await outcome(db.api.adminMove(token, p.id, teacherA, at('09:10')))).toBe('SLOT_TAKEN');
    expect(await outcome(db.api.adminMove(token, p.id, teacherA, at('09:05')))).toBe('INVALID_SLOT');
    await db.api.adminMove(token, p.id, teacherA, at('09:20'));
    const all = await db.api.adminBookings(token);
    expect(all.map((x) => [x.kind, x.slotStart, x.note])).toEqual([
      ['booking', at('09:00'), null],
      ['blocked', at('09:10'), 'Break'],
      ['booking', at('09:20'), null],
    ]);
    expect(all.find((x) => x.id === w.id)).toMatchObject({ phone: null, createdBy: 'admin', lang: 'id' });
    expect(await db.api.adminSetRoomForSubject(token, (await teacherById(teacherA)).subject, 'Lab 1')).toBeGreaterThan(0);
    expect((await teacherById(teacherA)).room).toBe('Lab 1');
  });

  it('live counters move when public data changes', async () => {
    const before = (await (await fetch(`${db.url}/live`)).json()).data;
    await book(teacherA, at('09:00'), '081234567890');
    await new Promise((r) => setTimeout(r, 1100)); // the server caches /live for 1 s
    const after = (await (await fetch(`${db.url}/live`)).json()).data;
    expect(after.slots).toBeGreaterThan(before.slots);
    expect(after.teachers).toBe(before.teachers);
  });
});

describe('moving from Supabase', () => {
  it('imports an export file: ids, times, notes and the old password hash all carry over', async () => {
    const tId = '11111111-2222-4333-8444-555555555555';
    const bId = '66666666-7777-4888-8999-000000000000';
    // The old database hashed sha256(salt || ':' || secret).
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update('somesalt:old admin password').digest('hex');
    const file = {
      settings: {
        event_date: eventDate, day_start: '08:30', day_end: '12:30', slot_minutes: 10, booking_open: 1,
        sd_day_start: '08:00', sd_day_end: '12:00', sd_slot_minutes: 15, updated_at: '2026-10-01 01:02:03.000',
      },
      teachers: [{
        id: tId, name: 'Imported Teacher', level: 'smp_sma', subject: 'Math', grades: '7,8', role: null, homeroom_class: null,
        is_leadership: 0, room: 'R1', available: 1, sort_order: 1, slot_count: null, day_start: null, slot_minutes: null,
        created_at: '2026-09-01 00:00:00.000',
      }],
      bookings: [{
        id: bId, code: 'K7Q2M', teacher_id: tId, slot_start: new Date(at('09:10')).toISOString().slice(0, 19).replace('T', ' '),
        kind: 'booking', status: 'booked', parent_name: 'Ibu Rina', child_name: 'Aisyah Putri', child_class: '8B',
        phone: '6281234567890', child_key: 'aisyah putri', note: null, lang: 'id', created_by: 'parent', created_at: '2026-10-02 03:04:05.678',
      }],
      teacher_notes: [{ booking_id: bId, note: 'Imported note', updated_at: '2026-10-17 02:00:00.000' }],
      secrets: [{ name: 'admin_password', salt: 'somesalt', hash }],
    };
    const { importData } = await import('../../server/importData.ts');
    await expect(importData(db.pool, file, false)).rejects.toThrow(/--replace/);
    expect(await importData(db.pool, file, true)).toEqual({ teachers: 1, bookings: 1, notes: 1, secrets: 1 });

    expect((await db.api.getTeachers()).map((t) => [t.id, t.grades, t.room])).toEqual([[tId, [7, 8], 'R1']]);
    const token = (await db.backend.adminLogin('old admin password')).token;
    const [b] = await db.api.adminBookings(token);
    expect(b).toMatchObject({ id: bId, code: 'K7Q2M', slotStart: at('09:10'), lang: 'id', createdAt: Date.parse('2026-10-02T03:04:05.678Z') });
    expect((await db.api.adminNotes(token))[bId]).toBe('Imported note');
    // The imported booking still guards its slot and its parent.
    expect(await outcome(book(tId, at('09:10'), '089999999999', 'Other'))).toBe('SLOT_TAKEN');
    expect(await outcome(book(tId, at('09:20'), '+62 812 3456 7890', 'aisyah putri'))).toBe('ALREADY_BOOKED_TEACHER');
  });
});
