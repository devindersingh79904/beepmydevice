# Features

Every user-facing and API feature, with its state **as the code stands**, not
as the planning docs describe it. Where this file and the code disagree, the
code wins and the disagreement belongs in [`AUDIT.md`](AUDIT.md).

Last mapped: 2026-12-05, at commit `e4d060a`.

**Status values**

| Status | Meaning |
|---|---|
| **done** | Implemented end to end and covered by a test (or, where noted, seen working) |
| **partial** | Some of it exists; the line says which part is missing |
| **broken** | Implemented, but does not do what it claims |
| **missing** | Specified or drawn, not implemented |

"Done" means the code path exists and its tests pass — on 2026-12-05 the
backend (146), mobile (201) and dashboard (41) suites were all run and passed.
It does **not** mean exercised on hardware: only Android has been run on a real
phone (per `PENDING.md`, not re-verified here), and iOS never has.

---

## Product boundary — what this deliberately does not do

**Work off the home network.** The WiFi network *is* the authorization
boundary. Alerting a device elsewhere would remove the proximity guarantee that
makes the model safe, and it is what Find My already does well.

**Locate a device on a map.** This app makes noise. Finding a phone in the sofa
is the problem it solves; finding one in another city is not.

**Replace Find My.** It fills the gap Find My leaves — the multi-account
household — and is meant to sit alongside it.

---

## Backend API

All paths are unprefixed (`/auth/...`, not `/api/v1/auth/...`); the dashboard's
`/api/v1` is stripped by its proxy (`web/vite.config.ts:16`,
`web/templates/default.conf.template:53`). Nineteen HTTP endpoints plus
`GET /health` and the `/ws/status` WebSocket.

### Authentication

| Feature | Status | Evidence |
|---|---|---|
| Register with email + password (`POST /auth/register`) | done | `backend/src/routes/auth.py:42`; `test_auth.py::TestRegister` |
| Login, JWT issued (`POST /auth/login`) | done | `auth.py:70`; `test_auth.py::TestLogin`; seen returning `AUTH_001` envelope against a live server |
| bcrypt password hashing | done | `backend/src/services/auth_service.py:293` |
| JWT expiry (30 days, `ACCESS_TOKEN_EXPIRE_DAYS`) | done | `auth_service.py:129`, `backend/src/config.py:35` |
| Token checked on every protected endpoint | done | `backend/src/middleware/auth_middleware.py:52`; `test_auth.py::TestTokenVerification` |
| Logout (`POST /auth/logout`) via revocation list | partial | Works, but the revoked-`jti` set is process memory (`auth_service.py:30`): lost on restart, not shared across workers |
| Change password (`PUT /auth/change-password`) | done | `auth.py:106`; `test_account.py::TestChangePassword` |
| Forgot password (`POST /auth/forgot-password`) | done | `auth.py:140`; single-use SHA-256-hashed token, 1 h (`auth_service.py:196`); `test_account.py::TestPasswordReset` |
| Reset password (`POST /auth/reset-password`) | partial | Endpoint works (`auth.py:159`), but no client consumes the emailed link: the link targets `PASSWORD_RESET_URL_BASE` (`config.py:61`), the dashboard has no reset route (`web/src/utils/constants.ts:27`), and mobile `resetPassword` (`frontend/src/services/auth.ts:85`) is never called |
| Password reset email | partial | Sent over SMTP when configured; otherwise the link is only logged (`backend/src/utils/email.py:31`) |
| Notification preferences (`GET`/`PUT /auth/preferences`) | done | `auth.py:182`, `auth.py:195`; enforced server-side at send time (`notification_service.py:298`); `test_account.py::TestNotificationPreferences` |
| Profile edit, avatar, delete account | missing | No endpoint; dashboard draws them disabled (`web/README.md` "What is drawn but disabled") |

### Devices and networks

| Feature | Status | Evidence |
|---|---|---|
| Owned device registration (`POST /devices/register` with user token) | done | `backend/src/routes/devices.py:81`; `test_devices.py::TestDeviceRegistration` |
| First owned device on an unseen BSSID claims the network (becomes admin) | done | `device_service.py:157` `_adopt_or_create_network` |
| Guest registration (no token) → device-scoped token | done | `devices.py:81`, `device_service.py:286`; guest on an unclaimed network gets `DEVICE_*` 404 (`devices.py:99`) |
| Re-registration keeps one row per phone (install id / push token / guest token) | done | `device_service.py:197`; `test_devices.py::TestDeviceRegistration` (`test_a_guest_keeps_its_row_on_the_other_band`) |
| One router = one network: other BSSIDs with the same SSID become `wifi_aliases` | done | `device_service.py:84`, `device_service.py:192`; migration `e7a3f1c9d240` |
| Placeholder BSSIDs (`02:00:00:00:00:00` etc.) rejected | done | `backend/src/utils/validators.py:17`; mirrored `frontend/src/services/device.ts:19` |
| Network-scoped device list, paginated (`GET /devices/list`) | done | `devices.py:124`; `data.pagination`; `test_devices.py::TestDeviceList` |
| Device detail (`GET /devices/{id}`), network admin only | done | `devices.py:209`, `devices.py:73` |
| Heartbeat (`PUT /devices/{id}/heartbeat`), user or device token | done | `devices.py:226`, `auth_middleware.py:106`; `test_devices.py::TestHeartbeat` |
| Heartbeat from a foreign BSSID → `UNKNOWN`, unalertable | done | `device_service.py:395`; `test_alerts.py::TestAlertAuthorization::test_rejects_device_marked_unknown_after_network_change` |
| Derived status `ONLINE` / `OFFLINE` / `UNKNOWN` on read | done | `device_service.py:33`; `test_devices.py::TestStatusGoesStale` |
| Device removal (`DELETE /devices/{id}`), admin may remove guests | done | `devices.py:256`; `test_devices.py::TestDeviceRemoval` |
| Owner removing their own device on someone else's network | missing | Removal requires network admin (`devices.py:73`), not ownership |
| Rename WiFi network | missing | No endpoint exposes the network record |

### Alerts

| Feature | Status | Evidence |
|---|---|---|
| Send to one, several, or all devices (`POST /alerts/send`, empty list = whole network) | done | `backend/src/routes/alerts.py:50`, `alert_service.py:49`; `test_alerts.py::TestSendAlert::test_sends_to_all_devices_on_network_when_ids_empty` |
| Three-stage authorization, all-or-nothing | done | `alert_service.py:69`; `test_alerts.py::TestAlertAuthorization` (incl. `test_aborts_entire_send_when_one_target_fails_authorization`) |
| Guests receive, cannot send (`ALERT_005`) | done | `auth_middleware.py:175`; `test_alerts.py::TestAlertAuthorization::test_rejects_guest_sender_with_alert_005` |
| `OFFLINE` devices still alertable; only `UNKNOWN` blocks | done | `device_service.py:51`; `test_alerts.py::TestQuietDevicesAreStillTargets` |
| Routing per platform (APNs for iOS, FCM otherwise) | done | `notification_service.py:123`; `test_alerts.py::TestSendAlert::test_routes_ios_devices_to_apns_and_android_to_firebase` |
| Retry with backoff on transient push failure; dead tokens cleared | done | `notification_service.py:294`, `alerts.py:82`; `test_alerts.py::TestPushFailureHandling` |
| Per-device delivery status in the response | partial | `alerts.py:86`; a device skipped because its owner turned notifications off is reported `FAILED` with `PUSH_001`, indistinguishable from a real failure |
| Alert history (`GET /alerts/logs`) | done | `alerts.py:126`; `test_alerts.py::TestAlertLogs` |
| Per-device history (`GET /alerts/logs/device/{id}`) | done | `alerts.py:144`; `test_account.py::TestDeviceAlertHistory` |
| Alert status `RECEIVED` | missing | Only `SENT`/`FAILED` are ever written (`alerts.py:102`); no acknowledgement endpoint (`PENDING.md` item 1) |
| Custom alert message | missing | `SendAlertRequest` carries `device_ids` only |
| Push token refresh | done | Mobile re-registers on rotation (`frontend/src/hooks/usePushNotifications.ts:52`); backend `NotificationService.refresh_token` (`notification_service.py:345`) is never called |

### Real-time status (`/ws/status`)

| Feature | Status | Evidence |
|---|---|---|
| Authenticated WebSocket (JWT as first frame, timeout) | done (untested) | `backend/src/routes/websocket.py:20`, `websocket_manager.py:29`; no backend test opens the socket |
| Status + battery frames on each heartbeat, scoped to the network admin | done (untested) | `devices.py:246`, `websocket_manager.py:46` |
| ONLINE→OFFLINE transitions pushed live | missing | Nothing runs when a device goes quiet; OFFLINE is only derived on the next read (`device_service.py:33`), so dashboards learn of it on refetch |
| Registration / removal pushed live | missing | Only the heartbeat route broadcasts (`devices.py:246`) |
| Multi-worker operation | missing | Connections held in process memory (`websocket_manager.py:23`); single worker required |

### Discovery (devices seen on the WiFi, not registered)

| Feature | Status | Evidence |
|---|---|---|
| Submit a phone's scan (`POST /devices/scan`), admin only | done | `devices.py:153`, `discovery_service.py:36`; `test_discovery.py::TestScanAuthorization` |
| List discovered (`GET /devices/discovered`) | done | `devices.py:171`; `test_discovery.py::TestReadingDiscovered` |
| Ignore one (`DELETE /devices/discovered/{id}`) | done | `devices.py:193`; `test_discovery.py::TestIgnoring` |
| Rows keyed by `(wifi_id, ip_address)`; stale rows dropped | done | `discovery_service.py:127`, `:137`; `test_discovery.py::TestRescanning` |
| Discovered devices can never be alerted | done | Separate table; `test_discovery.py::TestDiscoveredIsNotADevice` |

### Platform

| Feature | Status | Evidence |
|---|---|---|
| Health check (`GET /health`) | done | `backend/src/main.py:185`; seen returning `{"status":"ok"}` |
| One response envelope, `errors` always an array | done | `backend/src/utils/responses.py`; validation errors mapped in `main.py:127` |
| Correlation ID bound per request and logged | done | `backend/src/middleware/logging_middleware.py:18` |
| Blocking calls off the event loop | partial | Routes use `run_blocking`, but lazy relationship loads still hit the DB on the loop (`devices.py:73`, `devices.py:250`) and push fan-out shares one `Session` across worker threads (`alerts.py:76`, `notification_service.py:298`) |
| Migrations match the models | done | `alembic upgrade head`, `downgrade base`, `upgrade head`, `alembic check` all clean against PostgreSQL 17 on 2026-12-05 |
| Rate limiting | missing | None anywhere (Phase 2) |

---

## Mobile app (`frontend/`)

| Feature | Status | Evidence |
|---|---|---|
| Splash, Login, Register, Forgot password screens | done | `frontend/src/navigation/AuthNavigator.tsx:30`–`34` |
| Reset password screen (consume emailed token) | missing | No screen; see Reset password above |
| Dashboard: device list, skeleton, empty state, live indicator | done | `frontend/src/screens/AppStack/DashboardScreen.tsx:63`, `:79` |
| Send alert from list / detail | done | `DashboardScreen.tsx:112`, `DeviceDetailScreen.tsx:154` |
| Device detail, Guest badge, remove device | done | `DeviceDetailScreen.tsx:149`, `:173` |
| Settings, Notification settings, Profile, Privacy policy | done | `frontend/src/navigation/AppNavigator.tsx:29`–`37` |
| Auto-registration on launch, owned or guest | done | `frontend/src/hooks/useDeviceRegistration.ts:74`; guest row retired on sign-in (`:92`) |
| 30-second heartbeat, re-register on BSSID change | done | `useDeviceRegistration.ts:122`; `HEARTBEAT_INTERVAL_MS` mirrors backend |
| Platform detection iOS/Android/Windows/macOS | done | `frontend/src/services/device.ts:76` |
| Windows / macOS builds | missing | No native project; `npm run windows` / `macos` cannot succeed (`frontend/package.json`) |
| Push permission + FCM token, graceful denial | done | `frontend/src/services/notification.ts:39`, `usePushNotifications.ts:36` |
| Foreground ring (react-native-sound) | done | `notification.ts:81` |
| Background / locked ring via Android channels, silent-mode override | done (Android) | `frontend/android/app/src/main/java/com/beepmydevice/AlertChannels.kt:60`; seen on real hardware per `PENDING.md`, not re-verified |
| iOS (APNs, critical alerts) | partial | Native project configured; never built or run, no APNs key (`PENDING.md`) |
| Live status via WebSocket with reconnect | done | `frontend/src/services/websocket.ts:87`, `:119` |
| Error banner: every error, auto-close 5 s, `AUTH_*` logs out | done | `ERROR_AUTO_CLOSE_MS` `frontend/src/utils/constants.ts:24` |
| WiFi discovery from the phone (mDNS + subnet sweep) | partial | `frontend/src/services/discovery.ts:207`, `DashboardScreen.tsx:82`; only ever run against fixtures, never on a real network |
| Browser build of the app (port 19006) | done (review only) | `frontend/web/vite.config.ts:193`; cannot register or be alerted by design |

## Web dashboard (`web/`)

| Feature | Status | Evidence |
|---|---|---|
| Sign in / register / forgot password | done | `web/src/pages/AuthPage.tsx:83`, `web/src/contexts/AuthContext.tsx:45` |
| Dashboard, Devices, Activity, Alerts, Settings pages | done | `web/src/App.tsx:43`–`49` |
| Live status with reconnect and Live/Reconnecting indicator | done | `web/src/hooks/useStatusSocket.ts:52`, `web/src/components/Layout.tsx:98` |
| Send alert dialog (one, several, all) | done | `web/src/components/SendAlertDialog.tsx:78` |
| Remove device | done | `web/src/contexts/DeviceContext.tsx:97` |
| Alert history and activity chart | done | `web/src/hooks/useAlerts.ts:35`, `ActivityPage.tsx:25` |
| Change password, notification preferences | done | `web/src/pages/SettingsPage.tsx:147`, `:230` |
| "Devices on your WiFi" discovery panel with Ignore | done | `web/src/hooks/useDiscovered.ts`, used by `DashboardPage.tsx` |
| Public privacy policy (`/privacy`) | done | `App.tsx:33` |
| Profile, avatar, network rename, delete account, custom message, terms | missing | Drawn disabled (`web/README.md` "What is drawn but disabled") |
| Web push | missing | Deliberately inert (`web/src/config/firebase.ts:1`) |
| Palette parity with mobile | done | `web/src/styles/tokens.test.ts` |

---

## Later phases (not started)

**Phase 2 — grouping and multi-admin:** device groups and selective alerts by
group; several admins per network; guest approval; rate limiting (registration
and general); Redis pub/sub for the WebSocket and revocation list so the API can
run more than one worker; device-to-network binding requiring admin approval.
All **missing**.

**Phase 3 — advanced:** custom sounds per device, GPS where available, alert
statistics, smart naming. All **missing**. (WiFi scanning to surface
unregistered devices, originally Phase 3, is built — see Discovery.)
