# Transition pause — short design

**Why:** give teachers a few minutes between consultations to change over
(next family sits down, notes), without shortening the consultation itself.

**What:** each level (SMP–SMA, SD) gets a *transition pause* in whole minutes,
0–30, default 0. Slots keep their length; the next slot starts `pause` minutes
after the previous one ends: 10-min slots + 2-min pause → 09.00, 09.12, 09.24…

Decisions (approved 2026-12-11):
- Per level only, set in Event settings next to the break; applies to every
  teacher/SD class of the level, including those with their own slot length.
  No per-teacher pause.
- After the break the first slot starts at the break's end (no pause added).
- Fixed-end day keeps its end (may fit fewer slots); counted day keeps its
  slot count and ends later.
- Changing the pause so a booking no longer sits on a slot start →
  `SCHEDULE_CONFLICT`, nothing saved. Out-of-range → `INVALID_INPUT`.

**Approaches considered:** (A) part of the shared schedule helper
`slotMinuteList` (step = length + pause) — picked, one place the browser and
the server agree on; (B) lengthen slots and show a shorter time — rejected,
the overlap rules and grids would show the wrong times.

**How:** `settings.pause_minutes` / `sd_pause_minutes` (migration 4,
`SMALLINT NOT NULL DEFAULT 0`), `Settings.pauseMinutes` / `sdPauseMinutes`,
`Schedule.pauseMinutes`, `slotMinuteList(..., gap)`; validated in
`server/logic.ts` and `demoApi.ts`; a select in each level's box.
