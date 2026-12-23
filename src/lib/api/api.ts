/**
 * Everything the app can ask the server. Two implementations:
 *   - serverApi.ts: the real thing (Node.js API in server/, MySQL)
 *   - demoApi.ts:     offline demo that runs in the browser, used when no
 *                     API URL (VITE_API_URL) is configured
 */
import type {
  Booking,
  BusySlot,
  Lang,
  Level,
  LevelInput,
  ParentDetails,
  PublicSlot,
  Session,
  Settings,
  Teacher,
} from '../types';

export type LiveTopic = 'slots' | 'teachers' | 'settings';

export type BookInput = ParentDetails & { teacherId: string; slotStart: number; lang: Lang };

export interface Api {
  mode: 'server' | 'demo';

  // Public data
  getSettings(): Promise<Settings>;
  getTeachers(): Promise<Teacher[]>;
  getSlots(): Promise<PublicSlot[]>;
  /** Calls onChange whenever public data changes. Returns an unsubscribe fn. */
  subscribe(onChange: (topic: LiveTopic) => void, onConnection: (live: boolean) => void): () => void;

  /** Live dashboard: bookings around now, code/teacher/time/status/class/child's name only. */
  nowBoard(): Promise<Booking[]>;

  // Parents
  book(input: BookInput): Promise<{ id: string; code: string }>;
  busySlots(phone: string, childName: string): Promise<BusySlot[]>;
  parentBookings(phone: string, childName: string): Promise<Booking[]>;
  parentCancel(bookingId: string, phone: string, childName: string): Promise<void>;

  // Teachers
  /** Name + the PIN shared by all teachers. */
  teacherLogin(teacherId: string, pin: string): Promise<Session>;
  teacherSchedule(token: string): Promise<Booking[]>;
  /** Book one of your own free times for a parent (teacherId is ignored: it is you). */
  teacherBook(token: string, input: BookInput): Promise<{ id: string; code: string }>;
  teacherSetStatus(token: string, bookingId: string, status: Booking['status']): Promise<void>;
  /** The teacher's private notes: { bookingId: note } for their own consultations. */
  teacherNotes(token: string): Promise<Record<string, string>>;
  /** Save a note on one of your own consultations; empty text clears it. */
  teacherSetNote(token: string, bookingId: string, note: string): Promise<void>;
  logout(token: string): Promise<void>;

  // Admin
  adminLogin(password: string): Promise<Session>;
  adminBookings(token: string): Promise<Booking[]>;
  /** Every teacher's notes: { bookingId: note }. */
  adminNotes(token: string): Promise<Record<string, string>>;
  /** School emails that may open the admin page. `fixed` ones are set on the server. */
  adminAccounts(token: string): Promise<{ email: string; fixed: boolean }[]>;
  adminAddAccount(token: string, email: string): Promise<void>;
  adminRemoveAccount(token: string, email: string): Promise<void>;
  /** School email of each teacher who has one: { teacherId: email }. */
  adminTeacherEmails(token: string): Promise<Record<string, string>>;
  adminBook(token: string, input: BookInput): Promise<{ id: string; code: string }>;
  adminMove(token: string, bookingId: string, teacherId: string, slotStart: number): Promise<void>;
  adminCancel(token: string, bookingId: string): Promise<void>;
  adminSetStatus(token: string, bookingId: string, status: Booking['status']): Promise<void>;
  adminBlock(token: string, teacherId: string, slotStart: number, note: string): Promise<void>;
  adminSaveTeacher(token: string, teacher: Partial<Teacher> & { name: string; email?: string }): Promise<string>;
  adminSetRoomForSubject(token: string, subject: string | null, room: string): Promise<number>;
  adminDeleteTeacher(token: string, teacherId: string): Promise<void>;
  /** Save one level from Event settings (booking switch, days, SLC times). Bookings move with a day's date. */
  adminSaveLevel(token: string, level: Level, input: LevelInput): Promise<void>;
  /** Needs the admin password again. Returns how many sessions/bookings were removed. */
  adminMaintenance(token: string, password: string, action: MaintenanceAction): Promise<number>;
  /** Needs the admin password again. Signs every teacher out. */
  adminSetTeacherPin(token: string, password: string, pin: string): Promise<void>;
}

export type MaintenanceAction = 'sign_out_teachers' | 'sign_out_all' | 'clear_bookings';
