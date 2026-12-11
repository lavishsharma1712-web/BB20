# BB20 — Bigg Boss 20 Fan Community Platform

A full-stack fan community app: accounts, real database-backed voting, live leaderboards,
contestant directory, tasks, news, notifications and a protected admin dashboard.

> **Fan project.** BB20 is built by fans. Contestant profiles, tasks and announcements ship as
> clearly labelled **sample data** until an admin replaces them. Nothing here is broadcaster-confirmed
> Bigg Boss 20 confirmation.

## Live app

- Deployed URL: `https://n0mxo14fcf.dev.ap-jt.com` (branch `appjet`)

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Frontend | React 19 + Vite, React Router | Fast SPA, one bundle served by the API |
| Backend | Node 20+/26, Express 5 | Server-side validation for every mutation |
| Database | SQLite (embedded via `sql.js`/WASM) | Zero external services, free-tier friendly, persists to a file |
| Auth | Server-side sessions, scrypt password hashing, httpOnly cookie | No credentials or secrets in frontend code |
| Images | Upload endpoint storing assets in the DB, served via `/api/assets/:id` | No paid storage required |

The browser never touches the database directly: every read/write goes through the API, which
enforces authentication, role checks and rate limits.

## Run locally

```bash
npm install
npm run build      # builds the client into dist/
npm start          # http://localhost:3000
```

`npm start` serves both the API (`/api/*`) and the built SPA. For client-only development use
`npm run dev` (Vite) with the server running separately.

## Environment variables

All are optional — the app boots and works with none of them set.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port (default `3000`). The server binds `0.0.0.0`. |
| `DATA_DIR` | Directory for `bb20.sqlite`. Set it to a persistent volume path to keep data across redeploys. |
| `ADMIN_EMAIL` + `ADMIN_PASSWORD` | Optional bootstrap owner account created at startup. Store them in Settings → Env Vars, never in code. |

> Without a persistent disk, data lives in the container filesystem and is reset when the app is
> rebuilt. On AppJet, persistent disks require the Starter plan or higher.

## Creating the first admin

Two supported paths:

1. **First account wins (zero config):** the first account registered on a fresh database is
   automatically granted the `owner` role and can open `/admin`.
2. **Environment bootstrap:** set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in Settings → Env Vars.
   On startup that account is created (or promoted) to `owner`.

Additional admins are granted roles from **Admin → Users**. Roles are `owner`, `admin`,
`moderator`, `editor`, and each admin endpoint checks the required role on the server.

## Supabase (optional)

The database layer is isolated in `server/db.js` and mirrors a relational schema that maps 1:1 to
Supabase Postgres tables (`users`, `profiles`, `contestants`, `polls`, `poll_options`, `votes`,
`tasks`, `announcements`, `notifications`, `admin_roles`, `audit_logs`, `site_settings`).

Supabase is **not connected** in this deployment, so Postgres hosting, Supabase Storage and
Google sign-in are not active. To switch:

1. Connect Supabase in AppJet Settings (or create a project at supabase.com).
2. Create the tables listed above, plus row-level security policies that deny client writes —
   all writes must stay behind the server APIs.
3. Set the project URL and keys as environment variables and replace the query helpers in
   `server/db.js` with the Supabase client.

Until then the app runs on the embedded SQLite database and password auth, which is fully
functional.

## Security notes

- Passwords hashed with scrypt; sessions are random tokens in an httpOnly, SameSite cookie.
- Login, registration, voting, password reset and admin writes are rate limited per IP/account.
- Repeated failed sign-ins lock the account temporarily.
- Duplicate ballots are blocked by a database uniqueness constraint on `poll_participation`,
  so a race cannot record two ballots for the same poll rule.
- Votes are validated server-side: option ownership, poll state, choice count and voting toggle.
- Admin actions are written to `audit_logs`; role checks are enforced per endpoint.
- No admin credentials, PINs or secrets exist in client code.

## Testing checklist

Sign-up / auth
- [ ] Register a new account → first account becomes owner and sees `/admin`.
- [ ] Log out, log in again, refresh → session persists.
- [ ] Wrong password 6+ times → temporary lockout message.
- [ ] Forgot password → reset link flow (email delivery not configured; admin can issue a link).

Voting
- [ ] Vote in an active poll → totals, percentages and leaderboard update immediately.
- [ ] Vote again in the same poll → blocked with a clear message.
- [ ] Reload the page → the recorded vote persists (server state, not local).
- [ ] Close the poll from admin → voting is rejected, results remain visible.

Admin
- [ ] Non-admin account calling `/api/admin/*` → 403.
- [ ] Add / edit / delete a contestant, upload an image, change status.
- [ ] Create a poll with options linked to contestants; publish, then close it.
- [ ] Publish an announcement and a task → members receive notifications.
- [ ] Toggle maintenance mode → public pages show the maintenance message, admin still works.
- [ ] Download the JSON data export; confirm no password hashes are included.

Responsive / states
- [ ] Check mobile (≤430 px) and desktop layouts for nav, cards, tables and vote buttons.
- [ ] Check empty, loading and error states (e.g. empty poll list, offline API).
- [ ] Toggle light/dark theme; reload keeps the choice.

## API surface (summary)

`GET /api/health`, `/api/settings`, `/api/stats`, `/api/home`, `/api/contestants`,
`/api/contestants/:slug`, `/api/polls`, `/api/polls/:id`, `/api/leaderboard`, `/api/tasks`,
`/api/news`, `/api/notifications`, `/api/assets/:id`

`POST /api/auth/register|login|logout|forgot-password|reset-password|change-password`,
`PATCH /api/auth/profile`, `GET /api/auth/me|activity`

`POST /api/polls/:id/vote`

`/api/admin/overview|users|contestants|polls|news|tasks|banners|settings|audit|export|uploads`
(with `POST`/`PATCH`/`DELETE` as appropriate, all role-guarded)
