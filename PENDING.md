# Pending work

Open items only. Finished work lives in git history and in
[`docs/AUDIT.md`](docs/AUDIT.md), the single register of findings (every ID
below is a row there). Why each item matters, and the evidence, is in
[`PRODUCTION_READINESS_REPORT.md`](PRODUCTION_READINESS_REPORT.md).

Last updated: 2026-12-13, after the production readiness review. Verdict:
**not ready** for deploy or Play submission.

Uncommitted in the working tree: R-001 (terms are accepted once: Sign up for
accounts, Join network for guests; `useTermsSync` keeps the phone's and the
account's acceptance in step), the 90-day alert-history policy text with
`TERMS_VERSION` 2026-12-13, R-002 and the other R- fixes, migration `0012`, and
the doc updates from the review. Review and commit them first.

---

## 1. Release blockers

In this order.

| # | Item | Owner | ID |
|---|---|---|---|
| 1 | The live legal pages show `[CONTACT EMAIL]`, `[OPERATOR LEGAL NAME]`, `[OPERATOR POSTAL ADDRESS]`, `[COUNTRY OR STATE WHOSE LAW GOVERNS]` and `[NUMBER]`. The owner fills `web/legal/documents.json` after legal review. In code, the web build should fail while any placeholder remains; then run `npm run legal:sync`. | owner + code | R-003 |
| 2 | Production API is behind HEAD: `/auth/refresh`, `DELETE /auth/account`, `/auth/terms` and `/networks/*` return 404 live. Deploy backend and web at HEAD (`docs/DEPLOYMENT.md`) before any app build reaches anyone. | owner | DEP-001 |
| 3 | No upload key and no Play App Signing. No listing assets (opaque 512 px icon, 1024×500 feature graphic, 2–8 screenshots), no Data safety form, no content rating, no reviewer account. Step by step: `docs/RELEASE_READINESS.md`, "Manual Play Console / Ops checklist". | owner | M-P0-1…3 |

**Deploy order matters.** The app sends fields an older API drops, and calls
routes it does not have. The backend always goes out before an app build. Take a
`pg_dump` first; rolling back past `0007` means restoring the dump.

---

## 2. Before the first upload to Internal testing

| Item | ID |
|---|---|
| The privacy policy now says alert history is kept 90 days, matching `ALERT_LOG_RETENTION_DAYS` (`TERMS_VERSION` 2026-12-13, so every existing acceptor accepts once more). Owner confirms the number in the legal review of `web/legal/documents.json` (then `npm run legal:sync`). | R-011 |
| No crash reporting and no global JS error handler. Decide: Crashlytics (changes Data safety) or Play Vitals only. | FEAT-020 |
| Remove the unused merged permissions and components: `USE_BIOMETRIC` and `USE_FINGERPRINT` (keychain), install referrer (device-info), optionally the Google Sign-In components. | R-014, PLAY-030, PLAY-031 |
| `FIREBASE_WEB_*` in `frontend/.env` ships inside the APK; keep only `API_BASE_URL` and `WS_BASE_URL`. | PLAY-032 |
| `ndk { debugSymbolLevel 'SYMBOL_TABLE' }` in `buildTypes.release`. | PLAY-033 |
| The status socket gives up after 10 reconnects and never comes back. Reconnect on AppState `active` and on pull-to-refresh. | PLAY-038 |
| Async press handlers float, so a non-API throw turns a tap into nothing. Add `no-floating-promises` / `no-misused-promises` and `ErrorUtils.setGlobalHandler`. | PLAY-022 |
| "Saved" toasts even when the server refused, and the stale closure undoes quick toggles. | PLAY-024 |
| `setRefreshing(false)` is not in `finally`, so the spinner can stick. | PLAY-023 |
| Dead Settings rows "Manage guests" and "How to register a device?" (`SettingsScreen.tsx:205-210`). | R-008 |
| Web controls shown disabled with "Not available yet … Phase 1": display name, photo, network rename, custom alert message. Hide them or build them. | FEAT-008…010 |
| Signed AAB on Internal testing, installed from Play on a physical phone. Walk sign-up, disclosure, notifications deny → Open settings → return, register, alert from web and from a second phone, invite and join, scan, delete account. | — |
| Personal developer account created after 2023-11-13: 14-day closed test with at least 12 testers before production access (check Play Console). | — |

---

## 3. After launch

| Item | ID |
|---|---|
| mDNS: one zeroconf instance scans every service type, so each `scan()` releases the previous lock ("MulticastLock under-locked", seen on the emulator). Use one instance per type, then run on a real network (see Phase 1 item 3). | R-006 |
| Two dashboard tabs refreshing at once trip reuse detection and sign the user out. Coordinate across tabs (Web Locks or BroadcastChannel). | R-007 |
| Per-IP rate limits behind a TLS edge may key on the edge's address. Use `set_real_ip_from` or `FORWARDED_ALLOW_IPS`. | R-012 |
| Release builds log debug and info lines to logcat; gate on `__DEV__`. | PLAY-025 |
| WebSocket frames cast without a shape check; logout confirm double-tap. | PLAY-027, PLAY-028 |
| OEM battery-optimisation guidance (hibernation is already handled). | PLAY-039 |
| 156 `console.*` blocks in the Jest output hide real warnings. | PLAY-044 |
| Minimum supported app version returned by register, so breaking API changes can prompt an update. | PLAY-045 |
| Web error banners: contract gaps (never auto-close; a field error swallowed), heartbeat copy, Vibration aria-label. | FE-009, FE-010, FE-013, FEAT-006 |
| Legacy bridge modules on RN 0.88; AGP 9 opt-outs; compileSdk 37 at the next RN bump. | PLAY-042, PLAY-043 |

---

## 4. Phase 1 items not done

| # | Item | Blocked on |
|---|---|---|
| 1 | `AlertStatus.RECEIVED` is never set. | Nothing; now testable, since push delivers on the emulator |
| 2 | iOS on a real device | A Mac, and a paid Apple account for the APNs key |
| 3 | Discovery on a real home network | Nothing; built, and now run on an emulator (posts fine, mDNS limited by R-006) |

**1. `RECEIVED`.**

- Alert status is only ever `SENT` or `FAILED`.
- Closing it needs the alert row written *before* the push, so `alert_id` travels
  in the payload; a device-authenticated acknowledgement endpoint; and the app
  calling it when a push arrives.
- `SENT` today means "the provider accepted it", not "the phone got it". A partial
  delivery is logged as plain SENT, and a suppressed send shows as FAILED.

**2. iOS needs a Mac.** These steps cannot be done from Windows:

- Add `GoogleService-Info.plist` to the Xcode target. Copying it into the folder
  does not bundle it, and `[FIRApp configure]` raises at launch.
- Enable the Push Notifications capability.
- Generate the APNs `.p8` key (needs a paid Apple Developer account).
- Run `cd ios && pod install`.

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

## 5. Known limits, decided, revisit in Phase 2

- `WebSocketManager` and the rate-limit counters live in process memory, so the
  API must run **one worker** (`--workers 1`, enforced in the Dockerfile). Redis
  pub/sub lifts this. Sessions are already in the database.
- Sync SQLAlchemy behind `run_blocking` until an end-to-end async migration.
- CI stays off: all workflows are staged in `.github/workflows.disabled/` and are
  not moved without an explicit request. Nothing blocks a merge on red tests until
  then.
- Twenty `max-lines-per-function` warnings on mobile, all JSX composition.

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
- **The Windows machine's default JDK 25 builds fine** with Gradle 9.4.1 (checked
  2026-12-13). The old "needs JDK 17" note was for Gradle 8.3.
- **OneDrive reparse points** can break Gradle snapshotting at random. Deleting
  `android/app/build/intermediates` clears it.
- **On Windows, `localhost` resolves to `::1` first**, where a WSL relay can shadow
  Docker's port. Use `127.0.0.1`.
- **Port 5432 is often taken** by another project's PostgreSQL. Run a throwaway
  `postgres:17-alpine` on 5433 and set `TEST_DATABASE_URL` and `DATABASE_URL`.
- **One design call, unresolved:** errors are blue, not red, because the canvas has
  one accent. Changing it is two lines in `frontend/src/styles/colors.ts`, but it
  breaks the one-accent rule, so it is the owner's decision.
