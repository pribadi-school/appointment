# Break time — design

## Why

On report card day all teachers stop at the same time for a short break
(rest, snack, prayer). Parents must not be able to book into it, and the
consultations carry on straight after it.

## What it does

- Event settings get one optional **Break**: a start and an end time
  (e.g. 10.00–10.15). Empty = no break. One break, for every teacher and
  every SD grade, at the same time.
- Slots run as today up to the break, stop, and start again at the
  break's end, in the same slot length:
  `… 09.40–09.50 · 09.50–10.00 · Break 10.00–10.15 · 10.15–10.25 …`
- A slot that would run into the break (e.g. a 15-minute slot starting at
  09.50 before a 10.00 break) is dropped; the next slot starts at the
  break's end.
- **Day end:** a level that ends at a fixed time (SMP–SMA 12.30, SD 12.00)
  still ends then, so it has fewer slots. A teacher or SD grade with its own
  **number of slots** keeps that number, so its day ends later by the break.
- The break moves with the event date, like every other time.

## Where it shows

- **Parents' time picker:** no slots inside the break; a small
  "Break 10.00–10.15" line (icon + label) where the gap is.
- **Board, admin dashboard, Now screen, teacher page:** a narrow "Break"
  column/row (cup icon + label + time) at the gap. Never colour alone.
- **Event settings:** the break fields under the date, plus the slot
  preview lines (now counting the break). Per-grade previews count it too.
- Both languages (EN + ID).

## Rules

- The server refuses a booking, walk-in, block or move that is not on the
  teacher's schedule — the break simply isn't on it, so the existing
  `INVALID_SLOT` check covers it. The server and the browser build the
  slot list with the **same helper** (`src/lib/time.ts`, which the server
  already imports from `src/lib`), so they can't disagree.
- Saving a break (or changing it) that would strand existing bookings is
  refused with the existing `SCHEDULE_CONFLICT` message, same as changing
  the day's times today. Nothing is moved or cancelled automatically.
- Validation in `logic.ts`: start < end, both on 5-minute steps, or both
  empty. No DB CHECK (MySQL/MariaDB rule).

## Data

- New migration in `server/schema.ts`: `settings.break_start TIME NULL`,
  `settings.break_end TIME NULL` (safe to re-run).
- `Settings` gets `breakStart` / `breakEnd` (`string | null`); `Schedule`
  carries the break so `slotStarts()` handles it everywhere.
- Import of old Supabase exports: no break.
- All four API places updated: `logic.ts`, `http.ts` (no new route —
  it rides on settings), `serverApi.ts`, `demoApi.ts`.

## Approaches considered

- **A. Break is part of the schedule (chosen).** Exact times, can't be
  forgotten, the server enforces it.
- **B. Block the break slots for every teacher.** Almost no new code, but
  the times snap to the slot grid (a 10.00–10.15 break blocks 10.00–10.20
  with 10-minute slots), it looks like an ordinary blocked slot, and it
  must be redone whenever teachers or times change.

## Tests

- `npm run test:db`: booking in the break refused; slots after the break
  bookable; slot-count grade keeps its count; saving a break over an
  existing booking refused.
- Unit-level check of the slot helper (break aligned / not aligned / at
  day start / after day end).
- `npm run test:e2e`: time picker skips the break (demo mode), at 360px.

## Update (same day): one break per level

SD now has its own break (`settings.sd_break_start/end`, migration 3,
`Settings.sdBreakStart/sdBreakEnd`); the first break became SMP–SMA's.
Each level's break is set in that level's box in Event settings, and every
screen uses the break of the level it shows (`breakOf(scheduleFor(...))`).

## Not included

- More than one break per level, or a break per teacher.
