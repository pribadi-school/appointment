# Event settings by level, with days of their own — design

Date: 14 Dec 2026 · Status: waiting for approval

## Why

The admin runs report card day every semester and has to set it up from the
Admin page, without a developer. Today's Event settings page is one long form
that mixes both levels: one event date shared by SD and SMP–SMA, an "extra"
SMP–SMA second day, and one set of times both SMP–SMA days must share (the
"Break on" switch added in 935bcb0 is a patch on that). It is confusing, and it
can't express "day 2 starts later" or "SMP–SMA runs three days".

## Goals

- Event settings has a tab per level, like the rest of Admin:
  **Primary | Junior – Senior High | Other**.
- Each level has a **list of days**. Each day has its own date, first slot,
  last slot, slot length, pause between slots and break. One day is the
  minimum; adding more is optional (any number).
- Per level, the same on every day: booking open/closed; SMP–SMA's Student Led
  Conference times; SD's grade times. A teacher's own times (first slot, slot
  length, number of slots) apply on every day of their level.
- Simple to use: each day is a short summary line with **Edit** and
  **Remove**; **+ Add a day** copies the last day's times with the next date.
  Every change saves on its own (no big Save button for the whole page).
- **Current data is kept exactly**: today's days, times and every booking come
  through unchanged.

## Non-goals

- No "new event / archive last semester" flow (Maintenance already has the
  clear-bookings tools). Can come later.
- No per-day booking switch, per-day SLC times or per-day grade times.
- Teachers' own schedules stay per teacher (not per day).

## Anti-goals (a failure even if it works)

- Any booking, teacher or setting on the live database changed by the
  migration.
- A booking left on a time that no longer exists after a settings change
  (must be refused, as today).
- The double-booking guarantees in README weakened.

## What the admin sees

```
Event settings
[ Primary ]  [ Junior – Senior High ]  [ Other ]

Junior – Senior High
Booking open ······························ (on/off)

Days
┌ Day 1 · Fri 18 Dec 2026 ─────────────────────────┐
│ 08.30 – 12.30 · 10 min · no break   [Edit][Remove]│
└───────────────────────────────────────────────────┘
┌ Day 2 · Sat 19 Dec 2026 ─────────────────────────┐
│ 08.30 – 12.30 · 10 min · break 10.00–10.15  [Edit]│
└───────────────────────────────────────────────────┘
[ + Add a day ]

Student Led Conference (homeroom teachers)
08.00 · 15 min                                [Save]
```

- **Edit** opens a bottom sheet for that one day: date, first slot, last slot,
  slot length, pause, break (start/end, "No break"), and the live preview
  ("22 slots: 08.30 – 08.40 … 12.20 – 12.30"). Save / Cancel.
- **+ Add a day** opens the same sheet, filled with the last day's times and
  the day after its date.
- **Remove** asks to confirm. Not shown when it's the level's only day.
- Days are always listed in date order and numbered Day 1, Day 2…
- **Primary** has the same day list (one day today), then the existing grade
  times card. **Other** holds the teacher PIN and Maintenance cards, and the
  demo reset in demo mode.
- Errors as today: a change that would leave bookings off the grid shows
  "Some bookings wouldn't fit the new times…" and nothing is saved. Two days of
  one level on the same date is refused with a clear message.
- Works at 360px; all text in English and Bahasa Indonesia.

## Rules

- A level has 1+ days, each on a different date. SD and SMP–SMA may share a
  date (they do today: 19 Dec).
- Per-day checks (same as today's per-level checks): start < end; slot length
  5–60; pause 0–30; break both empty or start < end on 5-minute steps.
- **Bookings move with their day**: changing a day's date moves that level's
  bookings on the old date to the new date (only that level's teachers — SD
  and SMP–SMA can share a date). Removing a day that has bookings is refused.
- After any change, every booking of that level must still be on its
  teacher's grid, else the whole change rolls back (`SCHEDULE_CONFLICT`).
- Slot length can differ per day, so "how long is this booking" is looked up
  for the booking's own day everywhere (parent overlap / walking time, slot
  sheet, board, teacher page).

## Approaches considered

1. **A days table** (`event_days`: id, level, date, times…) — *chosen.* Each
   day is a row, readable in phpMyAdmin, any number of days, clean per-day
   edits. Cost: bookings and settings saves read one more table.
2. **Days as JSON in the settings row** — one row read, but validation of a
   blob, harder to read/fix by hand, and MariaDB 10.3 has no real JSON type.
3. **"Day 2 override" columns on settings** — smallest change, but stuck at
   two days and keeps today's confusion. Rejected.

## How (decided)

- **Migration 9** (`server/schema.ts`): create `event_days` (id, level, date,
  day_start, day_end, slot_minutes, pause_minutes, break_start, break_end;
  UNIQUE (level, date)). If it is empty, fill it from today's settings row:
  SMP–SMA `event_date` (+ `smp_second_date` if set), each with `day_start`,
  `day_end`, `slot_minutes`, `pause_minutes`, and the break only on the day(s)
  `break_days` says; SD `event_date` with the `sd_*` values. The old settings
  columns stay in place, unused (nothing is deleted, so it can be rolled
  back). Safe to re-run.
- **Settings shape** (`src/lib/types.ts`): `Settings` becomes
  `{ bookingOpen, sdBookingOpen, slcStart, slcMinutes, days: EventDay[] }`,
  `EventDay = { id, level, date, dayStart, dayEnd, slotMinutes, pauseMinutes,
  breakStart, breakEnd }`. The old fields are removed so the compiler finds
  every use. Public `/api/settings` returns this (no parent data, as before).
- **Time helpers** (`src/lib/time.ts`, shared with the server): a teacher's
  schedule becomes a list of per-day schedules; `slotStarts`, `breakOf`,
  `levelDates`, `onDay`, `levelGrid` and the slot-length lookup work per day.
  `teacherSlotOk` on the server finds the booking's day row and checks it.
- **API** — one admin call per level: `adminSaveLevel(token, level, { bookingOpen,
  days, slcStart?, slcMinutes? })`, replacing `adminSaveSettings`. Days carry
  their id (new days without) so date moves are detected by id. Added in all
  four places: `server/logic.ts`, `server/http.ts`, `serverApi.ts`,
  `demoApi.ts`. Runs in `tx()` with the settings row locked `FOR UPDATE`
  (bookings already lock it `IN SHARE MODE`, so a settings change and a
  booking can't interleave). `bump('settings', 'slots')` after commit.
- **Demo mode**: new storage key, seeded with SMP–SMA two days and SD one day,
  like today.
- **Tests**: `npm run test:db` updated to the new call, plus: migration copies
  today's settings exactly (incl. break on one day only); per-day times and
  lengths; moving a day's date moves only that level's bookings; removing a
  day with bookings is refused; same date twice refused. `npm run test:e2e`
  updated for the new settings page.

## Left to the builder

Component split, exact wording of new texts (both languages), and the sheet
layout, within the design system (action blue, no colour-only status,
reduced motion).

## Rollout

SD booking is open now and the event is 18–19 Dec. Build and test now;
deploy only when the admin says so (see the open question at hand-over).
