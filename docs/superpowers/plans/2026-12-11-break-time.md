# Break time — implementation plan

> For agentic workers: executed natively in this session (the user asked to "build it").

**Goal:** one optional break for everyone; slots skip it and continue after it.
**Spec:** `docs/superpowers/specs/2026-12-11-break-time-design.md`
**Architecture:** one pure slot-list helper in `src/lib/time.ts`, used by
the browser (`slotStarts` / `teacherSchedule`) and by the server
(`teacherSlotOk`), so they can't disagree. The break rides on `Settings`.

## Global constraints (CLAUDE.md)
- Colours from `@theme` tokens only; status = colour + icon + label.
- Every string in EN and ID (`src/lib/i18n.tsx`).
- New migration appended to `MIGRATIONS`, safe to re-run; portable SQL.
- All four API places: `logic.ts`, `http.ts`, `serverApi.ts`, `demoApi.ts`.
- Check at 360px.

## Review focus
1. Break not on the slot grid (10.05 with 10-min slots from 08.30) → the
   slot touching it is dropped, next starts at break end.
2. Break overlapping the day start → first slot at break end.
3. Break after the day end → no effect.
4. Grade with a slot count → keeps its count; day end moves later.
5. Saving a break over an existing booking → SCHEDULE_CONFLICT, nothing saved.

## Tasks

### 1. Slot helper (`src/lib/time.ts`)
- `slotMinuteList(start: number, len: number, end: number | null, count: number | null, brk: [number, number] | null): number[]`
  — minutes after midnight. A slot `[t, t+len)` that overlaps `[bs, be)`
  jumps `t` to `be`. Stops at `end` (fixed day) or after `count` slots.
- `Schedule` gains `breakStart`/`breakEnd: string | null` and
  `slotCount: number | null`; `slotStarts` uses the helper;
  `teacherSchedule` sets `dayEnd` to the real last slot's end for counted
  grades. `breakOf(s: Schedule): [number, number] | null` (epoch ms) for markers.
- Tests: `tests/db/booking.test.ts` gets a `slotMinuteList` block with the
  5 review-focus cases.

### 2. Database + server
- Migration: `settings.break_start TIME NULL`, `settings.break_end TIME NULL`.
- `toSettings` maps them; `adminSaveSettings` validates (both empty, or
  both `TIME_RE`, start < end, 5-minute steps) and saves; existing
  SCHEDULE_CONFLICT check then covers stranded bookings.
- `teacherSlotOk` uses `slotMinuteList`.
- DB tests: booking in break → INVALID_SLOT; after break OK; counted
  grade keeps count; break over a booking → SCHEDULE_CONFLICT.

### 3. Demo mode + Event settings
- `demoApi` default `breakStart/breakEnd: null`, same validation on save.
- Event settings: "Break (optional)" start/end fields + clear button;
  previews count the break.

### 4. Break markers
- `BreakMarker` component (cup icon + "Break" + time range).
- Time picker, board, dashboard, Now screen, teacher page: show it at the gap.

### 5. Verify
- `npm run build`, `npm run test:db`, `npm run test:e2e` (PW_CHANNEL=chrome),
  manual check at 360px and desktop.
