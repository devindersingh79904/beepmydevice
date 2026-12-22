# Production readiness report: BeepMyDevice (Android + API + web dashboard)

Reviewed 2026-12-13 at `master` / `aac5070`, plus one uncommitted fix (R-001, below).
Scope: `backend/`, `frontend/` (React Native, Android), `web/`, and the working docs.
Every finding has an ID in [`docs/AUDIT.md`](docs/AUDIT.md), the single findings
register; open items are listed in [`PENDING.md`](PENDING.md).

> **Status update, 2026-12-14 (branch `dev`, Jira `BMD-2`–`BMD-6` `Done`).**
> All remaining code-fixable items (`BMD-2` iOS APNs token, `BMD-3` mobile
> "Alert All" `FEAT-015`, `BMD-4` profile `display_name` API + web UI `FEAT-008`
> + migration `0018`, `BMD-5` Redis pub/sub & rate-limit backend hooks, and
> `BMD-6` staged `web-tests.yml` + compose `CORS_ORIGINS` default) are now
> implemented, tested, strict-reviewed, QA-verified (including live Playwright
> E2 on `BMD-4`), and merged into `dev`. **Zero engineering items remain.**
> Only owner-only release blockers (**B1** deploy `dev`/HEAD with migrations
> through `0018`, **B2**/`BMD-1` legal placeholders in `web/legal/documents.json`,
> **B5** Play Console signing & listing) prevent immediate store submission.
>
> **Status update, 2026-12-13 (end of day, branch `fix/pending-items`,
> uncommitted).** The sections below are the review as written. Since then, in
> the working tree: blockers **B3** (R-002), **B4** (R-004) and the code half of
> **B6** (R-009) are fixed, as are R-005 through R-016. The `fix/pending-items`
> branch then closed every PENDING item that code could close: alert receipts
> and per-device outcomes (`alert_deliveries`, `POST /alerts/{alert_id}/received`,
> `ALERT_006`–`ALERT_008`, migration `0013` with CHECK constraints), the
> minimum-app-version prompt, `HEAD /health` and the app's offline banner,
> per-address limits behind two proxies and per-/64 for IPv6, the web dashboard's
> cross-tab session lock, and the mobile and web error-display fixes; see the
> `fix/pending-items` entry in the AUDIT batch log. The release builds of the
> dashboard now refuse to build while legal placeholders remain (R-003's code
> half). A second batch on the same branch (uncommitted on top of `2f96281`)
> closed the rest of the code-fixable rows: the network record and rename in
> the API and both apps (FEAT-009), the phone's discovered-devices screen
> (FEAT-007), web device details (FEAT-013), the refresh reuse grace window
> (FEAT-003), the per-session WebSocket cap with close code 4001 (BE-030),
> `/health/ready` (DEP-013), the native ring fallback (REL-027, unit-tested
> only), compose image tags, log rotation and limits (DEP-002, DEP-018), SEC-007,
> SEC-020, BE-027, BE-028, DB-010, DB-014 and the code-quality refactors;
> migrations `0014`–`0017`. Suites now: backend 656 (coverage 94.6%), mobile
> 578 (20 suites, lint 0 warnings), web 299 (40 files); lint, type checks and
> the Alembic round trip (head `0017`) clean. **B1** (production behind HEAD), **B2** (the legal text itself) and
> **B5** (signing and Play Console) are owner work and still stand, so the
> verdict is still **NO-GO**. `PENDING.md` lists what is open and
> `docs/AUDIT.md` is current.
>
> **Update 2026-12-22.** An end-to-end run on two emulators, the local API and
> the web dashboard found and closed BE-031 (a success was answered before it
> was saved) and FE-020 (dashboard actions off screen on phones and tablets).
> Web invite, guest join, web alert, ring and "Received" all worked, also with
> the app closed. Suites: backend 697, mobile 581, web 300; Alembic head `0018`.
> B1 closed the same day: production runs `97f3168`, with the legal
> placeholders showing and no SMTP (DEP-021). Still **NO-GO** for the Play
> release until B2 and B5 are done.

How each claim was established:

- **Live**: reproduced. This means a local API at HEAD on PostgreSQL 17, the
  `beepmydevice` emulator (Android 17, API 37, Google Play image), or the
  production hosts.
- **Read**: found in code and not exercised.
- **Reviewer**: from one of three independent read-only code reviews (backend,
  mobile, web/docs). Their high-severity claims were re-checked in code before
  being filed.

---

## 1. Go / No-Go verdict

**NO-GO.** The code base is in good shape:

- 832 automated tests pass (backend 377, mobile 337, web 118).
- Linters and type checkers are clean.
- No secrets are committed, and no production npm or pip vulnerabilities are known.
- The core loop works end to end on an emulator: sign up, register, beep the phone
  through real FCM, invite, join as a guest, delete account.

It is still not deployable or submittable:

- **Production does not run this code.** `api.beepmydevice.com` returns 404 for
  `/auth/refresh`, `DELETE /auth/account` and `/networks/*` (checked live), so a
  HEAD build of the app would break against it, and Play's account-deletion
  requirement cannot be met.
- **The live privacy policy, terms and deletion pages still show placeholders**
  such as `[CONTACT EMAIL]` and `[OPERATOR LEGAL NAME]`.
- **A trust-boundary check can be bypassed.** A placeholder BSSID with a trailing
  newline is accepted and creates a network (checked live).
- **Password-reset email is sent over SMTP STARTTLS without certificate
  verification.**
- **The Play-side prerequisites do not exist yet:** an upload key, Play App Signing,
  the store listing assets, the Data safety form and a reviewer account.

Fix blockers B1–B6 in section 2 and run one internal-testing pass of the signed AAB
on a physical phone. After that this becomes a **Go** for internal and closed
testing.

---

## 2. Blockers (must fix before any deploy or submission)

| # | Blocker | Evidence | ID |
|---|---|---|---|
| B1 | **Production backend is behind HEAD.** Several routes the app calls do not exist in production, and Play's in-app and web account-deletion requirement is unmet there. | Live, 2026-12-13: `POST /auth/refresh`, `DELETE /auth/account`, `POST /auth/terms` and `GET /networks/invites` all return 404 on `api.beepmydevice.com`. The local API at HEAD returns 401/422 for the same routes (they exist). `/health` reports `environment: production`. | DEP-001 |
| B2 | **The live legal pages contain placeholders.** No operator name, no contact email for privacy or deletion requests, and no retention number. A Play privacy-policy URL must identify the developer and work as published. | Live: `app.beepmydevice.com/privacy` has 3 placeholders, `/terms` 2, `/delete-account` 2. Source: `web/legal/documents.json:7-11`. Nothing fails the build. | R-003 |
| B3 | **The placeholder-BSSID check can be bypassed.** CLAUDE.md requires placeholder BSSIDs to be rejected because the BSSID is the alert group's identity. | Live: `wifi_mac: "02:00:00:00:00:00"` → 422 `VAL_002`, but `"02:00:00:00:00:00\n"` → **201**, stored as an 18-character network MAC. Cause: `backend/src/utils/validators.py:7` (`$`) with `.match` at `:26`. `ScanSubmission.wifi_mac` has no placeholder check at all. | R-002 |
| B4 | **Password-reset email is sent over unverified TLS.** A machine-in-the-middle on the API→SMTP path can read the reset links (account takeover) and the SMTP password. | Read: `backend/src/utils/email.py:46` calls `server.starttls()` without a context. CPython then uses `_create_stdlib_context()`, which checks neither the certificate nor the hostname. The production guard also accepts `SMTP_USE_TLS=False`. | R-004 |
| B5 | **No release signing identity and no Play Console setup.** There is no upload keystore and no Play App Signing enrollment. There is also no listing (512 px opaque icon, 1024×500 feature graphic, screenshots), no Data safety form, no content rating and no reviewer account. | Live: the only `app-release.aab` (2026-12-06, 46.6 MB) is signed by `CN=M2b Throwaway`, and that certificate expired on 2026-12-07. The Gradle guard correctly refuses an unsigned or debug-signed release (`frontend/android/app/build.gradle`, `releaseSigningNames`). Everything else is owner-only work. | M-P0-1…3 (RELEASE_READINESS) |
| B6 | **Standing rule: a seeded password of `123` must never exist in production or staging with real data.** | Today there is **no** seeded account of any kind. `backend/scripts/seed_data.py:18` only raises `NotImplementedError`, so there is nothing to gate yet. It becomes a blocker the moment that script is implemented without a hard `ENVIRONMENT != production` refusal. The server also rejects `123` outright (`MIN_PASSWORD_LENGTH = 8`; live: `422 VAL_004`). | R-009 |

Near-blockers to fix in the same pass. They are not proven in production, but each
can break a core flow:

- **R-005, push fan-out.** The fan-out shares one SQLAlchemy `Session` across up to
  10 threads. `notification_service.py:293` lazy-loads `device.user` inside
  `gather_with_limit` (`routes/alerts.py:76`). An alert to several owned devices can
  500 after some pushes have already gone out, leaving no `alert_logs` row.
- **FEAT-020, crash reporting.** There is none: no Crashlytics or Sentry, and no
  global JS error handler. The only crash signal after launch would be Play Vitals,
  with unsymbolicated native frames (PLAY-033).

---

## 3. Code review findings

### 3.1 Secrets and config

- **No committed secrets** (live): tracked files and full history.
  - Only `*.example*` templates and the standard public `debug.keystore` (password
    `android`, debug builds only) are tracked.
  - `backend/.env`, `frontend/.env`, `web/.env` and `google-services.json` are
    gitignored (`.gitignore:4`, `:121`).
  - `git log --all --diff-filter=A` shows no real `.env`, `.jks`, `.p8` or
    service-account file was ever added.
- **Environment separation is enforced, not conventional** (reviewer, then read):
  - `ENVIRONMENT` is an enum (`development` / `test` / `production`) and defaults to
    `production`. Any other value refuses to start.
  - Production refuses to start without Firebase, SMTP, a SECRET_KEY of at least
    32 bytes, a non-DEBUG log level, and a CORS list free of `*`/localhost
    (`backend/src/config.py:110-156`).
  - `/docs`, `/redoc` and `/openapi.json` are off in production. Live:
    `api.beepmydevice.com/docs` → 404.
- **Gap:** the production guard does not require `SMTP_USE_TLS` (B4), and it does
  not check `PASSWORD_RESET_URL_BASE` is https (reviewer).
- **Mobile release URLs:** the release Gradle task refuses a non-https/wss
  `API_BASE_URL`/`WS_BASE_URL` (`app/build.gradle`, `taskGraph.whenReady`).
  `frontend/.env` holds the production https/wss values.
- **PLAY-032 (open):** `frontend/.env` still carries `FIREBASE_WEB_*`. All `.env`
  keys are compiled into `BuildConfig`, so they ship inside the APK. A Firebase web
  key is not a secret, but it should be removed and the key restricted.
- **Logging:**
  - The mobile logger has no level gate, so release builds write debug and info
    lines to logcat (PLAY-025, open).
  - Backend BSSIDs are logged at INFO/WARNING (`network_service.py:417,470`,
    `device_service.py:408-411`). That is location-class data with no retention
    policy (reviewer M5, covered by SEC-006).

### 3.2 Error handling and stability

- **Mobile:**
  - An ErrorBoundary wraps the app and the navigator (`App.tsx:123`).
  - The axios timeout is 10 s. A non-envelope 2xx response is rejected as SYS_001.
  - LAN probes are bounded by AbortController (`discovery.ts:104`), and mDNS stops
    at 5 s.
- **Open on mobile:**
  - Async `onPress` handlers float: `LoginScreen.tsx:108`, `RegisterScreen.tsx:178`,
    `ForgotPasswordScreen.tsx:89`, `ProfileScreen.tsx:134`. There is no
    `no-floating-promises` lint rule and no `ErrorUtils.setGlobalHandler`
    (PLAY-022).
  - Pull-to-refresh can stick: `setRefreshing(false)` is not in a `finally`
    (`DeviceContext.tsx:136-140`, PLAY-023).
  - "Saved" is toasted even when the server refused the change
    (`NotificationSettingsScreen.tsx:67-69`, PLAY-024).
  - The status socket gives up after 10 reconnects and never retries
    (`websocket.ts:47-50`, PLAY-038).
  - A Keystore write failure is swallowed, so the session is lost on the next cold
    start (`credentials.ts:61-70`).
- **Backend:**
  - No bare `except:`. Unhandled errors become `SYS_001` with no detail.
  - Blocking calls go through `run_blocking`, except one lazy load at
    `routes/devices.py:313` (R-010).
  - The push fan-out shares a session across threads (R-005).
- **Crash reporting:** none. Firebase Analytics is deliberately excluded
  (`app/build.gradle`, dependencies), and nothing replaces it for crashes (FEAT-020).
- **Live:** no `FATAL`/AndroidRuntime crash in logcat across the whole E2E run. The
  only JS warnings were mDNS `MulticastLock under-locked` (R-006).

### 3.3 Security

- **Token storage:**
  - Mobile keeps the session in the Android Keystore via react-native-keychain
    (AES-GCM, this-device-only), migrating and deleting any old AsyncStorage copy
    (`frontend/src/utils/credentials.ts`).
  - The web dashboard uses localStorage (accepted as D5, behind a strict CSP with
    `script-src 'self'`).
- **Sessions:**
  - Sessions live in the database (`auth_sessions`), so revocation survives restarts
    and works across processes.
  - Refresh tokens rotate, are stored as SHA-256 and are locked with
    `FOR UPDATE`, with reuse detection.
  - Account deletion ends every session and closes sockets (PLAY-050/054, fixed;
    reviewer confirmed).
  - **Open (R-007):** two dashboard tabs refreshing at the same moment trip reuse
    detection and sign the user out of both.
- **Authorization / IDOR:** no IDOR was found on any of the 31 routes (reviewer,
  route by route). Device get/heartbeat/delete, alert logs, discovered list and
  ignore, invite revoke, members and memberships all scope to the caller's network
  or ownership.
  - Live: the guest device token is accepted only for its own heartbeat.
  - Live: invite creation (admin-only) → 201 for the owner.
  - The alert endpoint's three ordered checks are covered by
    `tests/test_alerts.py::TestAlertAuthorization`.
- **Input validation:** pydantic on every body, and pagination bounded at
  `ge=1, le=100`. Defects:
  - **R-002**: the MAC pattern accepts a trailing newline (blocker B3).
  - Unbounded `SendAlertRequest.device_ids` and several password and token fields
    (reviewer, low).
  - No rate limit on `POST /devices/scan`, which accepts up to 512 rows (reviewer,
    low).
- **Rate limits:** in memory, keyed on IP (or email + IP for login failures). They
  reset on deploy. Behind a TLS edge they may key every user on the edge's address
  (R-012, deployment-dependent).
- **Dependencies:**
  - `npm audit --omit=dev`: 0 vulnerabilities in `frontend/` and `web/`.
  - Full tree in `frontend/`: 30 (29 moderate, 1 high), all dev-only; the high is
    `vite` in the review-only browser build.
  - `pip-audit -r requirements.txt`: no known vulnerabilities.
- **Transport:**
  - `network_security_config.xml` denies cleartext for every host. Cleartext is
    enabled only in `src/debug/AndroidManifest.xml`.
  - Only system trust anchors are used, with no certificate pinning. That is
    acceptable for this threat model, but a deliberate choice to record.
  - nginx sends HSTS, X-Frame-Options DENY, nosniff and a strict CSP, with
    `server_tokens off` (`web/templates/snippets/security-headers.conf.template`).
  - The API→SMTP hop is unverified (B4).

### 3.4 Code quality and maintainability

- No `TODO`/`FIXME`, `print` or stray `console.log` outside the two loggers. No
  `any` (one implicit `let Zeroconf;` at `discovery.ts:174`). No `@ts-ignore`.
- Dead code: `backend/scripts/seed_data.py` and `init_db.py` only raise
  `NotImplementedError` (R-009). `DEVELOPMENT.md` described `init_db.py` as working;
  corrected.
- Dead UI: "Manage guests" and "How to register a device?" rows with no `onPress`
  (`SettingsScreen.tsx:205-210`, R-008). Web controls are disabled with the copy
  "Not available yet — no endpoint for this in Phase 1"
  (`web/src/utils/constants.ts:134`; `SettingsPage.tsx:115-125,385-387`;
  `SendAlertDialog.tsx:237-246`).
- Size:
  - 20 `max-lines-per-function` warnings on mobile, a stable baseline (verified
    unchanged after the R-001 fix).
  - Backend functions over the 20-line rule: `send_alert` 62, `send_apns_message` 50,
    `send_password_reset` 36, `register_device` 31, `send_alert_to` 30.
  - No god modules.
- Layering is respected. Screens never import axios. There is one axios instance per
  app, and every path comes from `API_ROUTES`.

### 3.5 Testing

| Suite | Result (run 2026-12-13) |
|---|---|
| Backend | **377 passed** against PostgreSQL 17 · coverage **91.8%** (floor 70) · mypy clean (52 files) · pylint 10.00 · black clean · `alembic upgrade head` → `check` → `downgrade base` → `upgrade head` clean (11 revisions, head `0011`) |
| Mobile | **337 passed** (17 suites, after the R-001 fix; 334 before) · coverage 86.6 / 82.7 / 79.9 / 87.7 (statements / branches / functions / lines), thresholds met · `tsc` clean · eslint 0 errors |
| Web | **118 passed** (15 files) · `tsc` clean · eslint `--max-warnings 0` clean · `npm run build` clean |

- Critical paths are covered: auth and sessions (`test_sessions`, `test_auth`,
  `test_account_deletion`), the alert trust boundary (`TestAlertAuthorization`),
  migrations (`test_migrations`), config guard (`test_config`) and rate limits.
- **Gap:** no test for a MAC with a trailing newline or whitespace, and none for
  placeholders on the scan path (R-002).
- **E2E:** none automated. This session's emulator run is the only E2E evidence.
- **CI/CD: none running, by design.** All four workflows are staged in
  `.github/workflows.disabled/` (CLAUDE.md says not to enable them unless asked).
  So nothing blocks a merge on red tests, and there is no pipeline for signed
  builds. Release builds are manual (`npm run bundle:android` with `BMD_UPLOAD_*`
  set).
- Mobile tests print 156 `console.*` blocks, 88 of them `act(...)` warnings, which
  hide real warnings (PLAY-044).

### 3.6 Performance

- **Database:**
  - `alert_logs` per-device history filters `target_devices @>` with no GIN index
    and no `wifi_id` index, and the table is never pruned (R-011).
  - `sweep_offline` scans `devices` every 30 s without a covering index (reviewer,
    low).
  - No N+1 query was found on the list endpoints.
- **Alerts:** one target can hold a DB connection about 36 s through retries and
  backoff (reviewer M1). An iOS target retries for nothing while APNs is
  unconfigured (M2).
- **Lists:** the dashboard uses `FlatList`. Members, invites and history use `.map`,
  which is fine at household scale.
- **Assets:** the whole `res/` folder is 322 KB, plus three fonts of about 120 KB.
- **App size:** the AAB is 46.6 MB with four ABIs (`reactNativeArchitectures`);
  Play delivers per-ABI splits, so the download is far smaller. The universal
  release APK is 64.7 MB.
- **Web:** the JS bundle is 323 KB (107 KB gzip).
- Startup time was not measured.

---

## 4. Seed / data findings

| Question | Answer |
|---|---|
| Where is the seed script? | `backend/scripts/seed_data.py` (with `backend/scripts/init_db.py`). |
| Does it run cleanly on a fresh database? | **No: it does nothing.** `main()` raises `NotImplementedError` (`seed_data.py:18`), and so does `init_db.py:20`. The schema comes from `alembic upgrade head`, verified clean on a fresh PostgreSQL 17. |
| Does it create exactly one admin with password `123`? | **No.** No admin, no user, no data. There is also **no admin role** in the data model. "Admin" means the account that owns a network (`wifi_networks.user_id`); there is no `role`/`is_admin` column (`backend/src/models/`). |
| Live login as the seeded admin | **Not possible: there is no seeded admin.** I did not create one, because a `123` account cannot exist: the server requires 8 characters (`backend/src/utils/constants.py:18`, `MIN_PASSWORD_LENGTH = 8`). Live checks: in the app, Sign up with `123` leaves **Create account disabled**; `POST /auth/register` with `"password":"123"` → **422 `VAL_004`** "String should have at least 8 characters". |
| What was verified instead | A regular account signed up in the app, became admin of its own network by registering its phone, created an invite (admin-only, 201), ran a scan (admin-only, 200) and beeped its own phone. A guest joined with the invite, could not send, and received alerts. The owner signed back in and deleted the account. |
| **Password flag (mandatory)** | **Release rule (Blocker B6):** a seeded or hardcoded password such as `123` must never exist in production or in a staging environment holding real data. **Today:** the seed script is **not prod-gated**, but it also creates nothing, so there is no live risk. **If it is ever implemented,** it must refuse to run unless `ENVIRONMENT` is `development` or `test` (the enum in `config.py` makes this a one-line check), must generate a random password rather than embed one, and must never be called from `docker/entrypoint.sh`. Until then, implementing it is itself the blocker. |
| Other seeded / default credentials | **None in the product.** `docker-compose.yml` requires `POSTGRES_PASSWORD` with no default (`:18`, `${POSTGRES_PASSWORD:?…}`). `.env.example` holds placeholders only (`SECRET_KEY=your-super-secret-key-change-in-production`, which the backend refuses to start with). Test fixtures use `@example.com` addresses in the throwaway `*_test` database only. `debug.keystore` uses Android's standard public password `android` for debug signing only; the release build refuses it. |

Leftover from this review: the local E2E database (`bmd_e2e` in the throwaway
`bmd-audit-pg` container, not the project's database) still holds one test
account, `e2e-owner@example.com`, with no devices. The container is disposable
(section 6).

---

## 5. Play Store readiness checklist

Status is checked against HEAD and, where noted, the build outputs and production.

- [x] **Target API level.** `targetSdkVersion 36`, `compileSdk 36`, `minSdk 24`
  (`frontend/android/build.gradle:9-11`). This meets the "35 or higher" asked for,
  and Play's API 36 requirement. NDK r27 gives 16 KB page alignment.
- [ ] **App Bundle with Play App Signing.** **Missing (B5).**
  `npm run bundle:android` builds an AAB, and the Gradle guard refuses unsigned or
  debug-signed releases. No upload key exists, and Play App Signing has not been
  set up.
- [ ] **Permissions all justified.** **At risk.** Location (FINE+COARSE, for the
  BSSID, with an in-app disclosure first), WIFI_STATE, NETWORK_STATE,
  POST_NOTIFICATIONS, VIBRATE, ACCESS_NOTIFICATION_POLICY (DND, user-initiated) and
  INTERNET are justified. Libraries also merge three that are not:
  `USE_BIOMETRIC` and `USE_FINGERPRINT` (react-native-keychain, R-014) and
  `BIND_GET_INSTALL_REFERRER_SERVICE` (device-info, PLAY-030). No background
  location, no AD_ID, no QUERY_ALL_PACKAGES.
- [ ] **Data safety matches behaviour.** **At risk.** An inventory exists
  (`docs/RELEASE_READINESS.md`, "Data safety inventory") and the in-app policy was
  rewritten from code (PLAY-007). The form is not filed. The SDK permissions above
  and Firebase's token and Installation ID must be declared.
- [ ] **Privacy policy URL live and linked.** **Missing (B2).** It is live at
  `https://app.beepmydevice.com/privacy` (200, renders without JS) but contains
  placeholders. In-app links work: the sign-up checkbox and Settings open the
  bundled text.
- [ ] **Content rating.** Not filed. Nothing raises it: no chat, no UGC sharing, no
  ads, no purchases. Answer honestly that device names and network membership are
  visible to the other members of a network the user joined by invite.
- [ ] **Demo / reviewer account.** **Missing.** It must be a fresh, dedicated
  account, never the `123` idea and never one that has registered on the owner's
  home WiFi (RELEASE_READINESS, "Reviewer App-access notes"). Live finding that
  helps: the emulator's BSSID is accepted, so a reviewer can complete the core loop
  on a single device.
- [ ] **No broken functionality or placeholder metadata.** **At risk.** Dead
  Settings rows (R-008), web controls labelled "Not available yet … Phase 1",
  placeholder legal text (B2). No lorem ipsum anywhere.
- [ ] **Crash-free first launch and core flows.** **Partially verified.** The debug
  build had no crash through the whole E2E run. The **release** AAB/APK was not run
  this session, and no Play pre-launch report exists yet.
- [ ] **Upload key custody.** **Missing.** Nobody holds an upload key yet. When one
  is created it must be unrelated to any seeded or test credential, live outside
  git with two backups, and its four `BMD_UPLOAD_*` values belong in
  `~/.gradle/gradle.properties` only.
- [ ] **Production backend at HEAD before any build ships.** **Missing (B1).**

---

## 6. E2E verification notes

Run on the owner's `beepmydevice` emulator (`emulator-5560`, Android 17, API 37,
Google Play image). The setup:

- A debug APK rebuilt from HEAD (the installed one predated `e300455`).
- Metro, with `adb reverse` for ports 8081 and 8000.
- A local API at HEAD in development mode on a fresh PostgreSQL 17 database, with
  the project's own Firebase credentials, so pushes went through real FCM.

| Step | Result |
|---|---|
| Fresh install, first launch | **Confirmed** after the R-001 fix: opens straight on Sign in. Nothing reached the API before consent, and no permission prompt appeared. |
| Sign up with password `123` | **Blocked:** Create account stays disabled. The API returns 422 `VAL_004`. |
| Sign up (regular user), terms checkbox | **Confirmed:** one checkbox, then straight to the location disclosure. **Contradicted the old behaviour:** before the fix, a new user accepted the terms twice (launch screen, then Sign up). Reported by the owner and reproduced. |
| Location disclosure → system dialog → notification pre-prompt → system dialog | **Confirmed** in that order, nothing sent before Continue. Then `POST /devices/register` 201 and a heartbeat 200. |
| Dashboard | **Confirmed:** phone ONLINE on `AndroidWifi`, battery 100%. |
| Send alert to own phone | **Confirmed end to end:** `POST /alerts/send` 200. The phone posted an INSISTENT notification on `beepmydevice.alert.v2` ("Someone is looking for this device!") with **Stop**, and Stop cleared it. **Contradicts PENDING.md**, which said push cannot be exercised on an emulator; it can, on a Google Play image. |
| Scan this WiFi | **Works with a defect:** `POST /devices/scan` 200. Five `MulticastLock under-locked` errors per scan mean mDNS covers less than intended (R-006). The Metro "Could not resolve" warnings for `discovery.ts` are harmless. |
| Create invite (admin-only) | **Confirmed:** 201, one-time code with a 30-minute expiry. |
| Log out | **Confirmed:** `POST /auth/logout` 200, back to Sign in with no terms screen. |
| Join as a guest with the code | **Confirmed (new path):** terms checkbox on Join network, Join disabled until it is ticked. Then a confirm dialog, `register` 201 and heartbeat 200. The guest row has `user_id IS NULL` and `terms_version 2026-12-05`. |
| Relaunch as guest | **Confirmed:** no terms re-prompt. |
| Sign in as owner | **Confirmed:** straight to the dashboard, no terms screen, no second disclosure. |
| Delete account (password + confirm) | **Confirmed:** `DELETE /auth/account` 200. The owner's network, devices, alert history and invites went to zero rows. |
| Placeholder BSSID via the API | **Contradicts CLAUDE.md:** a trailing-newline placeholder is accepted (B3). The probe account and its network were deleted afterwards. |
| Production hosts | `/health` 200 (`environment: production`), `/docs` 404 (correct), new routes 404 (B1). The legal pages show placeholders (B2). |

Not exercised this session:

- the release AAB or APK on a device;
- the web dashboard in a browser (its 118 tests and production build pass);
- a second physical phone;
- iOS.

The emulator was shared with another session, which launched a different app on
`Pixel_10_Pro` partway through. This run moved to the owner's `beepmydevice` AVD.
A temporary AVD I created for this was deleted.

Still running for you to use the emulator: Metro on 8081, the local API on 8000,
and the throwaway `bmd-audit-pg` container on 5433. Stop them with Ctrl+C in their
consoles, or with `docker rm -f bmd-audit-pg`.

---

## 7. Prioritised action list

1. **Fix R-002 (B3).**
   - In `backend/src/utils/validators.py`, use `MAC_ADDRESS_PATTERN.fullmatch(value.strip())`.
   - Add the placeholder check to `ScanSubmission.wifi_mac`.
   - Add tests for `"02:00:00:00:00:00\n"`, surrounding whitespace and the scan path
     in `tests/test_devices.py`.
2. **Fix R-004 (B4).** Use `server.starttls(context=ssl.create_default_context())`
   in `email.py:46`, add `SMTP_USE_TLS` to `_production_problems`, and test both.
3. **Fix R-005.** In `AlertService.resolve_targets`, use
   `selectinload(Device.user)`, or compute `AlertStyle` per device before
   `gather_with_limit`, so worker threads touch no ORM state. Add a test with
   several owned targets.
4. **Fill and legally review the legal text (B2, R-003).**
   - Owner: operator legal name, postal address, contact email, governing law,
     retention days in `web/legal/documents.json`.
   - Code: make `web/vite.config.ts` fail the build if any `[UPPER CASE]`
     placeholder remains.
   - Run `npm run legal:sync` so the app bundles the same text.
5. **Deploy the backend and web at HEAD (B1, DEP-001).** Follow
   `docs/DEPLOYMENT.md`: `pg_dump`, `alembic upgrade head` in a one-off container,
   `--workers 1`, then smoke-test `/health`, register, alert and
   `DELETE /auth/account`. Then confirm `POST /auth/refresh` no longer returns 404.
6. **Commit R-001** (the consent change below), after review.
7. **Create the upload key and Play Console app (B5, owner).** Generate the key
   (`keytool … -alias upload`). Enroll Play App Signing. Add the debug, upload and
   app-signing SHA-1s to Firebase, and restrict the Android API key.
8. **Strip unused permissions and components.** In
   `frontend/android/app/src/main/AndroidManifest.xml`:
   - add `tools:node="remove"` for `USE_BIOMETRIC`, `USE_FINGERPRINT` and
     `BIND_GET_INSTALL_REFERRER_SERVICE` (R-014, PLAY-030);
   - optionally remove `SignInHubActivity` and `RevocationBoundService`
     (PLAY-031);
   - remove `FIREBASE_WEB_*` from `frontend/.env` (PLAY-032);
   - add `ndk { debugSymbolLevel 'SYMBOL_TABLE' }` to `buildTypes.release`
     (PLAY-033).
9. **Fix the robustness items a reviewer will hit:**
   - PLAY-038: reconnect the socket on AppState `active` and on pull-to-refresh;
   - PLAY-022: add `no-floating-promises` and `no-misused-promises`, plus
     `ErrorUtils.setGlobalHandler`;
   - PLAY-024: make `setPreference` report failure;
   - PLAY-023: `finally` around the refresh;
   - R-008: wire or remove the two dead Settings rows.
10. **Decide on crash reporting (FEAT-020).** Crashlytics changes the Data safety
    form; otherwise commit to watching Play Vitals daily.
11. **Store listing, Data safety, content rating, reviewer account (owner).** The
    reviewer account must be fresh, dedicated and never used on the owner's home
    WiFi.
12. **Build the signed AAB** (`npm run bundle:android` with `BMD_UPLOAD_*`, bump
    `versionCode`). Upload it to Internal testing, install it from Play on a
    physical phone, and run the section 6 checklist on the release build. If the
    account is a personal one created after 2023-11-13, run the 14-day closed test
    with at least 12 testers.
13. **After launch:** R-006 (mDNS lock), R-007 (cross-tab refresh), R-010, R-011
    (alert_logs indexes and retention), R-012 (real IP behind the edge), PLAY-025
    (release log level), PLAY-044, PLAY-045 (minimum app version).

---

## Changes made during this review (uncommitted, nothing pushed)

**Code (R-001):** terms are accepted once. Accounts accept on Sign up, guests on
Join network, and a launch-time re-prompt happens only for a guest whose accepted
version is out of date. Consent-before-collection (PLAY-005) is unchanged:
`useHasConsented` still blocks every permission prompt, token and request until
the terms and the disclosure are accepted.

- `frontend/src/context/ConsentContext.tsx`: adds `hasStaleTerms`.
- `frontend/src/navigation/RootNavigator.tsx`: no terms gate for an install that
  has accepted nothing.
- `frontend/src/screens/Consent/TermsAcceptScreen.tsx`: "updated terms" wording
  for a stale guest.
- `frontend/src/screens/AuthStack/JoinNetworkScreen.tsx`: the guest checkbox,
  recorded before the code is sent.
- `frontend/__tests__/app.test.tsx`, `frontend/__tests__/network.test.tsx`: three
  new or rewritten tests.

**Docs:**

- `CLAUDE.md`: RN 0.88.1, 31 endpoints, 11 migrations, current folder map and
  tables, the D12 sender rule, re-run test counts, an R-002 caveat.
- `PENDING.md`: rewritten to list open items only.
- `docs/AUDIT.md`: new section R-001…R-014, DEP-001 live evidence, DOC-001 fixed,
  D11 amended.
- `docs/API.md`: `POST /auth/terms` and `DELETE /auth/account`.
- `docs/DEVELOPMENT.md`: the seed scripts are stubs, and there is no admin role.
- `docs/FEATURES.md`: test counts and four stale rows.
- `docs/DEPLOYMENT.md`: test count.
- `docs/RELEASE_READINESS.md`: pointer to this report and two stale references.
- `README.md`: features, platforms, Python version.
