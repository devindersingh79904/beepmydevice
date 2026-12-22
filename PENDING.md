# Pending work

Open items only. Finished work lives in git history and in
[`docs/AUDIT.md`](docs/AUDIT.md), the single register of findings (every ID
below is a row there). Why each item matters, and the evidence, is in
[`PRODUCTION_READINESS_REPORT.md`](PRODUCTION_READINESS_REPORT.md).

Last updated: 2026-12-22, after the end-to-end run (`BE-031`, `FE-020`) and `BMD-2`–`BMD-6` (iOS APNs token,
mobile "Alert All" `FEAT-015`, user profile `display_name` API & web UI
`FEAT-008`, Redis pub/sub & rate-limit backend hooks, and staged `web-tests.yml`
+ compose `CORS_ORIGINS` default). **Zero code or engineering items remain**;
what is left is owner work only (legal entity text `BMD-1`, production deploy
`DEP-001`, Play Console setup `B5`, and physical-device checks).

---

## 1. Release blockers (owner)

In this order.

| # | Item | ID |
|---|---|---|
| 1 | The live legal pages show `[CONTACT EMAIL]`, `[OPERATOR LEGAL NAME]`, `[OPERATOR POSTAL ADDRESS]`, `[COUNTRY OR STATE WHOSE LAW GOVERNS]` and `[NUMBER]`. Fill `web/legal/documents.json` after legal review, then run `npm run legal:check` in `web/` and `npm run legal:sync` in `frontend/`. Until then every release build of the dashboard (`npm run build:release`, the Docker image, the compose stack) refuses to build. Confirm the 90-day alert-history period (`ALERT_LOG_RETENTION_DAYS`) in the same review. | R-003, R-011 |
| 2 | Production API is behind HEAD: `/auth/refresh`, `DELETE /auth/account`, `/auth/terms`, `/networks/*` (including `/networks/current`) and `/alerts/{id}/received` return 404 live, `HEAD /health` 405, and `/health/ready` does not exist there. Deploy backend and web at HEAD (`docs/DEPLOYMENT.md`, migrations through `0018`) before any app build reaches anyone. | DEP-001 |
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
| Signed AAB on Internal testing, installed from Play on a physical phone. Walk sign-up, disclosure, notifications deny → Open settings → return, register, alert from web and from a second phone, invite and join, scan, delete account. On that run also check: FCM still delivers after the manifest removals (R-014, PLAY-030, PLAY-031); the history shows "Received" for a phone that rang (FEAT-004); the offline banner appears and clears (FEAT-016); a build below `MIN_APP_VERSION` shows the update prompt (DEP-019); the native fallback rings an alert when the JS handler does not claim it within 5 s, and rings it once, not twice (REL-027, `AlertMessagingService`/`AlertRingLedger`, unit-tested only); Settings shows the network and an admin can rename it (FEAT-009). | — |
| A banking app called the phone unsafe while BeepMyDevice was installed. Debug builds no longer hold `SYSTEM_ALERT_WINDOW`; the cause is not confirmed on the phone. Remove the sideloaded build, install from Play, turn off USB debugging, and check the banking app opens. | BMD-7 |
| Personal developer account created after 2023-11-13: 14-day closed test with at least 12 testers before production access (check Play Console). | REL-021 |
| Point local `.env` files at a local or staging API, not production, and delete the smoke-test rows already written there. | DEP-009 |

---

## 3. After launch, or on the deployed stack

| Item | ID |
|---|---|
| Run discovery on a real home network (mDNS browses one service type at a time) and check the "Devices on your WiFi" screen lists what it found. | R-006, FEAT-007 |
| Confirm the API access log shows real client addresses behind the TLS edge (both hops in `FORWARDED_ALLOW_IPS`). | R-012 |
| Production `CORS_ORIGINS` still allows the development origins; set it to the dashboard only. | DEP-010 |
| Configure SMTP in EasyPanel and remove `ALLOW_MISSING_SMTP`; password reset sends no email until then. Fill the legal details and remove `ALLOW_LEGAL_PLACEHOLDERS` (R-003). | DEP-021 |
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
- The iOS app now requests the native APNs token (`getAPNSToken`) on iOS (`BMD-2`); physical iOS build/run still requires a Mac.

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
| Errors are blue, not red, because the canvas has one accent. Changing it is two lines in `frontend/src/styles/colors.ts`, but it breaks the one-accent rule. | — |
| Profile photo upload and custom alert message (`FEAT-010`) remain omitted until endpoints are requested; `FEAT-015` (mobile "Alert All", `BMD-3`) and `FEAT-008` (profile `display_name` API + web UI, `BMD-4`) are now implemented. | FEAT-010 |
| Deferred by D8: email verification and email alerts, a web activity feed of membership/status events. | FEAT-011, FEAT-014 |

---

## 6. Open engineering items (not release blockers)

**None.** Every code-fixable item (`BMD-2`–`BMD-6` and all `docs/AUDIT.md` code rows) is implemented, tested, reviewed, and merged to `dev`. Only owner legal/ops/Play Console actions and physical-device verification remain.

---

## 7. Known limits, decided, revisit in Phase 2

- `WebSocketManager` and `RateLimiter` now support injectable Redis pub/sub (`PubSubBus`) and shared counter (`RateLimitBackend`) hooks when `REDIS_URL` is configured (`BMD-5`), with in-memory fallback for single-worker dev/test.
- Sync SQLAlchemy behind `run_blocking` until an end-to-end async migration.
- CI stays off: workflows (including `web-tests.yml`, `BMD-6`) are staged in `.github/workflows.disabled/` until explicitly enabled.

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
