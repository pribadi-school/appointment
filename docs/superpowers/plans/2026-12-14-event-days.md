# Event days per level — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each level (SD, SMP–SMA) has a list of event days with their own times, edited from a per-level Event settings tab, with all live data kept.

**Architecture:** A new `event_days` table (migration 9, filled from today's settings row) replaces the per-level time columns as the source of the day grid. `Settings` carries `days: EventDay[]`; the server stops duplicating grid logic and checks slots with the shared helpers in `src/lib/time.ts` (as demo mode already does). One admin call per level, `adminSaveLevel`, replaces `adminSaveSettings`.

**Tech Stack:** React 19 + Vite + TS, Tailwind v4, Node `node:http` + mysql2, MySQL 8 / MariaDB 10.3, Vitest (test:db), Playwright (test:e2e).

**Spec:** `docs/superpowers/specs/2026-12-14-event-days-design.md`

## Global Constraints

- No live booking, teacher or settings row changed by the migration; old settings columns stay (unused).
- Portable SQL (MySQL 8 + MariaDB 10.3): `LOCK IN SHARE MODE`, no `FOR SHARE`, no CHECK reliance; each migration statement safe to re-run.
- Every API call in all four: `server/logic.ts`, `server/http.ts`, `serverApi.ts`, `demoApi.ts`.
- Public endpoints never return parent names or phones.
- All UI text in `src/lib/i18n.tsx` in English and Bahasa Indonesia; colours from `@theme` tokens; `action` for interactive blue; status never colour-only; works at 360px.
- Times Asia/Jakarta, shown `09.10`.

## Review Focus

1. Live data after migration: every existing booking still on its teacher's grid, and each teacher's slot list identical to before (incl. break on one day only) — checked by Task 6's comparison against a copy of the live settings/teachers/bookings.
2. SD and SMP–SMA on the same date: changing one level's day date moves only that level's bookings — Task 2 test.
3. A day whose slot length differs from another day: parent overlap / walking-time uses the booking's own day length — Task 1 test (`teacherMinutes` with a time) and Task 2 test.
4. Removing a level's last day, or two days on one date — refused (`INVALID_INPUT`) — Task 2 test.
5. Teacher signed in on an old tab while settings change shape — pages read only `days`; no reference to removed fields survives (`npm run build` type-check is the proof).

---

### Task 1: Shared types and per-day time helpers

**Files:** Modify `src/lib/types.ts`, `src/lib/time.ts`; Test: `tests/db/booking.test.ts` (pure `describe('event days (helpers)')` block).

**Interfaces — Produces:**
- `type EventDay = { id: string; level: Level; date: string; dayStart: string; dayEnd: string; slotMinutes: number; pauseMinutes: number; breakStart: string | null; breakEnd: string | null }`
- `type Settings = { bookingOpen: boolean; sdBookingOpen: boolean; slcStart: string | null; slcMinutes: number | null; days: EventDay[] }` (all old time/date fields and `BreakDays` removed)
- `type DayInput = Omit<EventDay, 'id' | 'level'> & { id?: string }`; `type LevelInput = { bookingOpen: boolean; days: DayInput[]; slcStart?: string | null; slcMinutes?: number | null }`
- `levelDays(s, level): EventDay[]` (date order) · `levelDates(s, level): string[]` · `eventDates(s): string[]` (all levels, unique, sorted)
- `Schedule` loses `dates`/`breakDates`; `scheduleFor(s, level, date?)` and `teacherSchedule(s, t, date?)` give one day (default: the level's first day)
- `teacherSlots(s, t): number[]` — every slot start on every day of the teacher's level
- `teacherMinutes(s, t, at?: number)` — slot length on the day of `at` (default first day)
- `onDay(s, date)` = `{ ...s, days: s.days.filter(d => d.date === date) }`
- `levelGrid(s, level, teachers)` uses every day of the level that remains in `s`

- [ ] Step 1: tests — `teacherSlots` over two SMP days with different start/length/break gives each day's own starts; `teacherMinutes(s, t, at(day2))` returns day 2's length; a teacher's own `dayStart`/`slotMinutes`/`slotCount` and SLC times apply on every day; `onDay` keeps one day; `levelDates` sorted.
- [ ] Step 2: run `npx vitest run tests/db/booking.test.ts -t "event days"` → fails (exports missing).
- [ ] Step 3: implement; `slotMinuteList`, `breakMinutes`, `breakOf`, `fmt*` unchanged.
- [ ] Step 4: same command passes. (Callers are fixed in Tasks 2–5; build is red until Task 4.)

### Task 2: Server — migration 9, settings from days, adminSaveLevel

**Files:** Modify `server/schema.ts`, `server/logic.ts`, `server/http.ts`; Test `tests/db/booking.test.ts`.

**Interfaces — Consumes:** Task 1. **Produces:** backend `adminSaveLevel(token, level: Level, input: LevelInput): Promise<void>`; route `adminSaveLevel` with body `{ token, level, input }`; `adminSaveSettings` removed.

- Migration 9: `CREATE TABLE IF NOT EXISTS event_days (id CHAR(36) PK, level VARCHAR(8) NOT NULL, date DATE NOT NULL, day_start TIME NOT NULL, day_end TIME NOT NULL, slot_minutes SMALLINT NOT NULL, pause_minutes SMALLINT NOT NULL DEFAULT 0, break_start TIME NULL, break_end TIME NULL, UNIQUE KEY event_days_level_date_key (level, date))`; then, only if the table is empty, insert from `settings` id 1: SMP–SMA `event_date` and (if set and different) `smp_second_date` with `day_start, day_end, slot_minutes, pause_minutes` and the break only where `break_days` allows (`both` → both; `event` → event_date; `second` → smp_second_date); SD `event_date` with `sd_*`. Ids `UUID()`.
- `loadSettings(c, lock)`: settings row (with `lock`) + `SELECT * FROM event_days` → `Settings`. Replaces every `settingsRow` use; `teacherSlotOk(s: Settings, t: Grid, ms)` = `teacherSlots(s, ownOf(t)).includes(ms)`; `teacherMinutes(s, ownOf(t), slotMs)` everywhere a length is needed (incl. `checkParentClash` held bookings at their own start).
- `adminSaveLevel`: validate `level`; `days` 1+; each day: date `DATE_RE` + real date, times `TIME_RE`, start < end, length 5–60 int, pause 0–30 int, break pair rule (both empty, or 5-min steps and start < end); dates unique; `bookingOpen` boolean; for `smp_sma` SLC pair rule as today (ignored for `sd`). In `tx`: settings row `FOR UPDATE`; old days of the level; for each input day with an id whose date changed, move that level's bookings (JOIN teachers ON level) from old date to new, parked +36500 days first; delete level days not in input; upsert input days (new id `randomUUID()`); update `booking_open`/`sd_booking_open` and (smp) `slc_start`/`slc_minutes`; reload settings and fail `SCHEDULE_CONFLICT` if any booking of the level is off its teacher's grid. After commit `bump('settings','slots')`.
- Errors: bad input → `INVALID_INPUT`.

- [ ] Step 1: tests (replace every `adminSaveSettings(... Settings)` use with `adminSaveLevel`): migration copies a settings row with SMP 18+19 Dec, break 10.00–10.15 on `event` only, SD 19 Dec → exactly those 3 days and break only on 19th SMP; per-day different start on day 2 is bookable/refused accordingly; parent with a 15-min day-1 booking vs 10-min day-2 rule uses each day's length; SMP day date change moves only SMP bookings (an SD booking on the same date stays); removing a day with bookings → `SCHEDULE_CONFLICT`; zero days / duplicate date / 08:03 break → `INVALID_INPUT`; `getSettings()` has no parent data and `days` sorted.
- [ ] Step 2: `npm run test:db` → new tests fail.
- [ ] Step 3: implement.
- [ ] Step 4: `npm run test:db` → all pass.

### Task 3: Client API and demo mode

**Files:** `src/lib/api/api.ts`, `serverApi.ts`, `demoApi.ts`.
- `adminSaveLevel(token, level, input)` replaces `adminSaveSettings` in the interface; serverApi posts `{ token, level, input }`.
- Demo: same validation and day moves as the server (bookings of that level's teachers); `isValidSlot` uses `teacherSlots`; new storage key (`ptc.demo.v6`) seeded with SMP–SMA two days (`demoEventDate` and the day before) and SD one day, times as today's demo defaults.
- [ ] Verified by Task 5's e2e run.

### Task 4: Every page on the new helpers

**Files:** all `levelDates/scheduleFor/teacherSchedule/onDay/levelGrid/slotStarts` callers listed in the spec map, plus `src/lib/export.ts` (file name from `eventDates(s)[0]`), `src/lib/whatsapp.ts`, `BoardPage`/`NowPage` "event day" text (use the day being shown / `eventDates`), `TimeStep`/`TeacherPage` break per shown day (`breakOf(teacherSchedule(s, t, day))`), slot lengths via `teacherMinutes(s, t, slotStart)`.
- [ ] `npm run build` passes with no use of removed fields.

### Task 5: Event settings page

**Files:** rewrite `src/pages/admin/SettingsTab.tsx` (level tabs + Other); create `src/pages/admin/EventDays.tsx` (day list, day sheet with preview, add, remove confirm); `src/lib/i18n.tsx` (EN + ID); `README.md` (Event settings section); update `tests/e2e/staff.spec.ts` for the new page.
- Tabs `Segmented`: Primary | Junior – Senior High | Other (default Primary). Level tab: booking switch (saves on toggle), days list (Day n · date · "08.30 – 12.30 · 10 min · no break / break 10.00–10.15", Edit, Remove when >1 day), "+ Add a day" (copies last day, date + 1), SMP: SLC card with Save; SD: existing grade times card. Other: teacher PIN, maintenance, demo reset.
- Every save calls `adminSaveLevel` with the whole level; errors through `run()` toasts as today; duplicate date shown inline before saving.
- [ ] e2e test: admin adds a second SD day with a later start, parent sees both days. `PW_CHANNEL=chrome npm run test:e2e` → all pass. Check 360px in the browser.

### Task 6: Prove the live data comes through, then deploy

- [ ] Backup on the server: `mysqldump` of the database to `~/ptc-backup-<date>.sql` (credentials via `--defaults-file` from the Node app env, temp file deleted).
- [ ] Copy live `settings` row, `teachers` grid columns and `bookings (id, teacher_id, slot_start, kind)` — no names or phones — to the scratchpad; run migration 9 on a throw-away MariaDB loaded with that settings row; compare, per teacher, old `slotStarts(teacherSchedule(old))` (code at 935bcb0) with new `teacherSlots(new)`: identical; every booking on grid.
- [ ] Commit, push `main`, wait for "Build for cPanel", `ssh pribadi 'cd ~/repositories/appointment && git pull -q && bash deploy.sh'`; check `/api/settings` days = SMP 18 + 19 Dec, SD 19 Dec, and `/api/slots` count unchanged.
