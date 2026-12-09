/**
 * MySQL / MariaDB connection pool and the transaction helper every write uses.
 *
 * Works on MySQL 8.0+ and MariaDB 10.3+ (the cPanel server runs one of them).
 * Every connection is put in strict mode and UTC, so nothing is silently
 * truncated and DATETIME columns always mean UTC.
 */
import mysql from 'mysql2/promise';
import { createHash } from 'node:crypto';

export type Pool = mysql.Pool;
export type Conn = mysql.PoolConnection;
export type Row = Record<string, unknown>;

export type DbConfig = { host: string; port: number; user: string; password: string; database: string };

/** Reads DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (or DATABASE_URL=mysql://user:pass@host:port/db). */
export function dbConfigFromEnv(env = process.env): DbConfig {
  if (env.DATABASE_URL) {
    const u = new URL(env.DATABASE_URL);
    return {
      host: u.hostname,
      port: Number(u.port || 3306),
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      database: decodeURIComponent(u.pathname.slice(1)),
    };
  }
  const missing = ['DB_USER', 'DB_NAME'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing ${missing.join(', ')} (set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME).`);
  return {
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER!,
    password: env.DB_PASSWORD ?? '',
    database: env.DB_NAME!,
  };
}

export function createPool(cfg: DbConfig, connectionLimit = 10): Pool {
  const pool = mysql.createPool({
    ...cfg,
    connectionLimit,
    waitForConnections: true,
    dateStrings: true, // DATE/TIME/DATETIME come back as plain strings; we convert ourselves
    timezone: 'Z',
    charset: 'utf8mb4_unicode_ci',
    supportBigNumbers: true,
  });
  pool.on('connection', (c) => {
    // The callback API is what the 'connection' event hands out.
    const raw = c as unknown as { query: (sql: string) => void };
    raw.query(`SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'`);
    raw.query(`SET SESSION time_zone = '+00:00'`);
  });
  return pool;
}

export async function rows<T = Row>(db: Pool | Conn, sql: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await db.query(sql, params);
  return r as T[];
}

export async function one<T = Row>(db: Pool | Conn, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, sql, params))[0];
}

/** Rows matched (not just changed) by an UPDATE/DELETE: mysql2 sets FOUND_ROWS by default. */
export async function exec(db: Pool | Conn, sql: string, params: unknown[] = []): Promise<number> {
  const [r] = await db.query(sql, params);
  return (r as mysql.ResultSetHeader).affectedRows;
}

/**
 * Per-phone lock name. GET_LOCK names are shared by every database on the
 * server (shared hosting!), so the name includes this database's name; it is
 * hashed to stay under the 64-character limit.
 */
export const parentLockName = (database: string, phone: string) =>
  'ptc' + createHash('md5').update(`${database}:parent:${phone}`).digest('hex');

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * Runs fn in a READ COMMITTED transaction and commits. Optionally holds a
 * named lock (GET_LOCK) from before the transaction starts until after it
 * commits, so two transactions with the same lock run one after the other and
 * the second sees what the first committed. Deadlocks are retried.
 */
export async function tx<T>(pool: Pool, fn: (c: Conn) => Promise<T>, lock?: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.getConnection();
    let locked = false;
    try {
      if (lock) {
        const r = await one<{ ok: number | null }>(c, 'SELECT GET_LOCK(?, 20) AS ok', [lock]);
        if (r?.ok !== 1) throw new Error('Could not get lock ' + lock);
        locked = true;
      }
      await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await c.query('START TRANSACTION');
      try {
        const out = await fn(c);
        await c.query('COMMIT');
        return out;
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw e;
      }
    } catch (e) {
      if (attempt < 4 && RETRYABLE.has((e as { code?: string }).code ?? '')) continue;
      throw e;
    } finally {
      if (locked) await c.query('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
      c.release();
    }
  }
}

/** Name of the unique key a duplicate-entry error hit, e.g. "bookings_teacher_slot_key". */
export function duplicateKey(e: unknown): string | null {
  const err = e as { code?: string; sqlMessage?: string };
  if (err?.code !== 'ER_DUP_ENTRY') return null;
  const m = /for key '(?:[^'.]*\.)?([^']+)'/.exec(err.sqlMessage ?? '');
  return m?.[1] ?? 'unknown';
}
