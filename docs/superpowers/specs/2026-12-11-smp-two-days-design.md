# SMP–SMA: two days, walking gap, homeroom first — short design

**Why:** SMP–SMA report day runs over two days (18 and 19 Dec 2026). The
Student Led Conference (SLC) with the homeroom teacher is mandatory; other
teachers are optional. Parents need time to walk between rooms.

Asked 2026-12-11. The user skipped the follow-up questions, so the
recommended answers were taken (marked *default*).

## 1. Two days (SMP–SMA only)
- Settings gain `smpSecondDate` (`settings.smp_second_date DATE NULL`,
  migration 5). SMP–SMA days = `eventDate` + `smpSecondDate` (sorted); SD
  stays on `eventDate` only.
- *Default:* every SMP–SMA teacher works both days, same hours (and same
  break and pause).
- `scheduleFor`/`teacherSchedule` carry `dates`; `slotStarts` returns the
  starts of every day. Grids (board, admin dashboard) are per day:
  `onDay(settings, date)` gives a one-day view; SMP–SMA gets a day switch.
- Parents pick the day above the times. Every screen that shows a date
  shows the booking's own date.
- Changing the dates moves bookings with them (old main → new main, old
  second → new second); removing a day with bookings → `SCHEDULE_CONFLICT`.

## 2. No back-to-back bookings (SMP–SMA)
- A parent's two SMP–SMA bookings need at least one slot length free
  between them (*default*): 08.00–08.10 booked → 08.10 closed, 08.20 open.
  With a transition pause: 08.00, 08.12 closed, 08.24 open.
- Parents only; admin walk-ins/moves skip it (overlap still checked).
- New error `PARENT_TOO_CLOSE`; the time step shows those chips as "Too close".

## 3. Homeroom first (SMP–SMA)
- A parent can book another SMP–SMA teacher only once this child (same
  phone + child name) has a booking with their class's homeroom teacher.
  No available homeroom teacher for the class → no requirement.
- Teacher step: a notice, and other teachers locked until the SLC is booked.
- *Default:* a parent can't cancel the SLC while this child has other
  SMP–SMA bookings (`CANCEL_OTHERS_FIRST`). Admin can cancel anything.
- Parents only (admin can book walk-ins in any order). New error `HOMEROOM_FIRST`.

Shared pure rules live in `src/lib/rules.ts` (used by the server and demo).

## Update (same day): one day per parent, SLC timetable
Asked: "parents choose 18 or 19 December, not optional"; "the Student Led
Conference is 15 minutes starting at 08.00, basic appointment 10 minutes".
Approved design:
- Parents choose their day in step 1 (required when SMP–SMA has two days);
  the time step shows that day only (the day switch is gone for parents).
  All of a child's SMP–SMA bookings are on one day (`ONE_DAY`, parents
  only); a child with a booking has that day fixed. Siblings may differ.
- `settings.slc_start` / `slc_minutes` (migration 6, default 08:00 / 15;
  NULL = like the other teachers) apply to every SMP–SMA homeroom teacher
  (`homeroom_class` set). Order: teacher's own times → SLC → level.
