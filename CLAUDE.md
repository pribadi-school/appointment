# Parent–Teacher Consultation app — project notes

Booking app for SD–SMP–SMA Pribadi Depok's report card day: parents book a
consultation slot with a teacher from their phone, no account needed.
`/` greets them and asks the level: `/sd` (class → time) or `/smp-sma`
(teacher → time).
README.md is the user-facing guide (setup, deploy, how booking works) — read
it first; this file is what's easy to get wrong while changing the code.

Stack: React 19 + Vite + TypeScript, Tailwind v4; API = Node.js (`server/`,
plain `node:http` + `mysql2`) on MySQL/MariaDB; everything hosted on the
school's cPanel. GitHub: `pribadi-school/appointment`, branch `main`.

Sister project: the school website lives in `../app/public` (WordPress), its
own repo `pribadi-school/pribadi-school`. The two share a design system but
nothing else — don't mix their changes in one commit.

## Design system

`design-system/sekolah-pribadi-depok/MASTER.md` is the school's design system,
shared with the website (`../app/public/design-system/...`). It is a **copy**:
if the brand changes, update both. `pages/appointment-app.md` holds this app's
own additions and overrides (the AA-safe action blue, slot status colours,
live indicator) and wins over MASTER.md where they differ.

Hard rules:
- Every colour comes from a token in `src/index.css` `@theme`, which mirrors
  MASTER.md. Tailwind's default palette is deliberately removed
  (`--color-*: initial`), so `bg-blue-500` etc. won't exist — use the brand
  tokens, add new ones to `@theme` (derived from the palette) if needed.
- Interactive fills and blue text use `action` (#0172bb), never `primary`
  (#18a8fa): white on #18a8fa fails contrast. See appointment-app.md §1.
- Status must never be shown by colour alone (colour + icon + label).
- Respect `prefers-reduced-motion` (motion is disabled, not shortened).

## Two modes

`src/lib/api/index.ts` picks the backend (`api.ts` is the shared interface):
- **server** when `VITE_API_URL` is set (`/api`; the production build always
  sets it): `serverApi.ts` calls the Node.js API in `server/`.
- **demo** when it's empty: everything in this browser's storage, admin
  password `demo`. Use it to preview UI changes without touching real data.

Any call added to the API needs all four: `server/logic.ts` (the rule),
`server/http.ts` (the route), `serverApi.ts` and `demoApi.ts` — or demo mode
(and the e2e tests, which run in demo mode) break.

Live updates are polling, not push: pages poll `GET /api/live` (change
counters in `live_versions`) every 4 s while visible. Every write that changes
public data must call `bump(...)` for its topic after committing.

## Two levels (SD and SMP–SMA)

Every teacher row has `level` ('sd' | 'smp_sma'). An SD row is a *class*
(homeroom_class '1'…'6'), named after its two homeroom teachers. Each level has
one or more days in the `event_days` table (migration 9; `Settings.days`),
each with its own date, times, slot length, pause and break. The old
`settings.event_date`/`day_*`/`sd_*`/`smp_second_date`/`break_*` columns are
no longer read (kept only so migration 9 could copy them). So:
- A teacher/SD class can override its level's times on every day:
  `day_start`, `slot_minutes`, `slot_count` (set per grade in Event settings,
  per teacher in Teachers). For a specific teacher use `teacherSlots` (every
  day), `teacherSchedule(settings, teacher, date)` (one day) and
  `teacherMinutes(settings, teacher, slotStart)` (length on that slot's day)
  from `src/lib/time.ts` — never `scheduleFor`. Grids (board, dashboard) are
  one per level and day (`onDay`), columns = `levelGrid()` (every start any
  teacher has).
- A teacher can be off on some of their level's days (`teachers.off_days`,
  event-day ids, `Teacher.offDays`): `teacherSchedule` returns `off: true` and
  no slots for that day, so a day with their bookings can't be switched off.
- Admin saves one level at a time: `adminSaveLevel` (switch + all its days +
  SLC), which moves a day's bookings when its date changes and refuses
  (`SCHEDULE_CONFLICT`) anything that leaves a booking off the grid.
- Server: `teacherSlotOk(settings, teacher, slot)` / `minutesAt` in
  `server/logic.ts` (the same `time.ts` helpers); class must fit the level (`classFitsLevel`); "one room
  at a time" is an *overlap* check (`parentOverlaps`) under a per-phone
  `GET_LOCK` (`parentLockName`, includes the DB name — lock names are shared
  by every database on a shared host), not equal start times.
- Show SD classes with `classLabel()` ("Grade 3" / "Kelas 3"), never the raw "3".

## Database rules — don't weaken these

The guarantees in README "How double booking is prevented" and "Privacy and
security" are enforced by the database and the API, not the UI:
- UNIQUE keys on `bookings`: `bookings_teacher_slot_key` (teacher_id,
  slot_start), `bookings_parent_slot_key`, `bookings_child_teacher_key`.
  Blocked slots/walk-ins have `phone` NULL so the last two skip them (MySQL has
  no partial indexes). Duplicate-key errors are mapped to friendly codes by
  key name (`mapDuplicate`), so don't rename keys.
- All writes go through `server/logic.ts`, in `tx()` (READ COMMITTED,
  deadlock retry, optional named lock held until after COMMIT). The browser
  never reaches MySQL; DB credentials live only in the server's env.
- Public endpoints (`settings`, `teachers`, `slots`, `now-board`, `live`) must
  never return parent names or phones (`now-board`: child name + class only).
- Teacher sign-in = name + ONE shared PIN (`teacherLogin`), stored as a
  salted SHA-256 in `secrets` ('teacher_pin') — same format as the old
  Supabase DB so imported hashes work. Never check the PIN in the browser or
  put it in code/git. Wrong-PIN lock-out is keyed per teacher
  (`teacher:<id>`) on purpose — a global counter lets anyone lock all
  teachers out. `setup` only sets the PIN if none exists; changing it
  (Admin page / `teacher-pin` command) signs every teacher out.
- Works on MySQL 8+ and MariaDB 10.3+: keep SQL portable (`LOCK IN SHARE
  MODE`, no `FOR SHARE`, no CHECK reliance — validate in logic.ts; strict
  sql_mode is set per connection).

Schema changes: append a new migration to `MIGRATIONS` in `server/schema.ts`
(never edit one that already ran; MySQL DDL can't roll back, so each
statement must be safe to re-run). The API applies pending migrations on
start. Run `npm run test:db` after any server/SQL change — it proves the
concurrency guarantees against a real (throw-away) MariaDB through the real
HTTP API.

Teacher list: edit `src/data/seedTeachers.ts`; `setup` adds it to an empty
database (per level). After that, teachers are edited from the Admin page.

## Secrets

`.env` is git-ignored and must stay that way (so is `supabase-export.json`,
which holds parents' data). Locally `.env` holds:
- `VITE_API_URL` — public by design (`/api`).
- `DB_*`, `ADMIN_PASSWORD`, `TEACHER_PIN` — for `npm run dev:api` /
  `db:setup` against a local database. Never prefix with `VITE_` (that would
  ship them to every visitor), never commit, never paste in chat. On cPanel
  the `DB_*` values are set in Setup Node.js App → Environment variables;
  never put them in `.github/workflows/deploy.yml`.

## Hosting

All on the school's cPanel (Niagahoster, user `pribadisch`):
- Site: **report.pribadidepok.sch.id** = `public_html/report` (static files).
- API: cPanel "Setup Node.js App" (Passenger), app root `~/ptc-api`, URL
  `report.pribadidepok.sch.id/api`, startup file `app.cjs`. The router
  accepts paths with or without the `/api` prefix.
- Database: cPanel MySQL (`localhost`).

cPanel can't build, so built files go on a separate branch, `deploy`
(generated — never edit it by hand): the site at the top, the API bundled
into one file `server/app.cjs` (mysql2 included; `vite.server.config.ts`,
target node18). On the server, `~/repositories/appointment` is a clone of
`deploy` (outside `public_html`, so `.git` is never served); the branch's
`deploy.sh` copies the site into `public_html/report` (keeping cPanel's
CLOUDLINUX PASSENGER block in `.htaccess`), copies the API into `~/ptc-api`
and touches `tmp/restart.txt`.

To release a change:
1. Commit and push to `main`.
2. `.github/workflows/deploy.yml` then runs `npm run deploy` on GitHub by
   itself. By hand, `npm run deploy` (`scripts/publish-deploy.ts`) refuses a
   dirty tree, builds with `VITE_API_URL=/api` (built without it the live
   site would silently run in demo mode), and pushes `dist/` + `server/` +
   `deploy.sh` to `deploy`.
3. cPanel → Terminal:
   `cd ~/repositories/appointment && git pull && bash deploy.sh`

The `deploy` branch keeps linear history on purpose: the server does a plain
`git pull`, which fails on a force-pushed branch.

Server commands (cPanel Terminal, inside the Node app's virtualenv, in
`~/ptc-api`): `node app.cjs setup | admin-password | teacher-pin | import
<file> [--replace]`. README "Set up for the real event" has the details.

## Everyday commands

| Command | Use |
|---|---|
| `npm run dev` | local dev server, http://localhost:5173 (proxies `/api` → 3001) |
| `npm run dev:api` | local API on 3001 (needs `DB_*` in `.env` and a MySQL/MariaDB) |
| `npm run build` | type-check + site (`dist/`) + API bundle (`dist-api/app.cjs`) — run before pushing |
| `npm run test:db` | API + database/concurrency tests (throw-away MariaDB from PATH) |
| `npm run test:e2e` | browser tests (demo mode, 360px + 768px, EN + ID; `PW_CHANNEL=chrome` on a Mac) |

## Other conventions

- All UI text lives in `src/lib/i18n.tsx`, in **both** English and Bahasa
  Indonesia. A string added in one language must be added in the other.
- Times are always Asia/Jakarta (WIB), shown as `09.10`, whatever the
  visitor's phone timezone. Use the helpers in `src/lib/time.ts`.
- Parents are on phones: check every change at 360px wide.
- Event date (default 17 Oct 2026) and room names are placeholders, changed
  from the Admin page, not in code.
