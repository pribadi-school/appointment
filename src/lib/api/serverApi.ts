/**
 * Real backend: the Node.js API in server/ (MySQL on the school's cPanel).
 * Every call is a JSON request to `${base}/<name>`; see server/http.ts.
 *
 * Live updates: the server keeps a change counter per kind of public data.
 * While the page is visible we ask for the counters every few seconds and
 * report which ones moved; live.tsx then refetches only that data.
 */
import { AppError, type Booking, type BusySlot, type PublicSlot, type Settings, type Teacher } from '../types';
import type { Api, LiveTopic } from './api';

const POLL_MS = 4000;
const TOPICS: LiveTopic[] = ['slots', 'teachers', 'settings'];

export function createServerApi(base: string): Api {
  const root = base.replace(/\/+$/, '');

  async function request<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${root}/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
    } catch {
      throw new AppError('NETWORK');
    }
    let json: { data?: T; error?: string };
    try {
      json = await res.json();
    } catch {
      // An HTML error page from the host (e.g. 502/503 while the app restarts).
      throw new AppError(res.status >= 500 ? 'NETWORK' : 'UNKNOWN');
    }
    if (!res.ok || json.error) throw new AppError(json.error ?? 'UNKNOWN');
    return json.data as T;
  }

  const get = <T>(path: string) => request<T>(path);
  const post = <T = void>(name: string, args: Record<string, unknown> = {}) => request<T>(name, args);

  return {
    mode: 'server',

    getSettings: () => get<Settings>('settings'),
    getTeachers: () => get<Teacher[]>('teachers'),
    getSlots: () => get<PublicSlot[]>('slots'),
    nowBoard: () => get<Booking[]>('now-board'),

    subscribe(onChange, onConnection) {
      let last: Record<string, number> | null = null;
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let connected: boolean | null = null;
      const setConnected = (v: boolean) => {
        if (v !== connected) onConnection((connected = v));
      };

      const poll = async () => {
        clearTimeout(timer);
        if (stopped) return;
        if (document.visibilityState === 'visible') {
          try {
            const v = await get<Record<string, number>>('live');
            if (stopped) return;
            if (last) for (const t of TOPICS) if (v[t] !== last[t]) onChange(t);
            last = v;
            setConnected(true);
          } catch {
            setConnected(false);
          }
        }
        if (!stopped) timer = setTimeout(poll, POLL_MS);
      };
      const onVisible = () => document.visibilityState === 'visible' && poll();
      document.addEventListener('visibilitychange', onVisible);
      poll();
      return () => {
        stopped = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', onVisible);
      };
    },

    book: (i) => post('book', { ...i }),
    busySlots: (phone, childName) => post<BusySlot[]>('busySlots', { phone, childName }),
    parentBookings: (phone, childName) => post<Booking[]>('parentBookings', { phone, childName }),
    parentCancel: (bookingId, phone, childName) => post('parentCancel', { bookingId, phone, childName }),

    teacherLogin: (teacherId, pin) => post('teacherLogin', { teacherId, pin }),
    teacherSchedule: (token) => post<Booking[]>('teacherSchedule', { token }),
    teacherSetStatus: (token, bookingId, status) => post('teacherSetStatus', { token, bookingId, status }),
    teacherBook: (token, i) => post('teacherBook', { ...i, token }),
    teacherNotes: (token) => post<Record<string, string>>('teacherNotes', { token }),
    teacherSetNote: (token, bookingId, note) => post('teacherSetNote', { token, bookingId, note }),
    logout: (token) => post('logout', { token }),

    adminLogin: (password) => post('adminLogin', { password }),
    adminBookings: (token) => post<Booking[]>('adminBookings', { token }),
    adminNotes: (token) => post<Record<string, string>>('adminNotes', { token }),
    adminAccounts: (token) => post<{ email: string; fixed: boolean }[]>('adminAccounts', { token }),
    adminAddAccount: (token, email) => post('adminAddAccount', { token, email }),
    adminRemoveAccount: (token, email) => post('adminRemoveAccount', { token, email }),
    adminTeacherEmails: (token) => post<Record<string, string>>('adminTeacherEmails', { token }),
    adminBook: (token, i) => post('adminBook', { ...i, token }),
    adminMove: (token, bookingId, teacherId, slotStart) => post('adminMove', { token, bookingId, teacherId, slotStart }),
    adminCancel: (token, bookingId) => post('adminCancel', { token, bookingId }),
    adminSetStatus: (token, bookingId, status) => post('adminSetStatus', { token, bookingId, status }),
    adminBlock: (token, teacherId, slotStart, note) => post('adminBlock', { token, teacherId, slotStart, note }),
    adminSaveTeacher: (token, teacher) => post<string>('adminSaveTeacher', { token, teacher }),
    adminSetRoomForSubject: (token, subject, room) => post<number>('adminSetRoomForSubject', { token, subject, room }),
    adminDeleteTeacher: (token, teacherId) => post('adminDeleteTeacher', { token, teacherId }),
    adminSaveLevel: (token, level, input) => post('adminSaveLevel', { token, level, input }),
    adminMaintenance: (token, _password, action) => post<number>('adminMaintenance', { token, action }),
    adminSetTeacherPin: (token, password, pin) => post('adminSetTeacherPin', { token, password, pin }),
  };
}
