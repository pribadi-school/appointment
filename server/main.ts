/**
 * Entry point of the API server. On cPanel this file is built into
 * api/app.cjs (see vite.server.config.ts) and started by "Setup Node.js App".
 *
 *   node app.cjs                     serve the API (creates/updates tables first)
 *   node app.cjs setup               tables + starting teacher list (only if empty)
 *                                    + admin password (ADMIN_PASSWORD) + teacher
 *                                    PIN (TEACHER_PIN, only if none is set yet)
 *   node app.cjs admin-password      only (re)set the admin password
 *   node app.cjs teacher-pin         only (re)set the teacher PIN; signs teachers out
 *   node app.cjs teacher-emails <file.json>
 *                                    link school emails to teachers, for
 *                                    signing in with a school account
 *   node app.cjs import <file.json> [--replace]
 *                                    load data exported from Supabase
 *                                    (npm run db:export-supabase)
 *
 * Settings come from environment variables (cPanel → Setup Node.js App →
 * Environment variables) or a .env file next to this file / in the current
 * folder: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, ADMIN_PASSWORD,
 * TEACHER_PIN. Locally, `npm run dev:api` runs this file directly.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createPool, dbConfigFromEnv, type Pool } from './db.ts';
import { importData } from './importData.ts';
import { createHandler } from './http.ts';
import { createBackend } from './logic.ts';
import { applySchema, seedTeachers } from './schema.ts';
import { createSynapse, synapseConfigFromEnv } from './synapse.ts';

/** Minimal .env reader (KEY=value lines; never overrides real environment variables). */
function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

const log = (msg: string, e?: unknown) => console.error(`[${new Date().toISOString()}] ${msg}`, e ?? '');

async function serve(pool: Pool, database: string) {
  const applied = await applySchema(pool);
  if (applied) console.log(`Database: applied ${applied} migration(s).`);
  const backend = createBackend(pool, database, Date.now, synapseConfigFromEnv()?.adminEmails);
  const handler = createHandler(backend, log);
  const synapse = createSynapse(synapseConfigFromEnv(), backend, log);
  const server = createServer((req, res) => void synapse(req, res).then(async (done) => { if (!done) await handler(req, res); }));
  const port = Number(process.env.PORT || 3001);
  // Passenger (cPanel) passes its own PORT / socket; locally this is 3001.
  server.listen(port, () => console.log(`API listening on ${port}`));
  const stop = () => server.close(() => pool.end().finally(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

async function setup(pool: Pool, database: string, what: string) {
  const b = createBackend(pool, database);
  const password = process.env.ADMIN_PASSWORD ?? '';
  const pin = process.env.TEACHER_PIN?.trim() ?? '';
  if (pin && !/^[0-9]{4,10}$/.test(pin)) throw new Error('TEACHER_PIN must be 4 to 10 digits.');

  if (what === 'teacher-pin') {
    if (!pin) throw new Error('Set TEACHER_PIN (4 to 10 digits) first.');
    await b.setTeacherPin(pin);
    console.log('Teacher PIN changed. Every teacher has been signed out.');
    return;
  }
  if (password.length < 8 || password.startsWith('change-me'))
    throw new Error('Set ADMIN_PASSWORD to a password of at least 8 characters.');
  if (what === 'setup') {
    console.log(`Tables: ${(await applySchema(pool)) ? 'created/updated' : 'already up to date'}.`);
    const added = await seedTeachers(pool);
    console.log(added ? `Added ${added} teachers from the starting list.` : 'Teachers already exist (kept).');
    if (await b.hasSecret('teacher_pin')) console.log('Teacher PIN already set (kept). To change it: Admin page, or the teacher-pin command.');
    else if (pin) {
      await b.setTeacherPin(pin);
      console.log('Teacher PIN set.');
    } else console.log('No teacher PIN yet: teachers cannot sign in until you set TEACHER_PIN and run the teacher-pin command.');
  }
  await b.setAdminPassword(password);
  console.log('Admin password set.');
}

async function main() {
  const here = process.argv[1] ? dirname(resolve(process.argv[1])) : process.cwd();
  loadEnvFile(join(process.cwd(), '.env'));
  loadEnvFile(join(here, '.env'));

  const [cmd = 'serve', ...rest] = process.argv.slice(2);
  const cfg = dbConfigFromEnv();
  const pool = createPool(cfg);
  if (cmd === 'serve') return serve(pool, cfg.database);
  try {
    if (cmd === 'setup' || cmd === 'admin-password' || cmd === 'teacher-pin') await setup(pool, cfg.database, cmd);
    else if (cmd === 'import') {
      const file = rest.find((a) => !a.startsWith('--'));
      if (!file) throw new Error('Usage: import <file.json> [--replace]');
      const r = await importData(pool, JSON.parse(readFileSync(resolve(file), 'utf8')), rest.includes('--replace'));
      console.log(`Imported settings, ${r.teachers} teachers, ${r.bookings} bookings, ${r.notes} notes and ${r.secrets} secrets.`);
    } else if (cmd === 'teacher-emails') {
      const file = rest[0];
      if (!file) throw new Error('Usage: teacher-emails <file.json>  ([{"name": "…", "email": "…"}])');
      await applySchema(pool);
      const r = await createBackend(pool, cfg.database).linkTeacherEmails(JSON.parse(readFileSync(resolve(file), 'utf8')));
      console.log(`Linked ${r.linked} names. No email found for: ${r.unmatched.join(', ') || 'nobody'}.`);
    } else throw new Error(`Unknown command "${cmd}". Use: serve, setup, admin-password, teacher-pin, teacher-emails, import.`);
    console.log('Done ✔');
  } catch (e) {
    console.error('Failed:', (e as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  log('Could not start:', e);
  process.exit(1);
});
