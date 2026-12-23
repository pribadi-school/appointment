/**
 * The database schema, as numbered migrations. `applySchema` runs the ones
 * not yet recorded in schema_migrations, so it is safe to run on every start
 * and never deletes bookings or teachers. To change the schema, ADD a new
 * migration at the end; never edit one that has already run on the server.
 *
 * What the old Supabase version did with Row Level Security and a `private`
 * schema is now simpler: the browser never talks to MySQL at all. Only the
 * Node server (server/http.ts) does, and it only answers the questions in
 * server/logic.ts.
 *
 * All DATETIME values are UTC. TIME values are Asia/Jakarta wall-clock times.
 */
import { randomUUID } from 'node:crypto';
import { parseSeed } from '../src/data/seedTeachers.ts';
import { one, rows, type Pool } from './db.ts';

const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** A migration step: plain SQL, or a function for steps MySQL can't make re-runnable in SQL alone. */
type Step = string | ((pool: Pool) => Promise<void>);

/** ADD COLUMN only if it isn't there yet (MySQL 8 has no ADD COLUMN IF NOT EXISTS). */
const addColumn = (table: string, column: string, definition: string): Step => async (pool) => {
  const found = await one(
    pool,
    'SELECT 1 AS x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column],
  );
  if (!found) await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
};

export const MIGRATIONS: Step[][] = [
  // 1 — everything the app needs
  [
    `CREATE TABLE IF NOT EXISTS settings (
      id               TINYINT     NOT NULL PRIMARY KEY,
      event_date       DATE        NOT NULL,
      day_start        TIME        NOT NULL,
      day_end          TIME        NOT NULL,
      slot_minutes     INT         NOT NULL,
      booking_open     TINYINT(1)  NOT NULL DEFAULT 1,
      sd_day_start     TIME        NOT NULL,
      sd_day_end       TIME        NOT NULL,
      sd_slot_minutes  INT         NOT NULL,
      updated_at       DATETIME(3) NOT NULL
    ) ${TABLE}`,
    `INSERT IGNORE INTO settings
       (id, event_date, day_start, day_end, slot_minutes, booking_open, sd_day_start, sd_day_end, sd_slot_minutes, updated_at)
     VALUES (1, '2026-10-17', '08:30', '12:30', 10, 1, '08:00', '12:00', 15, UTC_TIMESTAMP(3))`,

    // level 'sd' = a primary-school class (homeroom_class '1'…'6'), named after
    // its two homeroom teachers; 'smp_sma' = a junior/senior high teacher.
    // grades: comma-separated, e.g. "7,8,9"; empty = every grade.
    `CREATE TABLE IF NOT EXISTS teachers (
      id              CHAR(36)     NOT NULL PRIMARY KEY,
      name            VARCHAR(120) NOT NULL,
      level           VARCHAR(8)   NOT NULL DEFAULT 'smp_sma',
      subject         VARCHAR(200) NULL,
      grades          VARCHAR(64)  NOT NULL DEFAULT '',
      role            VARCHAR(200) NULL,
      homeroom_class  VARCHAR(3)   NULL,
      is_leadership   TINYINT(1)   NOT NULL DEFAULT 0,
      room            VARCHAR(200) NULL,
      available       TINYINT(1)   NOT NULL DEFAULT 1,
      sort_order      INT          NOT NULL DEFAULT 0,
      slot_count      INT          NULL,
      day_start       TIME         NULL,
      slot_minutes    INT          NULL,
      created_at      DATETIME(3)  NOT NULL
    ) ${TABLE}`,

    // One row per booking or blocked slot. The UNIQUE keys are the real guards:
    //   bookings_teacher_slot_key  one booking per teacher per time slot
    //   bookings_parent_slot_key   a phone number can't start two consultations at once
    //   bookings_child_teacher_key one slot per teacher per child
    // Blocked slots and phone-less walk-ins have phone = NULL, and NULLs never
    // clash in a unique key, so the last two only apply to real bookings.
    // Overlapping slots of different lengths are refused by the server under a
    // per-phone lock (see logic.ts insertBooking).
    `CREATE TABLE IF NOT EXISTS bookings (
      id           CHAR(36)    NOT NULL PRIMARY KEY,
      code         CHAR(5)     CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      teacher_id   CHAR(36)    NOT NULL,
      slot_start   DATETIME    NOT NULL,
      kind         VARCHAR(8)  NOT NULL DEFAULT 'booking',
      status       VARCHAR(8)  NOT NULL DEFAULT 'booked',
      parent_name  VARCHAR(80) NULL,
      child_name   VARCHAR(80) NULL,
      child_class  VARCHAR(3)  NULL,
      phone        VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
      child_key    VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
      note         TEXT        NULL,
      lang         CHAR(2)     NOT NULL DEFAULT 'en',
      created_by   VARCHAR(6)  NOT NULL DEFAULT 'parent',
      created_at   DATETIME(3) NOT NULL,
      UNIQUE KEY bookings_teacher_slot_key (teacher_id, slot_start),
      UNIQUE KEY bookings_code_key (code),
      UNIQUE KEY bookings_parent_slot_key (phone, slot_start),
      UNIQUE KEY bookings_child_teacher_key (teacher_id, phone, child_key),
      KEY bookings_slot_idx (slot_start),
      CONSTRAINT bookings_teacher_fk FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,

    // Teacher and admin sign-ins.
    `CREATE TABLE IF NOT EXISTS sessions (
      token       CHAR(64)    CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
      role        VARCHAR(8)  NOT NULL,
      teacher_id  CHAR(36)    NULL,
      expires_at  DATETIME(3) NOT NULL,
      CONSTRAINT sessions_teacher_fk FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,

    // Salted SHA-256 hashes: 'admin_password' and 'teacher_pin'. Same format as
    // the old Supabase database, so imported hashes keep working.
    `CREATE TABLE IF NOT EXISTS secrets (
      name  VARCHAR(32)  NOT NULL PRIMARY KEY,
      salt  VARCHAR(128) NOT NULL,
      hash  CHAR(64)     NOT NULL
    ) ${TABLE}`,

    // Failed sign-ins, to slow down guessing. lock_key: 'admin' or 'teacher:<id>'.
    `CREATE TABLE IF NOT EXISTS login_failures (
      id        BIGINT      NOT NULL AUTO_INCREMENT PRIMARY KEY,
      lock_key  VARCHAR(64) NOT NULL,
      at        DATETIME(3) NOT NULL,
      KEY login_failures_key_at (lock_key, at)
    ) ${TABLE}`,

    // A teacher's private note on one of their consultations. No foreign key
    // on purpose (as before): notes of a deleted booking are simply never shown.
    `CREATE TABLE IF NOT EXISTS teacher_notes (
      booking_id  CHAR(36)    NOT NULL PRIMARY KEY,
      note        TEXT        NOT NULL,
      updated_at  DATETIME(3) NOT NULL
    ) ${TABLE}`,

    // A counter per kind of public data. Phones poll /api/live and refetch
    // only what changed.
    `CREATE TABLE IF NOT EXISTS live_versions (
      topic    VARCHAR(16) NOT NULL PRIMARY KEY,
      version  BIGINT      NOT NULL DEFAULT 0
    ) ${TABLE}`,
    `INSERT IGNORE INTO live_versions (topic, version) VALUES ('slots', 0), ('teachers', 0), ('settings', 0)`,
  ],

  // 2 — a break (Jakarta wall time; both NULL = no break). Since 3: SMP–SMA's.
  [addColumn('settings', 'break_start', 'TIME NULL'), addColumn('settings', 'break_end', 'TIME NULL')],

  // 3 — SD's own break
  [addColumn('settings', 'sd_break_start', 'TIME NULL'), addColumn('settings', 'sd_break_end', 'TIME NULL')],

  // 4 — each level's transition pause: minutes between one slot's end and the next one's start
  [addColumn('settings', 'pause_minutes', 'SMALLINT NOT NULL DEFAULT 0'), addColumn('settings', 'sd_pause_minutes', 'SMALLINT NOT NULL DEFAULT 0')],

  // 5 — SMP–SMA's optional second day (SD runs on event_date only)
  [addColumn('settings', 'smp_second_date', 'DATE NULL')],

  // 6 — SMP–SMA homeroom teachers' own timetable (Student Led Conference); NULL = like the others
  [addColumn('settings', 'slc_start', "TIME NULL DEFAULT '08:00:00'"), addColumn('settings', 'slc_minutes', 'SMALLINT NULL DEFAULT 15')],

  // 7 — SD gets its own booking switch (booking_open stays SMP–SMA's); starts as the old switch was
  [
    async (pool) => {
      const found = await one(
        pool,
        "SELECT 1 AS x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'settings' AND COLUMN_NAME = 'sd_booking_open'",
      );
      if (found) return;
      await pool.query('ALTER TABLE settings ADD COLUMN sd_booking_open TINYINT(1) NOT NULL DEFAULT 1');
      await pool.query('UPDATE settings SET sd_booking_open = booking_open');
    },
  ],

  // 8 — which SMP–SMA day(s) have the break: 'both' | 'event' (event_date) | 'second' (smp_second_date)
  [addColumn('settings', 'break_days', "VARCHAR(8) NOT NULL DEFAULT 'both'")],

  // 9 — each level's event days, each with its own times. Filled once from the
  // settings row (whose old day columns stay, unused, so nothing is lost).
  [
    `CREATE TABLE IF NOT EXISTS event_days (
      id             CHAR(36)    NOT NULL PRIMARY KEY,
      level          VARCHAR(8)  NOT NULL,
      date           DATE        NOT NULL,
      day_start      TIME        NOT NULL,
      day_end        TIME        NOT NULL,
      slot_minutes   SMALLINT    NOT NULL,
      pause_minutes  SMALLINT    NOT NULL DEFAULT 0,
      break_start    TIME        NULL,
      break_end      TIME        NULL,
      UNIQUE KEY event_days_level_date_key (level, date)
    ) ${TABLE}`,
    (pool) => fillEventDays(pool).then(() => undefined),
  ],

  // 10 — event days a teacher is off (comma-separated event_days ids; NULL = none)
  [addColumn('teachers', 'off_days', 'TEXT NULL')],

  // 11 — school emails that may sign in as a teacher through Synapse
  [
    `CREATE TABLE IF NOT EXISTS teacher_emails (
      email       VARCHAR(190) NOT NULL,
      teacher_id  CHAR(36)     NOT NULL,
      PRIMARY KEY (email, teacher_id),
      CONSTRAINT teacher_emails_fk FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ${TABLE}`,
  ],

  // 12 — admins added on the Admin page (on top of the ones in SYNAPSE_ADMIN_EMAILS)
  [`CREATE TABLE IF NOT EXISTS admin_emails (email VARCHAR(190) NOT NULL PRIMARY KEY) ${TABLE}`],
];

type OldSettings = {
  event_date: string; smp_second_date: string | null; break_days: string | null;
  day_start: string; day_end: string; slot_minutes: number; pause_minutes: number; break_start: string | null; break_end: string | null;
  sd_day_start: string; sd_day_end: string; sd_slot_minutes: number; sd_pause_minutes: number; sd_break_start: string | null; sd_break_end: string | null;
};

/**
 * Migration 9's copy: today's settings row → event_days, only while the table
 * is empty (safe to run again). SMP–SMA gets its event date and second day,
 * the break only on the day(s) break_days says; SD gets the event date.
 */
export async function fillEventDays(pool: Pool): Promise<number> {
  if (await one(pool, 'SELECT 1 AS x FROM event_days LIMIT 1')) return 0;
  const s = await one<OldSettings>(pool, 'SELECT * FROM settings WHERE id = 1');
  if (!s) return 0;
  const second = s.smp_second_date && s.smp_second_date !== s.event_date ? s.smp_second_date : null;
  const smpBreakOn = (date: string) =>
    !second || !s.break_days || s.break_days === 'both' || date === (s.break_days === 'second' ? second : s.event_date);
  const smp = [s.event_date, ...(second ? [second] : [])].map((date) => [
    'smp_sma', date, s.day_start, s.day_end, s.slot_minutes, s.pause_minutes ?? 0,
    smpBreakOn(date) ? s.break_start : null, smpBreakOn(date) ? s.break_end : null,
  ]);
  const sd = [['sd', s.event_date, s.sd_day_start, s.sd_day_end, s.sd_slot_minutes, s.sd_pause_minutes ?? 0, s.sd_break_start, s.sd_break_end]];
  // One statement, so a failure can't leave half the days (and the empty-table check would then skip the rest).
  const all = [...smp, ...sd];
  await pool.query(
    `INSERT INTO event_days (id, level, date, day_start, day_end, slot_minutes, pause_minutes, break_start, break_end) VALUES ${all.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    all.flatMap((row) => [randomUUID(), ...row]),
  );
  return all.length;
}

/** Creates/updates the tables. Returns how many migrations were applied. */
export async function applySchema(pool: Pool): Promise<number> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INT         NOT NULL PRIMARY KEY,
    applied_at  DATETIME(3) NOT NULL
  ) ${TABLE}`);
  const done = new Set((await rows<{ version: number }>(pool, 'SELECT version FROM schema_migrations')).map((r) => r.version));
  let applied = 0;
  for (const [i, statements] of MIGRATIONS.entries()) {
    const version = i + 1;
    if (done.has(version)) continue;
    // MySQL can't roll back CREATE/ALTER, so every statement must be safe to re-run.
    for (const step of statements) await (typeof step === 'string' ? pool.query(step) : step(pool));
    await pool.query('INSERT IGNORE INTO schema_migrations (version, applied_at) VALUES (?, UTC_TIMESTAMP(3))', [version]);
    applied++;
  }
  return applied;
}

/**
 * Adds each level's starting teacher list from src/data/seedTeachers.ts, but
 * only if that level has no teachers yet. Returns how many were added.
 */
export async function seedTeachers(pool: Pool): Promise<number> {
  let added = 0;
  for (const level of ['smp_sma', 'sd'] as const) {
    const has = await one(pool, 'SELECT 1 FROM teachers WHERE level = ? LIMIT 1', [level]);
    if (has) continue;
    for (const t of parseSeed().filter((x) => x.level === level)) {
      await pool.query(
        `INSERT INTO teachers (id, name, level, subject, grades, role, homeroom_class, is_leadership, room, available, sort_order, slot_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [
          randomUUID(), t.name, level, t.subject, t.grades.join(','), t.role, t.homeroomClass,
          t.isLeadership ? 1 : 0, t.room, t.available ? 1 : 0, t.sortOrder, t.slotCount,
        ],
      );
      added++;
    }
  }
  if (added) await pool.query(`UPDATE live_versions SET version = version + 1 WHERE topic = 'teachers'`);
  return added;
}
