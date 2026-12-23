/**
 * The JSON API the web app talks to (src/lib/api/serverApi.ts).
 *
 *   GET  /api/settings | /api/teachers | /api/slots | /api/now-board  public data
 *   GET  /api/live      change counters; phones poll this every few seconds
 *   GET  /api/health    is the server up and can it reach the database?
 *   POST /api/<method>  every other call, body = named arguments (JSON)
 *
 * Answers: 200 {"data": …} or 4xx {"error": "SLOT_TAKEN"}. Unexpected
 * errors are logged here and reach the browser only as "UNKNOWN".
 *
 * The /api prefix is optional, so the app works whether cPanel passes the
 * full path or strips the application URL.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError, legacySettings, type BookArgs, type Backend } from './logic.ts';

type Args = Record<string, unknown>;
type Handler = (b: Backend, a: Args) => Promise<unknown>;

const bookArgs = (a: Args) => a as unknown as BookArgs;

/** Public reads. */
const GETS: Record<string, (b: Backend) => Promise<unknown>> = {
  // Old fields too, for pages opened before event days (see legacySettings).
  settings: async (b) => {
    const s = await b.getSettings();
    return { ...legacySettings(s), ...s };
  },
  teachers: (b) => b.getTeachers(),
  slots: (b) => b.getSlots(),
  'now-board': (b) => b.nowBoard(),
};

/** Every call of the Api interface (src/lib/api/api.ts), by name. */
const POSTS: Record<string, Handler> = {
  book: (b, a) => b.book(bookArgs(a)),
  busySlots: (b, a) => b.busySlots(a.phone, a.childName),
  parentBookings: (b, a) => b.parentBookings(a.phone, a.childName),
  parentCancel: (b, a) => b.parentCancel(a.bookingId, a.phone, a.childName),

  teacherLogin: (b, a) => b.teacherLogin(a.teacherId, a.pin),
  teacherSchedule: (b, a) => b.teacherSchedule(a.token),
  teacherSetStatus: (b, a) => b.teacherSetStatus(a.token, a.bookingId, a.status),
  teacherBook: (b, a) => b.teacherBook(a.token, bookArgs(a)),
  teacherNotes: (b, a) => b.teacherNotes(a.token),
  teacherSetNote: (b, a) => b.teacherSetNote(a.token, a.bookingId, a.note),
  logout: (b, a) => b.logout(a.token),

  adminLogin: (b, a) => b.adminLogin(a.password),
  adminBookings: (b, a) => b.adminBookings(a.token),
  adminNotes: (b, a) => b.adminNotes(a.token),
  adminTeacherEmails: (b, a) => b.adminTeacherEmails(a.token),
  adminBook: (b, a) => b.adminBook(a.token, bookArgs(a)),
  adminMove: (b, a) => b.adminMove(a.token, a.bookingId, a.teacherId, a.slotStart),
  adminCancel: (b, a) => b.adminCancel(a.token, a.bookingId),
  adminSetStatus: (b, a) => b.adminSetStatus(a.token, a.bookingId, a.status),
  adminBlock: (b, a) => b.adminBlock(a.token, a.teacherId, a.slotStart, a.note),
  adminSaveTeacher: (b, a) => b.adminSaveTeacher(a.token, a.teacher as never),
  adminSetRoomForSubject: (b, a) => b.adminSetRoomForSubject(a.token, a.subject, a.room),
  adminDeleteTeacher: (b, a) => b.adminDeleteTeacher(a.token, a.teacherId),
  adminSaveLevel: (b, a) => b.adminSaveLevel(a.token, a.level, a.input),
  adminMaintenance: (b, a) => b.adminMaintenance(a.token, a.password, a.action),
  adminSetTeacherPin: (b, a) => b.adminSetTeacherPin(a.token, a.password, a.pin),
};

const MAX_BODY = 64 * 1024;

function send(res: ServerResponse, status: number, body: unknown) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(json);
}

function readBody(req: IncomingMessage): Promise<Args> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ApiError('INVALID_INPUT'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const v = text ? JSON.parse(text) : {};
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
        resolve(v as Args);
      } catch {
        reject(new ApiError('INVALID_INPUT'));
      }
    });
    req.on('error', reject);
  });
}

export function createHandler(backend: Backend, log: (msg: string, e?: unknown) => void = console.error) {
  // /api/live is polled by every open phone: answer from a 1-second cache.
  let live: { at: number; value: Promise<unknown> } | null = null;
  const liveVersions = () => {
    if (!live || Date.now() - live.at > 1000) {
      live = { at: Date.now(), value: backend.liveVersions() };
      live.value.catch(() => (live = null));
    }
    return live.value;
  };

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '');
    const name = path.slice(1);
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (name === 'live') return send(res, 200, { data: await liveVersions() });
        if (name === 'health') {
          await backend.liveVersions();
          return send(res, 200, { data: { ok: true } });
        }
        const get = GETS[name];
        if (!get) return send(res, 404, { error: 'NOT_FOUND' });
        return send(res, 200, { data: await get(backend) });
      }
      if (req.method === 'POST') {
        const post = POSTS[name];
        if (!post) return send(res, 404, { error: 'NOT_FOUND' });
        // JSON only: a plain HTML form on another site can't send this.
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'INVALID_INPUT' });
        const data = await post(backend, await readBody(req));
        return send(res, 200, { data: data ?? null });
      }
      res.setHeader('Allow', 'GET, POST');
      return send(res, 405, { error: 'INVALID_INPUT' });
    } catch (e) {
      if (e instanceof ApiError) return send(res, e.code === 'SESSION_EXPIRED' ? 401 : 400, { error: e.code });
      log(`${req.method} ${req.url} failed:`, e);
      return send(res, 500, { error: 'UNKNOWN' });
    }
  };
}
