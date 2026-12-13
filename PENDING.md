# Pending work

Open items only. Finished work lives in git history and in
[`docs/AUDIT.md`](docs/AUDIT.md), the single register of findings (every ID
below is a row there). Why each item matters, and the evidence, is in
[`PRODUCTION_READINESS_REPORT.md`](PRODUCTION_READINESS_REPORT.md).

Last updated: 2026-12-13, after `fix/pending-items` closed every code-fixable
item from this list and the audit. Verdict unchanged: **not ready** for deploy
or Play submission, because the blockers below belong to the owner.

---

## 1. Release blockers (owner)

In this order.

| # | Item | ID |
|---|---|---|
| 1 | The live legal pages show `[CONTACT EMAIL]`, `[OPERATOR LEGAL NAME]`, `[OPERATOR POSTAL ADDRESS]`, `[COUNTRY OR STATE WHOSE LAW GOVERNS]` and `[NUMBER]`. Fill `web/legal/documents.json` after legal review, then run `npm run legal:check` in `web/` and `npm run legal:sync` in `frontend/`. Until then every release build of the dashboard (`npm run build:release`, the Docker image, the compose stack) refuses to build. Confirm the 90-day alert-history period (`ALERT_LOG_RETENTION_DAYS`) in the same review. | R-003, R-011 |
| 2 | Production API is behind HEAD: `/auth/refresh`, `DELETE /auth/account`, `/auth/terms`, `/networks/*` and `/alerts/{id}/received` return 404 live, and `HEAD /health` 405. Deploy backend and web at HEAD (`docs/DEPLOYMENT.md`, migrations through `0013`) before any app build reaches anyone. | DEP-001 |
| 3 | No upload key and no Play App Signing. No listing assets (opaque 512 px icon, 1024×500 feature graphic, 2–8 screenshots), no Data safety form, no content rating, no reviewer account. Step by step: `docs/RELEASE_READINESS.md`, "Manual Play Console / Ops checklist". | M-P0-1…3, REL-021 |

**Deploy order matters.** The app sends fields an older API drops, and calls
routes it does not have. The backend always goes out before an app build. Take a
`pg_dump` first and migrate before starting the new API (`docs/DEPLOYMENT.md`,
"Build and run"); rolling back past `0007` means restoring the dump.

---

## 2. Before the first upload to Internal testing

| Item | ID |
|---|---|
| Crash reporting: decided by default as Play Vitals only (no SDK; global JS handler and native symbols are in). Know before confirming: JS fatals are contained and visible only in logcat — the ErrorBoundary catches them so the app does not crash, which means Vitals never records them (it sees native crashes and ANRs only). Owner confirms, or picks Crashlytics (which would record them) and updates Data safety. Also owner: an uptime check on `/health` (GET or HEAD) and one rehearsed backup restore. | FEAT-020 |
| Signed AAB on Internal testing, installed from Play on a physical phone. Walk sign-up, disclosure, notifications deny → Open settings → return, register, alert from web and from a second phone, invite and join, scan, delete account. On that run also check: FCM still delivers after the manifest removals (R-014, PLAY-030, PLAY-031); the history shows "Received" for a phone that rang (FEAT-004); the offline banner appears and clears (FEAT-016); a build below `MIN_APP_VERSION` shows the update prompt (DEP-019). | — |
| Personal developer account created after 2023-11-13: 14-day closed test with at least 12 testers before production access (check Play Console). | REL-021 |
| Point local `.env` files at a local or staging API, not production, and delete the smoke-test rows already written there. | DEP-009 |

---

## 3. After launch, or on the deployed stack

| Item | ID |
|---|---|
| Run discovery on a real home network (mDNS now browses one service type at a time). | R-006, FEAT-007 |
| Confirm the API access log shows real client addresses behind the TLS edge (both hops in `FORWARDED_ALLOW_IPS`). | R-012 |
| Production `CORS_ORIGINS` still allows the development origins; set it to the dashboard only. | DEP-010 |
| HSTS at the API's TLS edge (the dashboard already sends it). | DEP-011 |
| Database TLS (`sslmode=require` unless on a private network) and `max_connections` against the pool. | DEP-014 |
| Legacy bridge modules on RN 0.88; AGP 9 opt-outs; compileSdk 37 at the next RN bump. | PLAY-042, PLAY-043 |

---

## 4. Phase 1 items not done

| # | Item | Blocked on |
|---|---|---|
| 1 | `AlertStatus.RECEIVED` on a real phone. Built end to end: receipt endpoint, the app acknowledges every alert push, both apps show per-device outcomes. | A run on real hardware |
| 2 | iOS on a real device | A Mac, and a paid Apple account for the APNs key |
| 3 | Discovery on a real home network | Nothing; built, and run on an emulator |

**2. iOS needs a Mac.** These steps cannot be done from Windows:

- Add `GoogleService-Info.plist` to the Xcode target. Copying it into the folder
  does not bundle it, and `[FIRApp configure]` raises at launch.
- Enable the Push Notifications capability.
- Generate the APNs `.p8` key (needs a paid Apple Developer account).
- Run `cd ios && pod install`.
- The iOS app currently sends an FCM token while the backend pushes to APNs
  directly; APNs needs the device's APNs token (see the M2b note in
  `docs/AUDIT.md`).

Four gitignored files must be copied across privately: `backend/.env` (it holds
the Firebase private key), `frontend/.env`,
`frontend/android/app/google-services.json` and
`frontend/ios/BeepMyDevice/GoogleService-Info.plist`.

**3. Discovery.** Two things to know first:

- Rows are keyed by `(wifi_id, ip_address)`, not MAC. Android has blocked
  `/proc/net/arp` since API 29, so a MAC key would be null for every row.
- The UI must keep saying discovery is partial: mDNS finds only what advertises,
  and the sweep finds only what answers on a port.

macOS and Windows have no native project; `run-macos` / `run-windows` cannot
succeed.

---

## 5. Owner design decisions

| Item | ID |
|---|---|
| "Alert all" on the mobile dashboard (the backend and the web dashboard support it; the phone alerts one device at a time). | FEAT-015 |
| Errors are blue, not red, because the canvas has one accent. Changing it is two lines in `frontend/src/styles/colors.ts`, but it breaks the one-accent rule. | — |
| The web canvas still draws a profile (display name, photo), a network Rename and a custom alert message. The dashboard deliberately omits them until endpoints exist; either build the endpoints or strike them from the canvas. | FEAT-008, FEAT-009, FEAT-010 |
| Deferred by D8: email verification and email alerts, a web activity feed of membership/status events. | FEAT-011, FEAT-014 |

---

## 6. Open engineering items (not release blockers)

Fixable in code, none blocking a release. Each is a row in `docs/AUDIT.md`.

| Item | ID |
|---|---|
| A member removed by the admin gets no `device_removed` frame and keeps a stale dashboard until refocus. | BE-027 |
| WebSocket tests await frames with no timeout, so a regression hangs the suite instead of failing it. | BE-028 |
| No cap on authenticated sockets per session (closing is now concurrent and bounded). | BE-030 |
| Reset mail is a Starlette background task, which still delays the next request on a keep-alive connection; the known-address path does more DB work. | SEC-007 |
| Refresh reuse has no grace window: a refresh whose response is lost ends the session on retry (cross-tab is fixed by R-007). | FEAT-003 |
| Rate-limit table is pruned by scan past its threshold (Redis in Phase 2). | SEC-020 |
| No readiness endpoint (`SELECT 1` plus the Alembic head) beside the liveness `/health`. | DEP-013 |
| Mobile has no "Devices on your WiFi" list; the web dashboard has. | FEAT-007 |
| Web dashboard has no per-device detail view. | FEAT-013 |
| No network-record endpoint (`GET`/`PATCH /networks/current`), so neither app shows the network or its BSSIDs. | FEAT-009 |
| Mobile types `discovered_via` as `string`; `device_name` is required in the register request but nullable in the column. | DB-014 |
| DND copy overstates what the Do Not Disturb grant does. | REL-026 |
| The ring depends on headless JS booting; no native fallback. | REL-027 |
| Compose: `image:` tags of its own (the deploy doc tags by hand), production log rotation, memory limits and a stop grace period. | DEP-002, DEP-018 |
| Code-quality refactors under D9: hard-coded strings (QUAL-001…004), backend layering and DI (QUAL-005…009, 012), function/class length (QUAL-010, 011, 016 — 17 `max-lines-per-function` warnings on mobile — and 017), small DRY/dead-code items (QUAL-013, 014, 018, 019, 021…024, 026, 027, 029). | QUAL-* |

---

## 7. Known limits, decided, revisit in Phase 2

- `WebSocketManager` and the rate-limit counters live in process memory, so the
  API must run **one worker** (`--workers 1`, enforced in the Dockerfile). Redis
  pub/sub lifts this. Sessions are already in the database.
- Sync SQLAlchemy behind `run_blocking` until an end-to-end async migration.
- CI stays off: all workflows are staged in `.github/workflows.disabled/` and are
  not moved without an explicit request. Nothing blocks a merge on red tests until
  then.

---

## Things that will bite whoever picks these up

- **Notification channel ids are a wire contract** shared with
  `ANDROID_CHANNEL_ALERT` in `backend/src/utils/constants.py`. They are versioned
  (`…v2`) because Android freezes a channel on creation: changing how an alert
  sounds means a new id.
- **`tools:replace` on `default_notification_channel_id` is required.** Without
  it, backgrounded pushes fall back to the silent channel.
- **Debug builds on Android 17** ask for "Nearby devices" before any JS runs. That
  is RN dev support reaching Metro, not app code, and the release build is
  unaffected. Allow it, or `pm grant … ACCESS_LOCAL_NETWORK` (PLAY-053).
- **A debug build reads its API URL from the env file at build time.** Point one at
  the emulator without touching `frontend/.env` (which holds production https)
  with `ENVFILE=<file with http://10.0.2.2:8000>`, then `gradlew installDebug`.
  A release build refuses any env key other than `API_BASE_URL` and
  `WS_BASE_URL` (PLAY-032).
- **The Windows machine's default JDK 25 builds fine** with Gradle 9.4.1 (checked
  2026-12-13). The old "needs JDK 17" note was for Gradle 8.3.
- **OneDrive reparse points** can break Gradle snapshotting at random. Deleting
  `android/app/build/intermediates` clears it.
- **On Windows, `localhost` resolves to `::1` first**, where a WSL relay can shadow
  Docker's port. Use `127.0.0.1`.
- **Port 5432 is often taken** by another project's PostgreSQL. Run a throwaway
  `postgres:17-alpine` on 5433 and set `TEST_DATABASE_URL` and `DATABASE_URL`.
- **`MIN_APP_VERSION`** (backend setting, returned by `POST /devices/register`)
  must be raised only after the matching app build is live on Play, or every
  installed phone is told to update to a version it cannot get.
