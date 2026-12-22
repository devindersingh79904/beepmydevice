# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

BeepMyDevice makes any device on a home WiFi ring, regardless of which account
it is signed in to. Apple Find My and Google Find My Device group devices by
**account**; this groups them by **network**. That one substitution is both the
product differentiator and the security model.

**Phase 1 is all but complete.** The backend serves thirty-four HTTP endpoints
(auth 12, devices 8, alerts 4, networks 10) plus `GET`/`HEAD /health`, the
readiness probe `/health/ready` and the status WebSocket; the frontend has every screen from the design canvas wired to
real services, contexts and hooks, with both native projects generated and
configured. What remains is owner work (legal text, deploy, Play Console),
checks on physical devices, design decisions and the Phase 2 limits, all listed
in `PENDING.md`; no code-fixable audit row is open.

Last run on 2026-12-22 (Windows, Python 3.12, Node, PostgreSQL 17), all green:

| Suite | Result |
|---|---|
| Backend | 698 passed · coverage 95% · `mypy` clean (69 files) · `pylint` 10.00 · `black --check` clean · `alembic upgrade head` / `check` / `downgrade base` / `upgrade head` clean |
| Frontend | 581 passed (20 suites) · coverage 91.5% statements, thresholds met · `tsc` clean · `eslint` 0 errors, 0 warnings |
| Web | 300 passed (40 files) · `tsc` clean · `eslint --max-warnings 0` clean · `npm run build` clean |

[`docs/FEATURES.md`](docs/FEATURES.md) lists every feature as done / partial /
missing with evidence; [`docs/AUDIT.md`](docs/AUDIT.md) is the single register
of findings.

What is left is in [`PENDING.md`](PENDING.md), which lists open items only, and
the release verdict is in
[`PRODUCTION_READINESS_REPORT.md`](PRODUCTION_READINESS_REPORT.md). Production
runs `97f3168` since 2026-12-22 (DEP-001 closed). EasyPanel deploys only when
Deploy is clicked, so later commits are not live until then: backend first.

Android has been run on real hardware. The app registers, heartbeats, and
receives an alert sent from the web dashboard against the live API; Firebase is
configured and push works. iOS has never been run at all, and a passing suite
is not the same claim.

Docstrings are still the specification — where one describes behaviour, the
code is expected to match it, and a change to either should change both.

## Stack

| Deployable | Stack | Tests |
|---|---|---|
| `backend/` | Python 3.11/3.12, FastAPI, SQLAlchemy 2.0 (sync, behind `run_blocking`), Alembic, PostgreSQL 17, PyJWT, bcrypt, firebase-admin (FCM), httpx (APNs) | pytest against real PostgreSQL; `pyproject.toml` holds black/mypy/pylint/pytest/coverage config (`fail_under = 70`) |
| `frontend/` | React Native 0.88.1 (New Architecture, Hermes), TypeScript strict, React Navigation 7, axios, `@react-native-firebase/messaging`, react-native-keychain (session in the Android Keystore), react-native-zeroconf, `@react-native-community/netinfo`; ringing is native (`AlertAlarm.kt`); react-native-web + Vite for the review-only browser build | Jest (`jest.setup.js`, tests in `frontend/__tests__/`) |
| `web/` | React 18, Vite 5, react-router-dom 7, axios; nginx in its Docker image | Vitest + Testing Library (jsdom) |

## Folder map

```
backend/
  src/main.py            app, CORS, logging middleware, validation→envelope mapping, /health
  src/config.py          pydantic settings from backend/.env (SECRET_KEY guard)
  src/routes/            auth.py, devices.py, alerts.py, networks.py, websocket.py   (HTTP only)
  src/services/          auth, password(s), session, device, device_registration, device_details,
                         device_identity, device_tokens, network, network_record, invite,
                         membership, alert (checks + records), alert_dispatch (send end to end),
                         alert_ledger, alert_receipts, alert_history, discovery,
                         notification + fcm_sender/apns_sender/push_types, websocket_manager,
                         readiness (/health/ready), factories (service wiring)
  src/models/            user, auth_session, wifi_network, network_bssid, network_member,
                         network_invite, device, discovered_device, alert_log (+ AlertDelivery),
                         checks (CHECK constraints from the enums)
  src/schemas/           pydantic request/response models
  src/middleware/        auth_middleware.py (user/device/guest tokens), logging_middleware.py,
                         rate_limit.py
  src/utils/             constants (+ ErrorCode, MSG_*), responses, errors (api_error), concurrency,
                         validators, logger, email, rate_limit
  migrations/versions/   eighteen Alembic revisions, 0001–0018, head 0018
  tests/                 conftest.py + 25 test_*.py files (test_code_size.py enforces the size rules)
  docker/                docker-compose.yml (db + api + web), entrypoint.sh
  Dockerfile, scripts/   image; init_db.py (create_all), seed_data.py (one admin + network + devices, random password); dev/test only
frontend/
  src/screens/{AuthStack,AppStack,Consent}/   navigation/ Root/Consent/Auth/App navigators;
                                      AppStack/settings/ holds Settings sections (NetworkSection)
  src/hooks/ context/ services/       layers below screens; services/discovery.ts is the WiFi scan
  src/utils/api-client.ts             the one axios instance; utils/constants.ts holds API_ROUTES
  src/styles/colors.ts                palette mirrored by web/src/styles/tokens.css
  __tests__/                          Jest suites
  android/ ios/                       native projects, RN 0.88 (only Android has run)
  web/                                Vite config + shims for the review-only browser build
  docs/design/                        the design canvas (authority for every screen)
web/
  src/pages/ contexts/ hooks/ services/ components/ utils/ styles/ constants/
  src/utils/devices.ts, alerts.ts     pure selectors (isAlertable, status frames, filters); services do I/O only
  templates/default.conf.template     nginx: serves dist/, proxies /api/v1/ and /ws/ to the API
docs/                    working docs (index: docs/README.md) plus original planning specs
design/                  design-decision notes
.github/workflows.disabled/   backend-tests, frontend-tests, deploy -- staged, not run
.claude/skills/          beepmydevice-backend / -frontend skills
```

The backend has **no `/api/v1` prefix** — routes are `/auth/...`, `/devices/...`,
`/alerts/...`, `/ws/status`. The dashboard calls `/api/v1/...` and its proxy
strips the prefix (`web/vite.config.ts`, `web/templates/default.conf.template`).

## Commands

```bash
# Backend (from backend/) -- first time:
py -3.12 -m venv .venv && .venv/Scripts/activate   # 3.11 also fine; NOT 3.13+
pip install -r requirements.txt
cp .env.example .env                    # then set a real SECRET_KEY and DATABASE_URL
docker compose -f docker/docker-compose.yml up -d db
python -m alembic upgrade head

uvicorn src.main:app --reload --workers 1   # dev server, Swagger at /docs, /health
pytest                                  # all tests
pytest tests/test_alerts.py::TestAlertAuthorization::test_name   # one test
pytest --cov=src --cov-report=term-missing
black src/ && pylint src/ && mypy src/
python -m alembic revision --autogenerate -m "msg" && python -m alembic upgrade head
cd docker && docker compose up --build  # API + PostgreSQL together

# Frontend (from frontend/)
npm start                               # Metro bundler
npm run ios | npm run android          # android builds with JDK 17+ (Gradle 9.4.1); ios needs a Mac
npm run build:android                   # gradlew assembleRelease (APK)
npm run bundle:android                  # gradlew bundleRelease (the AAB Play takes)
npm run legal:sync                      # copy web/legal/documents.json into the app
npm run web                             # the app itself on web via Vite, port 19006
npm test                                # jest
npm run test:coverage                   # jest --coverage, enforces thresholds
npm test -- hooks.test.ts               # one file
npm test -- -t "auto-clears errors"     # one test
npm run typecheck && npm run lint       # type-aware eslint src/; errors fail it (0 warnings today;
                                        # max-lines-per-function is a warning here, an error on web)
# npm run windows / npm run macos exist but cannot succeed: there is no native project.

# Web dashboard (from web/)
npm run dev                             # port 3000, proxies /api/v1 and /ws to :8000
npm test && npm run typecheck && npm run lint
npm run build                           # typechecks, then bundles
npm run build:release                   # legal:check first: fails while legal placeholders remain
docker build -t beepmydevice-web .      # its own Dockerfile (runs build:release); nginx serves dist/
```

The backend refuses to start while `SECRET_KEY` is still the `.env.example`
placeholder — that is a deliberate guard, not a bug.

Use **Python 3.11 or 3.12**; several pins have no wheels for 3.13+. The test
suite needs PostgreSQL: `docker compose -f docker/docker-compose.yml up -d db`
(from `backend/`). Run the API with `--workers 1` (see the WebSocket note below).

Things about the test setup that are easy to miss:

- The suite builds its schema with `Base.metadata.create_all`
  (`tests/conftest.py`), not Alembic, in a database named `<dev db>_test` that
  it creates itself. Migrations are only exercised by running `alembic`.
- **If PostgreSQL is unreachable the whole suite is skipped, not failed**
  (`conftest.py`, `pytest.skip(..., allow_module_level=True)`). "No failures"
  is not "passed" — check the count says 698 passed.
- Every test has a `pytest-timeout` limit (120 s, `pyproject.toml`), and
  WebSocket frames are read through `conftest.receive_frame`, which fails after
  10 s: a missing frame is a failure, not a hung run (BE-028). Install from
  `requirements.txt` so `pytest-timeout` is there.
- `TEST_DATABASE_URL` overrides the derived test URL. Use it when port 5432 is
  taken by another project's PostgreSQL, e.g. run a throwaway
  `postgres:17-alpine` on 5433 and point `TEST_DATABASE_URL` (and
  `DATABASE_URL`, for alembic) at `127.0.0.1:5433`.
- `npm ci` in `frontend/` and `web/` warns that esbuild's postinstall script
  was not approved (`allow-scripts`); tests and `vite build` still work.
- The session dependency (`src/database.py`) rolls back an expected 4xx without
  logging it; ERROR with a traceback there means a real fault.

**CI is deliberately off.** All four workflows (`backend-tests.yml`,
`frontend-tests.yml`, `web-tests.yml`, `deploy.yml`) are staged in
`.github/workflows.disabled/`, which GitHub ignores. They are kept current --
`backend-tests.yml` has its PostgreSQL service and an `alembic upgrade head`
step -- but they do not run. **Do not move them into `.github/workflows/`
unless explicitly asked**, and treat a task list that merely mentions "CI" as
not being that ask.

## Architecture

Three deployables, one repo. All enforce a strict one-directional layering:

```
backend/    routes/ → services/ → models/      Python 3.11, FastAPI, SQLAlchemy 2.0, PostgreSQL
frontend/   screens/ → hooks/ → services/ → api-client    React Native 0.88, TypeScript strict
web/        pages/ → hooks+contexts/ → services/ → api-client   React 18 + Vite, TypeScript strict
```

`web/` is the admin dashboard, built from
`frontend/docs/design/web/Web Dashboard.dc.html`. It speaks the same endpoints
and reuses none of the mobile code: a React Native bundle and a Vite
bundle cannot share modules without dragging Metro's resolution into the web
build. What must not diverge is guarded instead — `web/src/styles/tokens.test.ts`
fails if the palette drifts from `frontend/src/styles/colors.ts`.

`frontend/` also builds for the browser (`npm run web`, port 19006) via
react-native-web and the shims in `frontend/web/shims/`. **That build cannot
register a device or receive an alert** — no browser exposes a WiFi BSSID, and
the BSSID is the alert group's identity. It is for reviewing the mobile screens
on a desktop, not for use. The dashboard is the supported browser experience.

Nothing calls upward. Backend services import no FastAPI or Starlette symbols
(`websocket_manager` takes any object matching its `StatusSocket` protocol) and
raise domain exceptions (`LookupError`, `PermissionError`, `ValueError`, and
subclasses) that routes translate into error codes through
`src/utils/errors.py::api_error` — that is what keeps the domain reusable and
testable without an HTTP client. On the frontend, a screen never imports axios.

Tables: `users` → `wifi_networks` → `devices`, plus `alert_logs` (with one
`alert_deliveries` row per target), `auth_sessions`, `discovered_devices`, `network_bssids`, `network_members` and
`network_invites`. A network is identified by its **admin plus its BSSID**
(`UNIQUE (user_id, mac_address)`), never by the BSSID alone: two accounts on
one router get two separate groups. Every BSSID of a network (second band, mesh
nodes, adopted when a member device registers from one with the same SSID) is a
`network_bssids` row keyed `(user_id, mac_address)`. **Joining a network you do
not administer needs a single-use invite from its admin** (decision D1 in
`docs/AUDIT.md`); a guest cannot register without one. The device list, the
whole-network alert and discovery all resolve the caller's network through
`current_network_id` (their oldest administered network), so they never
disagree.

**A `discovered_device` is not a `Device`.** It is something a phone reported
seeing on the network — a TV, a printer, a router — with no push token, no
status, and no way to be alerted. The two are separate tables so that a Send
alert button can never appear over a printer.

Alerts go **out through FCM/APNs**, not over the local network. The server is a
cloud relay; there is no hub in the home. WiFi is an identity check, never a
transport.

**The server cannot see the home network, and this catches people out.** WiFi
discovery therefore runs on the *phone* — `frontend/src/services/discovery.ts`
— which posts what it found to `POST /devices/scan`. An `arp-scan` or subnet
sweep written into the backend enumerates the hosting provider's datacenter,
returns other tenants' machines, and never sees a single device of the user's.
If a task describes scanning from the backend, that is the thing to fix in it
before anything else.

Discovery is also partial by nature, and the UI must not claim otherwise: mDNS
finds only what advertises (TVs, printers, speakers, cast targets) and the
sweep finds only what answers on a port. Neither sees a phone or a laptop.

## The rules that are easy to break

**The WiFi MAC is the trust boundary.** `POST /alerts/send` hands the request
to `AlertDispatcher` (`services/alert_dispatch.py`), which first runs
`AlertService.resolve_targets`, three checks in order — all targets share one
`wifi_id`, the sender is that network's admin or a member of it (decision D12),
no target has left the network. Any failure aborts the whole request before
anything is written or pushed; authorization is all-or-nothing. Only then does
`open_alert` write the `alert_logs` row and one PENDING `alert_deliveries` row
per target and commit, so the push can carry `alert_id`. The fan-out gets plain
`PushTarget` snapshots and a session-less notifier (a Session is not
thread-safe), and `record_outcomes` stores each target's result: SENT, FAILED,
or SUPPRESSED when its owner turned notifications off (`ALERT_006`). Delivery is
therefore per device: the alert is RECEIVED once any target acknowledged, SENT
if any push was accepted, otherwise FAILED. A phone
that receives the push acknowledges it with `POST /alerts/{alert_id}/received`
(PENDING/SENT → RECEIVED), and a periodic sweep fails deliveries left PENDING by
a lost send. A heartbeat reporting a MAC outside the device's
network (neither its MAC nor an alias) sets status `UNKNOWN`, not `ONLINE`, and
`UNKNOWN` devices must not be alertable. Placeholder BSSIDs such as
`02:00:00:00:00:00` are rejected on both sides, on register, heartbeat and
scan alike; the backend matches the whole value (`validate_bssid`, `fullmatch`),
so surrounding whitespace or a trailing newline is refused, not stripped
(AUDIT R-002). Changes near this path need
matching cases in `tests/test_alerts.py::TestAlertAuthorization`.

`UNKNOWN` is the *only* status that blocks an alert. `OFFLINE` does not:
alerts travel through FCM and APNs, which deliver to a phone that is asleep,
locked, or has not opened the app in a week, and every phone stops heartbeating
within `OFFLINE_THRESHOLD_SECONDS` of being put down. Requiring `ONLINE` meant
a device could only be beeped while somebody was already holding it — the one
case where nobody needs to. Liveness and membership are different questions and
only membership is a security one. `is_alertable` is mirrored in
`web/src/utils/devices.ts` and `frontend/src/utils/helpers.ts`; all
three change together.

Note the check that is deliberately absent: targets need **not** be owned by
the sender. Guest devices have no owner at all, so shared network membership
carries the whole boundary. Ownership is required only of the sender.

**Guests.** `devices.user_id` is nullable; null means a guest that
auto-registered with no account. A guest receives alerts, appears in the
admin's list badged "Guest", and can do nothing else — it holds a device token
scoped to one `device_id` that authorises only its own heartbeat, so it cannot
list devices or authenticate at the alert endpoint. `is_guest` is derived from
`user_id IS NULL`, never stored, so the two cannot disagree. The greyed alert
button in the UI is presentation; the real control is the missing user token.

**Never block the event loop.** Handlers are `async def`. SQLAlchemy sync
sessions, bcrypt and the push SDKs all block, and one blocking call stalls every
concurrent request — with every device heartbeating every 30 seconds, that is
not hypothetical. Wrap them in `src.utils.concurrency.run_blocking`; use
`gather_with_limit` for push fan-out.

**Commit before the response.** Depend on the session only as
`Depends(get_db, scope="function")`. FastAPI's default scope commits after the
response is sent, so a client can read before its own write, or be told a failed
one worked (BE-031). `tests/test_commit_before_response.py` checks every route.

**One response envelope.** Build every response via
`src.utils.responses.success_response` / `error_response`. `errors` is always an
array. Pagination goes under `data.pagination`.

**One axios instance per app.** `frontend/src/utils/api-client.ts` and
`web/src/utils/api-client.ts` are deliberate mirrors: the same envelope
handling, proactive refresh, single-flight refresh and one replay after
`AUTH_002`. They differ in where the tokens are stored (Keystore/Keychain via
`utils/credentials.ts` on the phone, localStorage on the web), where
configuration comes from, and in what only the web needs: dashboard tabs share
one session through localStorage and a refresh token is single-use, so the web
client refreshes under a lock every tab shares (`web/src/utils/refresh-lock.ts`,
Web Locks with a localStorage-lease fallback), re-reads a token another tab
already rotated, and records on each request whose session it was made under
(`sessionUserId`), so a request outlived by another tab signing in as someone
else is never sent or replayed, and its refresh never writes tokens over the
new session.

A refresh token is single-use, with one exception: a retry of the secret the
last rotation superseded, within `REFRESH_REUSE_GRACE_SECONDS` (60), gets the
same pair back, because its response was lost (FEAT-003). Successors are
HMAC-derived under a subkey of `SECRET_KEY`, so rotating `SECRET_KEY` turns any
retry spanning the rotation into reuse, which ends that session; any other
reuse ends the session too.

Within either app there is exactly one. A second instance or a bare `fetch`
bypasses the interceptors and sends requests with no auth token and no
correlation ID. Every path comes from `API_ROUTES` in `utils/constants.ts` —
no URL strings at call sites.

**The design system must not fork.** The palette exists twice — as CSS custom
properties in `web/src/styles/tokens.css` and as a TypeScript object in
`frontend/src/styles/colors.ts`, because React Native has no `oklch()` and no
stylesheet to read variables from. `web/src/styles/tokens.test.ts` reads the
mobile file and fails the build if any shared value differs. Zero corner radius
is part of that contract, not a preference.

**Shared constants change in pairs.** `HEARTBEAT_INTERVAL_SECONDS` ↔
`HEARTBEAT_INTERVAL_MS`, page sizes, and the error-code vocabulary all exist on
both sides and are marked as such.

**Error codes are a public contract.** `AUTH_*`, `DEVICE_*`, `ALERT_*`, `VAL_*`,
`INVITE_*`, `NETWORK_*`, `RATE_001`, plus `DB_001` / `PUSH_001` / `SYS_001`.
Never renumber; append. Both clients branch the same way (decision D4,
`isAuthError` in each `types/api.ts`): only `AUTH_002` after a refused refresh
and `AUTH_003` without a `field` end the session, and those are not shown, since
the user is already on the way to sign-in. Every other `AUTH_*` (a wrong
password `AUTH_001`, a refused `AUTH_004`) is an ordinary banner. `VAL_*` on a
field the screen draws highlights that field; everything else is a banner that
auto-closes after 5 seconds. Render every entry in the array, not just the
first.

**WebSocket close 4001 means stop.** A session holds at most
`WS_MAX_SOCKETS_PER_SESSION` (10) sockets; one more evicts its oldest with
`WS_SUPERSEDED` = 4001 (mirrored in both apps' `utils/constants.ts`). Neither
client may reconnect on it, or two tabs at the cap evict each other forever:
the web shows live updates paused with a Reconnect button, the phone reopens
only on foreground or pull-to-refresh. Every other close is reconnected with
backoff.

**Correlation IDs.** One UUID per client session in `X-Correlation-ID`; the
backend binds it to a `ContextVar` so every log line carries it. Never pass one
as an argument just to log it.

## Known limits, already decided

`WebSocketManager` holds connections, and the rate limiter its counters, in
process memory, so the API must run a **single Uvicorn worker** until Redis
pub/sub lands in Phase 2 — with multiple workers, status silently stops
updating for some users and every limit is multiplied by the worker count.
Sessions are already in the database. Sync SQLAlchemy stays
until an end-to-end async migration; a file-by-file mix would be worse than
either alone.

## Documentation

`docs/README.md` is the index. `docs/FEATURES.md` is the feature inventory with
status and evidence; `docs/AUDIT.md` is the single register of findings (IDs
`BE-`/`FE-`/`DB-`/`SEC-`/`TEST-`/`DOC-`/`MIG-`/`REL-`/`FEAT-`/`DEP-`/`PLAY-`/`QUAL-`/`R-`), updated in place rather than
restated elsewhere. `docs/ARCHITECTURE.md` covers design,
`docs/API.md` the endpoints and error table, `docs/CODING_STANDARDS.md` the
cross-cutting contract. Per-side rules live in `backend/docs/CODING_STYLE.md`
and `frontend/docs/CODING_STYLE.md`, wired into skills in `.claude/skills/`.
`frontend/docs/design/` holds the design canvas, which is the authority for
what every screen looks like — read it before changing one.

Where planning docs conflict with these, the working docs win. One resolved
conflict: `CODING_STANDARDS.md` §5 shows `pagination` beside `data`; every other
example nests it as `data.pagination`, which is what the code implements.

## Conventions

Python: type hints on every parameter and return (`mypy` runs with
`disallow_untyped_defs`), functions under 20 lines, classes under 200, no magic
numbers — constants in `src/utils/constants.py`. Services take dependencies as
constructor arguments.

TypeScript: `strict`, no `any` (ESLint error), explicit return types including
components. Constants in `utils/constants.ts`; styling only via `theme`.

Commits: `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`.
Branches: `feature/…`, `bugfix/…`, `docs/…`, `hotfix/…`. Default branch is
`master`.
