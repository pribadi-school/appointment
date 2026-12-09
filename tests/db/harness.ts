/**
 * Starts a throw-away MySQL-compatible server (MariaDB or MySQL from this
 * computer's PATH, e.g. `brew install mariadb`), applies the schema and the
 * starting teacher list TWICE (re-running must be harmless), and serves the
 * real HTTP API on a random port. Tests call it through the same client the
 * browser uses (src/lib/api/serverApi.ts).
 *
 * To use an existing server instead, set TEST_DATABASE_URL=mysql://root:pw@127.0.0.1:3306
 * (a fresh database is created on it for each test file and dropped after).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import mysql from 'mysql2/promise';
import { createPool, type DbConfig, type Pool } from '../../server/db.ts';
import { createHandler } from '../../server/http.ts';
import { createBackend, type Backend } from '../../server/logic.ts';
import { applySchema, seedTeachers } from '../../server/schema.ts';
import { createServerApi } from '../../src/lib/api/serverApi.ts';
import type { Api } from '../../src/lib/api/api.ts';

export type Harness = {
  /** The app's database, as the server sees it. */
  pool: Pool;
  database: string;
  backend: Backend;
  /** The browser's client, talking HTTP to the real server. */
  api: Api;
  url: string;
  /** A separate raw connection, e.g. to hold a transaction open. */
  connect: () => Promise<mysql.Connection>;
  stop: () => Promise<void>;
};

const which = (names: string[]) => {
  for (const n of names) {
    try {
      return execFileSync('which', [n], { encoding: 'utf8' }).trim();
    } catch {
      /* try the next one */
    }
  }
  return null;
};

async function waitFor(cfg: Omit<DbConfig, 'database'>, proc: ChildProcess) {
  const until = Date.now() + 60_000;
  for (;;) {
    if (proc.exitCode !== null) throw new Error('The test database server exited during startup.');
    try {
      const c = await mysql.createConnection(cfg);
      await c.end();
      return;
    } catch (e) {
      if (Date.now() > until) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/** Start a private database server in a temp folder. */
async function startLocalServer(): Promise<{ cfg: Omit<DbConfig, 'database'>; stop: () => Promise<void> }> {
  const daemon = which(['mariadbd', 'mysqld']);
  if (!daemon) throw new Error('No MariaDB/MySQL found. Install one (brew install mariadb) or set TEST_DATABASE_URL.');
  const dir = mkdtempSync(join(tmpdir(), 'ptc-my-'));
  const data = join(dir, 'data');
  const port = 33000 + Math.floor(Math.random() * 2000);
  const isMaria = /mariadb/i.test(execFileSync(daemon, ['--version'], { encoding: 'utf8' }));
  if (isMaria) {
    const install = which(['mariadb-install-db', 'mysql_install_db'])!;
    execFileSync(install, ['--no-defaults', `--datadir=${data}`, `--user=${userInfo().username}`, '--auth-root-authentication-method=normal'], {
      stdio: 'ignore',
    });
  } else {
    execFileSync(daemon, ['--no-defaults', '--initialize-insecure', `--datadir=${data}`], { stdio: 'ignore' });
  }
  const proc = spawn(
    daemon,
    [
      '--no-defaults', `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1',
      `--socket=${join(dir, 's')}`, `--pid-file=${join(dir, 'pid')}`, '--innodb-buffer-pool-size=32M',
      ...(isMaria ? [] : ['--mysqlx=OFF']),
    ],
    { stdio: 'ignore' },
  );
  const cfg = { host: '127.0.0.1', port, user: 'root', password: '' };
  await waitFor(cfg, proc);
  return {
    cfg,
    stop: async () => {
      const exited = new Promise((r) => proc.once('exit', r));
      proc.kill('SIGTERM');
      await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function startDatabase(): Promise<Harness> {
  const external = process.env.TEST_DATABASE_URL;
  const srv = external
    ? (() => {
        const u = new URL(external);
        const cfg = { host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
        return { cfg, stop: async () => {} };
      })()
    : await startLocalServer();

  const database = `ptc_test_${Math.random().toString(36).slice(2, 10)}`;
  const admin = await mysql.createConnection(srv.cfg);
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.end();

  const cfg = { ...srv.cfg, database };
  const pool = createPool(cfg, 30);
  await applySchema(pool);
  await seedTeachers(pool);
  // Running setup twice must be harmless.
  await applySchema(pool);
  await seedTeachers(pool);

  const backend = createBackend(pool, database);
  const server: Server = createServer(createHandler(backend, () => {}));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  return {
    pool,
    database,
    backend,
    api: createServerApi(url),
    url,
    connect: async () => {
      const c = await mysql.createConnection({ ...cfg, dateStrings: true, timezone: 'Z' });
      await c.query(`SET SESSION time_zone = '+00:00'`);
      return c;
    },
    stop: async () => {
      await new Promise((r) => server.close(r));
      await pool.end();
      if (external) {
        const c = await mysql.createConnection(srv.cfg);
        await c.query(`DROP DATABASE \`${database}\``);
        await c.end();
      }
      await srv.stop();
    },
  };
}
