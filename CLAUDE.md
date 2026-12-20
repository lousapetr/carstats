# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Do NOT add comments to fixed code explaining why the 
original code was incorrect. Only ever comment on active things
that are hard to get from context.

The repo root carries untracked dotfiles that are not part of CarStats (`.bashrc`,
`.zshrc`, `.gitconfig`, `.idea`, `.mcp.json`, several `.claude/` subdirectories). They are
environment leftovers — never stage them; stage only the files you actually changed, and
don't bother reporting them as pending work.

Commit small, low-risk changes directly to main. Use a branch + PR when the change should pass CI
before it lands: migrations, dependency or runtime bumps, infra/CI/deploy changes, bigger features,
or when asked. CI runs after a direct push too, but a red main blocks `deploy.sh` until fixed.

PR descriptions: `Closes #N`, what changes for the user, non-obvious design decisions, and test
evidence (failing run before, passing run after). Call out migrations, new env variables and manual
deploy steps.

Write issues, implementation plans, PR descriptions and other technical documents in English unless
told otherwise — even when an issue was opened with a few sentences in Czech (keep those, write the
plan in English). Czech UI strings quoted in them stay Czech.

## Project overview

CarStats is a personal single-user car logging app: fuel fill-ups, maintenance/service
history (with invoice/photo attachments), due-date/due-mileage reminders, and a cost
dashboard shown in CZK regardless of what currency entries were logged in. Backend is
FastAPI + SQLModel + SQLite; frontend is React + Vite + TypeScript + Tailwind. The whole
UI is in Czech (no i18n framework — strings are just written in Czech directly). Access is
gated behind Google OAuth restricted to an allowlist of emails
(`CARSTATS_ALLOWED_EMAILS`), all sharing the one dataset.

## Commands

### Backend (`backend/`)

```bash
uv sync                          # install deps
cp .env.example .env             # CARSTATS_SESSION_SECRET + CARSTATS_ALLOWED_EMAILS required
uv run alembic upgrade head      # apply migrations (required before first run)
uv run uvicorn app.main:app --reload   # serve on :8000, docs at /docs

uv run pytest                    # full backend test suite
uv run pytest tests/test_fuel.py                    # one file
uv run pytest tests/test_fuel.py::test_create_fuel_entry_updates_car_mileage  # one test
uv run pytest -k mileage         # by keyword

uv run ruff check .              # lint
uv run basedpyright              # type check (app/ only; tests + generated migrations ignored)
uv run alembic revision --autogenerate -m "message"  # new migration
```

Real Google sign-in requires registered OAuth credentials and a reachable redirect URL;
without them `/api/*` returns 401 locally, which is expected — most backend work can be
verified via `pytest` or FastAPI's `TestClient` without a real login.

### Frontend (`frontend/`)

```bash
npm install
npm run dev      # :5173, proxies /api and /auth to :8000 (see vite.config.ts)
npm run build    # tsc -b && vite build; also generates the PWA manifest/service worker
npm run lint     # oxlint
```

No frontend unit-test runner is configured — verification is via `tsc`/`vite build` (type
errors fail the build), the browser checks below, and manual testing.

### Browser checks (`e2e/`)

```bash
./e2e/run.sh                          # every e2e/tests/*.mjs
./e2e/run.sh e2e/tests/dashboard.mjs  # one file
```

Builds the frontend, then per test file starts uvicorn on `127.0.0.1:8123` with an empty
temp database and drives headless system Firefox through `puppeteer-core` (WebDriver BiDi;
`E2E_BROWSER` overrides the binary). Login is bypassed by signing a session cookie with a
one-off `CARSTATS_SESSION_SECRET`, so `.env` and real data are never touched. Tests seed
through the API (`api()` in `e2e/lib.mjs`), assert with `check()`, run at phone width, and
save screenshots to the temp directory the script prints. The ČNB rate fetch failing in a
network-restricted sandbox is expected. CI's `e2e` job runs the same script on the runner's
preinstalled Firefox and uploads screenshots/logs on failure. In Claude Code's sandbox `~/.npm` is read-only, so
run it as `npm_config_cache=$TMPDIR/npm ./e2e/run.sh`.

## Architecture

### Backend: modular by domain, not by layer

`backend/app/` has one directory per domain (`car`, `fuel`, `maintenance`, `reminders`,
`currency`, `attachments`, `export`, `dashboard`, `auth`), each with its own
`models.py`/`schemas.py`/`service.py`/`router.py` — not a flat `models.py`/`routes.py`
split. `dashboard` and `export` have no models of their own; they read across the other
domains' tables. All models must be imported in both `alembic/env.py` and
`tests/conftest.py` so `SQLModel.metadata` is fully populated for migrations/tests — a new
domain module needs adding to both.

### Cross-cutting logic lives in `car/service.py`

Even though it's named for the `car` domain, `car/service.py` holds two helpers shared by
`fuel` and `maintenance`:
- `recalculate_current_mileage()` — recomputes `CarProfile.current_mileage_km` as the max
  across all fuel + service entries. Called after every create/update/delete in both
  domains so edits/deletes of the highest-mileage entry don't leave stale data (a plain
  "bump if higher" would).
- `validate_mileage_consistency()` — a new/edited entry's mileage must sit between its
  date-neighbors across *both* fuel and service history (not just its own table), raising
  `UserInputError` (→ HTTP 400) otherwise. This allows historical backfill out of chronological
  upload order while still catching typos.

User-facing rejections raise `UserInputError` (`core/errors.py`, a `ValueError` subclass with a
Czech message); one app-level handler in `main.py` turns it into a 400 `{"detail": …}`, so routers
don't wrap service calls. A plain `ValueError` is not caught and stays a 500 — raise
`UserInputError` for anything the user should see. Pydantic validators' `ValueError`s are
unaffected (they surface as 422).

Because mileage is validated to rise with date, it is also the **ordering key** for fuel and
service entries everywhere — lists, exports, charts and the dashboard activity log sort by
`mileage_km` (then `id`), never by `date`: two fill-ups on one day are common, and a date sort
leaves them in arbitrary order. The one exception is drafts (below), which lead the fuel and
service lists, newest-created first.

`CarProfile` itself is a lazily-created singleton row (`get_or_create_profile`), not a
multi-vehicle table.

### Draft entries

A fuel or service entry can be saved unfinished (`is_draft`), with `date`, `mileage_km` and the money
fields (fuel `liters`/`price_per_liter`, service `cost`) nullable. The `*Create` schemas validate it: a
draft needs at least one substantive field (fuel: mileage, liters, price, notes; service: mileage,
cost, description, notes — text counts only when non-blank; date, currency, `full_tank` and service
`type` never count), a non-draft needs every complete-entry field (both → 422) — service `cost` is optional even on a complete
entry; the dashboard counts a missing cost as 0, so its type still shows in the cost breakdown at 0 Kč. Drafts are invisible to
everything that reasons across entries: `recalculate_current_mileage`, `validate_mileage_consistency`,
the duplicate guard (neither checked on a draft save, nor matched against one), fuel consumption
(`full_to_full_intervals` callers pass non-drafts), every dashboard figure/list, and the CSV exports.
They still snapshot `exchange_rate` (the current rate while undated). Finishing a draft is a PUT with `is_draft=false`, which runs the
full duplicate + mileage validation like any save; a complete entry may also be turned back into a
draft. Lists put drafts first (newest-created, then id), with `consumption_l_per_100km` null; the
dashboard lists them in the non-period-scoped `drafts` field, linking to `/fuel?edit=<id>` or
`/maintenance?edit=<id>`. The forms have one submit button: an entry failing the full zod schema but passing the draft one
prompts "Uložit jako koncept?" (the UI calls drafts "koncept"); declining marks the missing fields.

### Duplicate-entry guard

Create and update of fuel, service and reminder entries refuse an exact repeat (`core/duplicates.py`):
fuel = same `date` + `mileage_km`; service = same date + km + `type` + description (trimmed,
whitespace-collapsed, case-insensitive; `None` == `""`); reminder = an *active* one with the same title
(normalized) + `due_date` + `due_mileage_km` (`None` == `None`; completed ones never block). On update
the entry itself is excluded. A hit raises `DuplicateEntryError`, which an app-level handler in `main.py`
maps to **409** with a Czech `detail`; `?force=true` on POST/PUT (`allow_duplicate` in the service) bypasses it.
`DuplicateEntryError` is deliberately not a `UserInputError` (400) — the frontend needs
a distinct status to offer "save anyway". The check runs *before* `validate_mileage_consistency`, so a
repeat gets the clearer message.

### Reminders: completion history

Every `POST /reminders/{id}/complete` records a `ReminderCompletion` (date, optional km, note) and
applies the roll-forward in one commit; the next due date / km is always *today* / the car's current
mileage plus the interval — never the old due values, and never the completion's own date or km,
which are history only. Creating a recurring reminder without the matching due field seeds it the
same way. The `/reminders` list orders by due date, then due km, a missing value first in each; the
dashboard keeps its by-status order. A completed non-recurring reminder can be reopened (`/reopen`, duplicate-guarded like a create, `?force=true`
bypasses). Completions are editable and deletable without touching the schedule. Completion mileage
is not validated and never feeds `recalculate_current_mileage`.

A completion may link to a `ServiceEntry` (`service_entry_id`, `ON DELETE SET NULL`, so deleting the
entry just unlinks it). The link is many-to-one: one entry may serve several completions (one garage
visit, several reminders), and `ServiceEntryRead.completions` (`{id, reminder_id, reminder_title,
date}`, one batched query) carries the reverse direction, read-only — the maintenance log shows it as
"Splněno: …" badges. A link is made in one of three ways:
- linking an existing entry while completing: the dialog's "Připojit existující" sends `service_entry_id`
  with `POST /reminders/{id}/complete`, validated before anything is written and stored in the same
  commit as the roll-forward;
- linking an existing entry later: the history item's "Připojit existující záznam" calls
  `PUT /reminder-completions/{id}/service-entry`; both pick the entry with `ServiceEntryPicker`;
- creating a new entry: the dialog's "Vytvořit nový" (or the history item's "Vytvořit servisní
  záznam") navigates to `/maintenance` with router state `linkCompletion`, the page pre-fills its create
  form, and once the entry is saved (draft or complete) it calls the same `PUT`.

Anything that changes a completion or a reminder's title also invalidates `['service-entries']`, so
the badges stay current.

`Attachment` has three nullable owner FKs (`service_entry_id`, `reminder_id`,
`reminder_completion_id`, all `ON DELETE CASCADE`) and a check constraint `ck_attachment_one_owner`
requiring exactly one. Files live in `uploads/<service_entry_id>/` (service entries, unchanged),
`uploads/reminders/<id>/` and `uploads/completions/<id>/` (`attachments/storage.py` helpers). As with
service entries, files are removed only after the DB commit that deletes their rows.

`storage.save_file` decides an upload's type from its leading bytes; the client's declared type is
ignored, so a new allowed type needs a signature in `_sniff_content_type`. Uploads are refused while the
data volume has less than `MIN_FREE_BYTES` free. Every response carries `nosniff`, and the SPA a
Content-Security-Policy (`main.py`) that allows only same-origin resources and no inline code or eval;
the browser checks fail on any violation.

### Currency: snapshot for the entry's date, not live conversion

`CurrencyRate` holds one `rate_to_czk` per non-CZK currency (CZK is always 1.0, not
stored), lazily seeded from `DEFAULT_RATES_TO_CZK` and then refreshed from the ČNB daily
fixing at most once per calendar day (`_ensure_rates_fresh`); a failed or unparseable fetch
logs a warning and keeps the cached rates, then backs off for `FETCH_RETRY_AFTER` rather than
pinning the whole day. That once-a-day check reads the newest row's `updated_at`, so seeded
rows are stamped `SEEDED_AT` (1970) instead of "now" — `updated_at` means "when ČNB last told
us this rate", and a seeded-only table must not look fresh. `parse_rates` skips a row it cannot
make sense of instead of discarding the whole fixing, and `_fetch_fixing` catches broadly
on top of that, because it runs inside entry creation and must never 500 it. Rates are
read-only to the user — there is no
`PUT`, and the fuel/maintenance forms show the rate that will be stored disabled, for information only.

`CurrencyRateDaily` is the permanent per-day cache (a whole fixing per `rate_date`), filled by the
daily refresh and by `get_fixing_rates(day)`, which fetches a missing day from ČNB. ČNB answers a
weekend/holiday with the previous fixing: for a past day that is cached under the requested day too,
but for today (the fixing appears around 14:30) or a future date only under its own date, so today is
asked again. A failed fetch caches nothing, shares the `FETCH_RETRY_AFTER` backoff, and the entry
falls back to the nearest older cached rate, then the `CurrencyRate` one.

Entries take `get_rate_for_date(currency, date)` on create, and on update only when `date` or
`currency` changes – any other edit keeps the stored rate. `GET /api/currency-rates?date=` returns the
same rates for the forms (`lib/useExchangeRate.ts`). `python -m app.currency.recalculate_rates
[--apply]` resets the stored rates of existing entries to the fixing of their date.

Every `FuelEntry`/`ServiceEntry` stores the *original* currency/amount plus a copy of the
exchange rate of its date (`exchange_rate` column), so a later
fixing never retroactively changes past dashboard totals — the dashboard
(`dashboard/service.py`) always sums the CZK-converted values using each entry's own stored
rate, never today's. When adding new money fields, follow this pattern rather than
converting on read.

### Dashboard: one period-scoped endpoint

`GET /api/dashboard?period=…` is the dashboard's only endpoint and returns everything the page
shows, so one `date.today()` scopes it all and one selector change is one refetch. `period` is
`all | ytd | 12m | year:YYYY | range:YYYY-MM-DD..YYYY-MM-DD` (default `all`, `PERIOD_PATTERN` in
`dashboard/periods.py`; anything else — including a nonexistent date or a reversed range — is a
422). `12m` is the current month plus the eleven before it; `ytd` is compared with the *same
stretch* of last year (29 Feb falls back to the 28th), not the whole year; a custom `range` is
compared with the same number of days just before it. `all` has no previous window, so no
deltas.

Two filtering rules live side by side in `get_dashboard`, on purpose: **costs filter entries** by
date, but **consumption filters intervals** — `full_to_full_intervals()` runs over the whole fuel
history, then intervals are kept by the date of the full tank that closes them. Filtering entries
first would drop an interval straddling the window start and understate the first one (a partial
fill just before the boundary goes missing). An interval therefore belongs wholly to the period it
closed in, which is also where its figure shows in the fuel log. Don't touch `fuel/service.py` to
change this; call it differently. `distance_km` starts from the newest reading *before* the window.

`car` (the odometer) and `upcoming_reminders` are deliberately *not* period-scoped; the page puts
them above the selector to say so. The selected period lives only in the URL (`?period=`), and the
query key is `['dashboard', period]`, so the log pages' `invalidateQueries(['dashboard'])` still
covers every period. Labels ("Letos", "vs. 2025") are composed on the frontend
(`lib/periods.ts`); the API returns keys and dates, never Czech text.

### Auth

Server-side session cookie only (Starlette `SessionMiddleware`, no JWT/localStorage).
`/auth/login` → Google OAuth → `/auth/callback` rejects an email Google reports as
unverified, then checks it against the `ALLOWED_EMAILS` allowlist before setting the
session. Every failure in the callback — a token exchange that raises (a refreshed or
bookmarked callback URL reuses a single-use code, a stale `state`, a cancelled consent
screen) as well as the three post-exchange rejections — redirects to `/?error=<code>`
instead of raising, because the caller is a browser following a redirect and a raw JSON
403 (or a 500) leaves it with no way back. `LoginScreen.tsx` maps the code to a Czech
message and strips the parameter; a new failure path needs an entry in both. The `CurrentUser` dependency (`core/security.py`) gates every `/api/*` route
(and `/auth/me`), and it re-checks the allowlist on *every* request, not only at login —
with no server-side session store, a login-time-only check would leave a dropped address
working until its cookie expired, and rotating `CARSTATS_SESSION_SECRET` (which signs
everyone out) would be the only way to revoke one person. Keep that re-check; it is why
the 30-day `SESSION_MAX_AGE_SECONDS` is safe to keep as long as it is.

`CARSTATS_ALLOWED_EMAILS` is a comma-separated string, not a `list[str]` field:
pydantic-settings JSON-decodes complex-typed fields from the environment and would crash
at import on `a@x.com,b@y.com`. `Settings.allowed_email_set` does the splitting, stripping
and lowercasing, so `is_email_allowed()` is a plain membership test that fails closed —
an unset or separators-only value parses to an empty set. Everyone on the list shares the
one car and dataset; there is no per-user data partitioning.

`Settings` refuses to construct unless `CARSTATS_SESSION_SECRET` is at least
`MIN_SESSION_SECRET_LENGTH` characters (`core/config.py`), so a missing or placeholder
secret crashes the app at import instead of letting anyone forge a signed session cookie.
Because every app import constructs `Settings`, `tests/conftest.py` sets a secret in
`os.environ` *above* its `from app…` imports — keep that ordering.

The cookie is `same_site="lax"`, `httponly`, capped at `SESSION_MAX_AGE_SECONDS` (30 days)
and `Secure` per `settings.session_cookie_secure`. That flag has no fixed default: it
follows the scheme of `CARSTATS_OAUTH_REDIRECT_URL` (https in production behind the tunnel,
http for local dev where a Secure cookie would never come back), and
`CARSTATS_COOKIE_SECURE` overrides it explicitly. `same_site="lax"` is the only CSRF
defence in the app — there is no CSRF token — so don't loosen it to `none`.

### Single deploy artifact: FastAPI serves the built SPA

`main.py`'s catch-all route serves real files from the Vite build (`favicon.svg`,
`manifest.webmanifest`, service worker files — anything at the dist root, not just
`/assets/*`) when they exist on disk, falling back to `index.html` for genuine client-side
routes. This check resolves the path and verifies it's still inside `frontend_dist_dir`
before serving, to prevent directory traversal via a crafted URL — don't simplify this back
to an unconditional `FileResponse(index.html)` or unguarded path join.

### Frontend: feature folders + one global error channel

`src/features/<domain>/` co-locates a domain's page + form + hooks. Shared primitives live
in `src/components/ui/`. Server state is TanStack Query; forms are react-hook-form + zod
(note the `useForm<Input, unknown, Output>` three-generic pattern in forms using
`z.coerce`/`z.preprocess` — needed because the resolver's input/output types diverge, see
`FuelForm.tsx`).

Error popups are not wired per-form: `App.tsx` configures the shared `QueryClient` with a
`MutationCache.onError` that shows a toast (`lib/toastBus.ts` + `components/ui/ToastHost.tsx`)
for every failed mutation. A new form's validation errors get this for free — no
per-mutation `onError` needed. `api/errors.ts::mutationErrorMessage` picks the text: a
Czech message for 401/404/413, otherwise the backend's `detail` verbatim, and a generic
Czech line only when the response carried no `detail` at all — a specific English message
is preferred over a generic Czech one. Backend 400 `detail`s (`UserInputError` messages) are
user-facing and must be written in Czech (see `car/service.py`, `attachments/storage.py`); a 422's `detail` is a
list of pydantic errors, which `api/client.ts` flattens into one message.

The same `MutationCache` also toasts successes: a mutation opts in with
`meta: { successMessage: '…' }` (typed in `src/types/react-query.d.ts`) — don't call
`emitSuccessToast` from per-mutation `onSuccess`. The create/update mutations of fuel, service and
reminders also set `meta.confirmsDuplicate`, which makes the cache skip the toast for a 409; their pages
wrap the submit in `lib/submitConfirmingDuplicate.ts`, which on a 409 asks "… Přesto uložit?" via
`confirmDialog` and resubmits with `force` (the mutation variables carry `force`; the API modules append
`?force=true`). A cancel rethrows, so the form keeps its input. The forms also treat react-hook-form's
`isSubmitting` as busy, which covers the async-validation window before the mutation's `isPending`.

The fuel and service logs filter on the client (`lib/useLogFilters.ts`): consumption comes from the
whole history, so a server-side filter would understate the first interval in a period. The state lives only
in the URL (`period`, as on the dashboard, and the service log's comma-separated `type`); unknown values are
dropped. Writes go through one `setSearchParams` call carrying `location.state` (the maintenance page's
pending `linkCompletion` lives there), replacing the history entry when state is present. Drafts are never
filtered and counts cover completed entries only. `periodWindow()` in `lib/periods.ts` mirrors
`dashboard/periods.py::parse_period` and must change together with it.

Failed *reads* don't toast: each page renders `components/ui/LoadingState` /
`ErrorState` (with a retry button calling `refetch`) off the query's `isPending` /
`isError` — use `isPending`, not `isLoading`, or a failed query shows "Načítám…" forever.
Queries retry once, only on a network error or 5xx. A 401 from any query or mutation
clears the cached `['auth', 'me']`, which drops the user back on the login screen.

The forms hand `onSubmit` the mutation *promise* (`mutateAsync`) and clear themselves only
once it resolves, so a rejected entry stays on screen to be corrected — don't go back to
`mutate` + an unconditional `reset()`.

### Tests

Write tests first: for every feature or bug fix, add the test cases (`backend/tests/` for the API,
`e2e/tests/` for the UI), run them and confirm they fail because the behaviour is missing – not on a
setup or import error – then implement until they pass. A UI test that stops at the first missing
element proves nothing about its later checks, so break each covered behaviour temporarily and
confirm its check fails. Tests guarding behaviour that already works (e.g. before a refactor) should
pass both before and after. Report the failing and the passing run.

`backend/tests/conftest.py` gives each test a fresh temp-file SQLite DB via the `client`
(authenticated) and `anon_client` (unauthenticated, for 401 checks) fixtures — tests never
touch the real dev `data/carstats.db`.

SQLite FK enforcement is per-engine, via `enable_sqlite_foreign_keys()` in
`core/database.py`; any new engine (including a test fixture's) must call it, or
`ON DELETE CASCADE` silently does nothing. Alembic's engine deliberately does not.

## Deployment

Single Docker image (multi-stage: Node build → Python runtime) serving both the API and
the built frontend from one process, built by CI and pushed to the public
`ghcr.io/lousapetr/carstats`, deployed via `docker-compose.yml` (app + `cloudflared`)
to an Oracle Cloud "Always Free" VM, tunneled through Cloudflare for HTTPS with no open
ports. CI (`.github/workflows/ci.yml`) runs on every push and PR: `backend` (lint/type-check/tests),
`frontend` (lint/build), `e2e` (`./e2e/run.sh`) and `docker`, which runs after the other three and
builds the production image with `pull: true` (so a Dockerfile base image drifting from
`.python-version`/`.nvmrc` fails there); on `main` it pushes `:<sha>`, `:<sha>-<date>` and `:main`, on
other refs it only builds. A weekly scheduled run rebuilds `main` so patched base images land without
commits, republishing the same `:<sha>`. `deploy.sh` on the VM fetches the upstream branch, asks the
public GitHub API (unauthenticated) for that commit's check runs and refuses unless all have
completed without failure — still running or not started counts as a refusal — then pulls
`:<sha>` (always, even if HEAD didn't move; a missing image is a refusal), fast-forwards, pins the tag in
the untracked `docker-compose.override.yml` and restarts via `docker compose`. Nothing is built on the
VM; `--force` skips the CI check and builds locally only if the image is missing. The image is public:
never add a build `ARG`/`COPY` that carries a secret, and keep CI building from a clean checkout. The backend job has no frontend build, so the SPA-serving tests in `test_main.py` skip or run weakened there.
Dependabot (`.github/dependabot.yml`) opens weekly grouped updates. SQLite DB and
uploaded attachments live in the `carstats_data` Docker volume, surviving redeploys.
`docker/entrypoint.sh` snapshots the DB there before applying pending migrations
(`pre-migration.db`, timestamped once they succeed, newest five kept). The
image sets `TZ=Europe/Prague` (with `tzdata` installed), so `date.today()` — which drives
reminder due dates and the dashboard's relative periods — turns over at Czech midnight;
stored timestamps are all explicit `datetime.now(UTC)` and unaffected. Tool versions have one
source each: Python `backend/.python-version`, Node `frontend/.nvmrc`, uv the Dockerfile's `uv`
stage (CI installs the same version; `required-version` in `backend/pyproject.toml` is only a
floor). The frontend's `preinstall` script makes `npm ci`/`npm install` refuse a Node major other
than `.nvmrc`'s. Full
one-time setup steps (Google OAuth client, Cloudflare Tunnel, secrets) are in `README.md`.
