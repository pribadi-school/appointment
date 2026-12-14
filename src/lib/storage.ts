/**
 * Small wrapper around localStorage that never throws (private browsing,
 * blocked storage) — the app keeps working, it just won't remember things.
 */
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — ignore */
  }
}

export const KEYS = {
  lang: 'ptc.lang',
  parent: 'ptc.parent',
  parentDay: 'ptc.parentDay', // SMP–SMA: the day the parent chose ("2026-12-18")
  teacherSession: 'ptc.teacherSession',
  lastTeacher: 'ptc.lastTeacher',
  /** Old phone-only teacher notes (uploaded to the server once, then removed). */
  teacherNotes: 'ptc.teacherNotes',
  adminSession: 'ptc.adminSession',
  demoDb: 'ptc.demo.v6', // v6: event days per level; v5: own slot counts (v4: SD rooms 'Grade N', v3: 17 Oct, v2: SD)
} as const;
