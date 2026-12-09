/**
 * Loads data exported from the old Supabase database
 * (scripts/export-supabase.ts) into MySQL. Used by `node app.cjs import`.
 * Rows keep their ids, so bookings, notes and teachers stay linked, and the
 * hashed admin password / teacher PIN keep working (same hash format).
 */
import { tx, type Pool } from './db.ts';
import { applySchema } from './schema.ts';

type R = Record<string, unknown>;
export type ExportFile = { settings: R; teachers: R[]; bookings: R[]; teacher_notes?: R[]; secrets?: R[] };

export async function importData(pool: Pool, data: ExportFile, replace: boolean) {
  if (!data?.settings || !Array.isArray(data.teachers) || !Array.isArray(data.bookings)) throw new Error('Not an export file.');
  await applySchema(pool);
  const notes = data.teacher_notes ?? [];
  const secrets = data.secrets ?? [];
  await tx(pool, async (c) => {
    const [[{ n }]] = (await c.query('SELECT COUNT(*) AS n FROM teachers')) as unknown as [[{ n: number }]];
    if (n && !replace) throw new Error(`The database already has ${n} teachers. Add --replace to delete them (and all bookings) first.`);
    if (replace) {
      await c.query('DELETE FROM teacher_notes');
      await c.query('DELETE FROM bookings');
      await c.query('DELETE FROM sessions');
      await c.query('DELETE FROM teachers');
    }
    await c.query('UPDATE settings SET ? WHERE id = 1', [data.settings]);
    for (const t of data.teachers) await c.query('INSERT INTO teachers SET ?', [t]);
    for (const b of data.bookings) await c.query('INSERT INTO bookings SET ?', [b]);
    for (const nt of notes) await c.query('INSERT INTO teacher_notes SET ?', [nt]);
    for (const s of secrets) await c.query('INSERT INTO secrets SET ? ON DUPLICATE KEY UPDATE salt = VALUES(salt), hash = VALUES(hash)', [s]);
  });
  await pool.query('UPDATE live_versions SET version = version + 1');
  return { teachers: data.teachers.length, bookings: data.bookings.length, notes: notes.length, secrets: secrets.length };
}
