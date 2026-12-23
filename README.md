# Parent–Teacher Consultation booking

## Sign in with school account (Synapse)

Teachers and admins can sign in with their school account through Synapse; name + PIN and the
admin password keep working, and parents are not affected. Set the `SYNAPSE_*` variables
(see `.env.example`) on the Node.js app, then link school emails to teachers once:
`node app.cjs teacher-emails staff.json` with `[{"name": "…", "email": "…"}]` (delete the file after).

**SD–SMP–SMA Pribadi Depok · report card day (grades 1–12)**

Parents book a short consultation slot with a teacher from their phone. They
don't need to install an app or create an account: they open a link or scan a
QR code. Each teacher has only **one parent per time slot**, and the database
enforces that. Parents, teachers, the venue TV and the admin all see slots
update live (within a few seconds).

Everything runs on the school's own cPanel: the web app, a small Node.js
server (the API) and a MySQL database.

| Page | Who | Link |
|---|---|---|
| Greeting + choose level | Parents (share this link / QR) | `/` |
| Book · Primary School (SD) | Parents: class → time | `/sd` |
| Book · Junior–Senior High (SMP–SMA) | Parents: teacher → time | `/smp-sma` |
| My schedule | Parents | `/my` |
| Live board | Venue TV, anyone | `/board` |
| Teacher schedule | Teachers (name + teacher PIN) | `/teacher` |
| Admin | School staff (password) | `/admin` |

The app is in English by default, with an **EN | ID** switch in the header.
The choice is remembered on each device.

**Two levels.** The home page greets the parents and asks for the child's
level:
- **SMP–SMA** (grades 7–12): parents choose a teacher by subject, then a time
  (10-minute slots from 08.30 by default).
  - **Several days**: see "Event days" below. Each booking can be on any
    day: once the homeroom teacher (SLC) is booked, the child's other
    teachers may be on the same day or another one.
  - **Student Led Conference timetable** (Event settings → Junior – Senior
    High):
    every SMP–SMA homeroom teacher has its own start and slot length,
    08.00 and 15 minutes by default, until the level's end time. Other
    teachers keep the SMP–SMA times (10 minutes).
  - **Booking opens per level:** Event settings and the Dashboard have one
    "Parents can book online" switch for SD and one for SMP–SMA, so one
    level can open before the other. The home page marks a closed level.
  - **Homeroom teachers only hold their own class's SLC.** Parents of
    other classes don't see them in the list and can't book them
    (`HOMEROOM_OTHER_CLASS`); subject teachers take every other
    appointment. The admin can still place anyone as a walk-in.
  - **Student Led Conference first**: a parent must book the child's
    homeroom teacher before any other SMP–SMA teacher (those are optional).
    Other teachers show a lock until then. While the child has other
    SMP–SMA bookings, the homeroom booking can't be cancelled by the
    parent (cancel the others first). A class with no available homeroom
    teacher books in any order. The admin can book walk-ins in any order.
  - **Walking time**: a parent's two SMP–SMA consultations with different
    teachers need one slot free between them (08.00–08.10 booked → 08.10
    shows "Too close", 08.20 is fine). Same teacher, SD, and admin bookings
    are exempt.
- **SD** (grades 1–6): there is no teacher list. Each SD class is one record,
  named after its **two homeroom teachers**, who sit together. Parents choose
  the class, then a time (15-minute slots from 08.00 to 12.00 by default).
- **Event days** (Admin → Event settings, one tab per level: Primary,
  Junior – Senior High, Other): each level has a list of days — one or
  more, e.g. SMP–SMA on 18 and 19 December, SD on 19 December only. Every
  day has its own first/last slot time, slot length, transition pause and
  break; **Edit** opens one day, **Add a day** copies the last day onto the
  next date, **Remove** (only with two or more days) is refused while the
  day has bookings. Changing a day's date moves that day's bookings with
  it; a change that would leave a booking outside the new times is
  refused. With more than one day, parents choose **one** day in step 1
  ("Which day will you come?"). SD grade times and the SLC timetable apply
  on every day of their level. Other holds the teacher PIN and maintenance.
- **Break** (optional, per day): e.g. 10.00–10.15. No slot runs into it;
  slots carry on from its end. A day with a fixed end time keeps that end
  (fewer slots); an SD grade with its own number of slots keeps them all
  (its day ends later).
- **Transition pause** (optional, per day, 0–30 min): a
  gap after every slot so the room can change over, e.g. 10-minute slots
  with a 2-minute pause start 09.00, 09.12, 09.24… Slots keep their length;
  after the break the next slot starts right at its end. Same rule for a
  fixed end time (fewer slots) and a counted day (ends later).

---

## Try it in 1 minute (demo mode, no setup)

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Without `VITE_API_URL` the app runs in **demo
mode**: data is stored only in that browser, and tabs update each other live.

- Admin password: `demo`
- Teachers: pick your name on `/teacher`, PIN `1234`
- Rehearse the day: add `?now=09:12` to `/board` or `/teacher` to see the
  board as it would look at 09.12 on the event day.

> Demo mode is for previewing only. It is not secure and not shared between
> devices. The real event needs the server and database (below).

---

## How it fits together

```
phone / TV / admin browser
   │  report.pribadidepok.sch.id        (static files: public_html/report)
   │  report.pribadidepok.sch.id/api/…  (Node.js app: ~/ptc-api/app.cjs)
   ▼
Node.js API (server/)  ──►  MySQL database (cPanel → MySQL Databases)
```

The browser never talks to the database. It only calls the API, which checks
every request and answers with exactly what that page may see.

---

## Set up for the real event (once)

### 1. Create the MySQL database

cPanel → **MySQL Databases**:

1. Create a database, e.g. `pribadisch_ptc`.
2. Create a user, e.g. `pribadisch_ptc`, with a long random password.
3. **Add user to database** with **ALL PRIVILEGES**.

### 2. Get the code onto the server

cPanel → **Terminal**, clone the `deploy` branch outside `public_html` (so
`.git` is never served), then install it once:

```bash
git clone -b deploy --single-branch https://github.com/pribadi-school/appointment.git ~/repositories/appointment
```

```bash
cd ~/repositories/appointment && bash deploy.sh
```

This puts the site in `public_html/report` and the API in `~/ptc-api`.

### 3. Create the Node.js app

cPanel → **Setup Node.js App** → **Create application**:

| Field | Value |
|---|---|
| Node.js version | the newest offered (18 or later) |
| Application mode | Production |
| Application root | `ptc-api` |
| Application URL | `report.pribadidepok.sch.id` / `api` |
| Application startup file | `app.cjs` |

Then, on the same page, add **Environment variables**:

| Name | Value |
|---|---|
| `DB_HOST` | `localhost` |
| `DB_NAME` | the database from step 1 (with the `pribadisch_` prefix) |
| `DB_USER` | the user from step 1 |
| `DB_PASSWORD` | that user's password |

Click **Save**, then **Restart**. Check it works: open
https://report.pribadidepok.sch.id/api/health. It should show `{"data":{"ok":true}}`.
The API creates its tables by itself when it starts.

### 4. Set the admin password, teacher PIN and teacher list

Still on the Setup Node.js App page, copy the command at the top ("Enter to
the virtual environment…"), run it in cPanel → **Terminal**, then:

```bash
ADMIN_PASSWORD='a-long-password' TEACHER_PIN='12345678' node app.cjs setup
```

This adds the starting teacher list (only if there are no teachers yet), sets
the admin password, and sets the teacher PIN (only if none is set yet). It is
safe to run again: it never deletes bookings or teachers.

- Change the admin password: `ADMIN_PASSWORD='…' node app.cjs admin-password`
- Change the teacher PIN: **Admin → Event settings → Other → Teacher PIN**, or
  `TEACHER_PIN='…' node app.cjs teacher-pin`. Changing it signs every teacher out.

Typing the values on the command line keeps them out of every file. (They
end up in the Terminal's history; run `history -c` afterwards if you share
the cPanel account.)

### 5. Moving from Supabase (only once, if you used the old version)

On your computer, with the old `SUPABASE_DB_URL` in `.env`:

```bash
npm run db:export-supabase
```

This writes `supabase-export.json`: settings, teachers, bookings, teacher
notes and the hashed admin password / teacher PIN (they keep working). The
file contains **parents' names and phone numbers**: upload it with cPanel →
File Manager to your home folder (**not** `public_html`), then in the Terminal
(inside the virtual environment, step 4):

```bash
node app.cjs import ~/supabase-export.json --replace
```

```bash
rm ~/supabase-export.json
```

`--replace` first deletes the teachers and bookings already in MySQL (e.g.
the starting list from step 4). Delete the file from your computer too.

### 6. Before the day (from the Admin page, no code)

1. **Event settings**: on the Primary and Junior – Senior High tabs, set
   each level's days (date, first/last slot, slot length, pause, break).
   Booking can be opened and closed there or on the dashboard.
2. **Teachers → Rooms by subject**: replace the placeholder room names with
   the real ones. You can also edit any single teacher's room. SD classes
   (rooms "Grade 1" … "Grade 6") are edited one by one: filter
   by **SD**, then edit the class.
3. **QR code**: print the poster and share the link in parent WhatsApp groups.

---

## Releasing a change

cPanel can't build the app, so the built files live on a separate GitHub
branch, `deploy`: the site at the top, the API as one file in `server/`.

1. Commit and push your changes to `main`.
2. GitHub builds it by itself (Actions → **Build for cPanel**, about a
   minute) and pushes the build to the `deploy` branch. To build by hand
   instead, run `npm run deploy`.
3. cPanel → **Terminal**:

   ```bash
   cd ~/repositories/appointment && git pull && bash deploy.sh
   ```

   `deploy.sh` copies the site into `public_html/report` (keeping the lines
   cPanel added to its `.htaccess`), copies the API into `~/ptc-api`, and
   restarts the API. Database changes are applied by the API when it starts.

The `.htaccess` in the build makes links like `/board` work on refresh and
leaves `/api` to the Node.js app.

---

## How double booking is prevented

- The `bookings` table has a **UNIQUE key on (teacher_id, slot_start)**
  (`bookings_teacher_slot_key`). MySQL itself refuses a second booking for the
  same teacher and time, however the request arrives.
- Parents book through one API call, `book`. It validates the input and
  inserts in one transaction. If two parents tap the same slot at the same
  moment, exactly one insert wins and the other gets `SLOT_TAKEN`. That parent
  sees *"Sorry, this time was just booked by another parent. Please choose
  another time."* and returns to the time picker with fresh slots.
- Two more rules: a phone number can't be in **two rooms at the same time**,
  and a child can have only **one slot per teacher** (UNIQUE key
  `bookings_child_teacher_key`). Because SD (15 min) and SMP–SMA (10 min)
  slots have different lengths, "two rooms at once" means *any overlap*,
  e.g. SD 08.30–08.45 blocks SMP 08.40. Bookings by the same phone number
  take a database lock (`GET_LOCK`) first, so even two simultaneous taps
  can't both pass.
- An SD class can only be booked for an SD child (class 1–6), and SMP–SMA
  teachers only for classes 7A–12B.
- These are proven by `tests/db/booking.test.ts` against a real MariaDB and
  the real API: two simultaneous bookings, ten simultaneous bookings, and one
  parent firing many overlapping bookings at once each give exactly one
  success.

## Privacy and security

- The browser never connects to the database. Database settings live only in
  the Node.js app's environment variables on the server.
- The public API gives only settings, teachers, and the slot list. The slot
  list shows *taken/done* plus a class and initial such as "8B – A." for the
  venue board, and nothing else. The live dashboard (`/now`) shows the
  child's name and class for consultations within 3 hours of now, never the
  parent's name or phone number.
- Every change goes through a checked API call. The admin password and the
  teacher PIN are stored only as salted hashes, never in the app's code.
  Logins create sessions that expire (teachers after 18h, admin after 12h).
- **Teachers sign in with their name and the shared teacher PIN.** A teacher
  sees only their own schedule (parent names and WhatsApp numbers). After 10
  wrong PINs, that teacher's sign-in pauses for 10 minutes; the limit is per
  teacher, so nobody can lock every teacher out at once. Because the PIN is
  shared, anyone who knows it could open any teacher's schedule: give it only
  to teachers, and change it if it leaks.
- "My schedule" requires **both** the WhatsApp number **and** the child's name.

## Live updates

Each open page asks the API "has anything changed?" every 4 seconds while it
is on screen (`/api/live`, a few bytes), and reloads only what changed. Pages
in the background don't ask. If the connection drops, the live dot in the
header goes grey and the page catches up when it's back.

## Timezone

Everything runs on **Asia/Jakarta (WIB)**, whatever timezone a visitor's phone
uses. Times show as 09.10. The database stores times in UTC.

---

## For developers

```
server/             the API: main.ts (entry + setup/import commands), http.ts (routes),
                    logic.ts (every booking rule), schema.ts (tables, migrations), db.ts
src/
  pages/            BookPage (+ book/ steps), MySchedulePage, BoardPage, TeacherPage, admin/
  components/       UI building blocks (Button, BottomSheet, Header, Toast …)
  lib/api/          serverApi.ts (real), demoApi.ts (offline demo), api.ts (interface)
  lib/i18n.tsx      all text in English + Bahasa Indonesia
  lib/live.tsx      live changes, change animation, safety polling
  data/seedTeachers.ts   starting teacher list (added by setup to an empty database)
design-system/sekolah-pribadi-depok/
  MASTER.md                    the school design system (source of truth)
  pages/appointment-app.md     what this app adds (status colours, live dot …)
tests/
  db/    real-MariaDB + real-API tests (concurrency, privacy, rules, import)
  e2e/   Playwright: full parent flow at 360px in EN + ID, 768px, staff pages
```

**Local development with the real API.** Install MariaDB (`brew install
mariadb`), create a database and user, and put `DB_HOST`, `DB_NAME`,
`DB_USER`, `DB_PASSWORD`, `ADMIN_PASSWORD`, `TEACHER_PIN` and
`VITE_API_URL=/api` in `.env` (see `.env.example`). Then:

```bash
npm run db:setup
```

```bash
npm run dev:api
```

and `npm run dev` in a second terminal. Vite forwards `/api` to the API on
port 3001.

| Command | What it does |
|---|---|
| `npm run dev` | web app dev server (demo mode unless `VITE_API_URL` is set) |
| `npm run dev:api` | API server on port 3001, restarts on changes |
| `npm run build` | type-check + build the site into `dist/` and the API into `dist-api/app.cjs` |
| `npm run db:setup` | tables + starting teachers + admin password + teacher PIN (local database) |
| `npm run test:db` | API + database tests (starts a throw-away MariaDB from your PATH, or uses `TEST_DATABASE_URL`) |
| `npm run test:e2e` | browser tests in demo mode (uses installed Edge; set `PW_CHANNEL=chrome` for Chrome) |
| `npm run db:export-supabase` | one-time export from the old Supabase database |

Placeholders to confirm: the **event date** (default 17 October 2026) and the
**room names** are placeholders. Change both from the Admin page.
