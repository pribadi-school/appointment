/**
 * One-time move from Supabase: reads everything from the old Supabase
 * database and writes supabase-export.json, ready for the new server's
 * `import` command (server/main.ts).
 *
 *   npm run db:export-supabase
 *
 * Needs SUPABASE_DB_URL in .env (Supabase → Connect → Session pooler).
 * The file contains parents' names and phone numbers: it is git-ignored;
 * upload it to the server (outside public_html), import it, then delete it
 * everywhere. Admin password and teacher PIN hashes are included, so both
 * keep working after the import.
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error('Missing SUPABASE_DB_URL in .env (Supabase → Connect → Session pooler connection string).');
  process.exit(1);
}

const OUT = 'supabase-export.json';
const utc = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS')`;
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();
  const q = async (sql: string) => (await client.query(sql)).rows;

  const [settings] = await q(`
    select to_char(event_date, 'YYYY-MM-DD') as event_date,
           to_char(day_start, 'HH24:MI') as day_start, to_char(day_end, 'HH24:MI') as day_end, slot_minutes,
           case when booking_open then 1 else 0 end as booking_open,
           to_char(sd_day_start, 'HH24:MI') as sd_day_start, to_char(sd_day_end, 'HH24:MI') as sd_day_end, sd_slot_minutes,
           ${utc('updated_at')} as updated_at
    from public.settings where id = 1`);

  const teachers = await q(`
    select id::text as id, name, level, subject, array_to_string(grades, ',') as grades, role, homeroom_class,
           case when is_leadership then 1 else 0 end as is_leadership, room,
           case when available then 1 else 0 end as available, sort_order, slot_count,
           to_char(day_start, 'HH24:MI') as day_start, slot_minutes, ${utc('created_at')} as created_at
    from public.teachers order by sort_order, name`);

  const bookings = await q(`
    select id::text as id, code, teacher_id::text as teacher_id,
           to_char(slot_start at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') as slot_start,
           kind, status, parent_name, child_name, child_class, phone, child_key, note, lang, created_by,
           ${utc('created_at')} as created_at
    from private.bookings order by slot_start`);

  const teacher_notes = await q(`select booking_id::text as booking_id, note, ${utc('updated_at')} as updated_at from private.teacher_notes`);
  const secrets = await q(`select key as name, salt, hash from private.secrets`);

  writeFileSync(OUT, JSON.stringify({ exportedAt: new Date().toISOString(), settings, teachers, bookings, teacher_notes, secrets }, null, 1));
  console.log(`Wrote ${OUT}: ${teachers.length} teachers, ${bookings.length} bookings, ${teacher_notes.length} notes, ${secrets.length} secrets.`);
  console.log('It contains parents\' names and phone numbers. Delete it once imported.');
} catch (e) {
  console.error('Export failed:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await client.end();
}
