# Features

The complete feature inventory: every feature any document in this repository
has promised, with its state **as the code stands**. Where a document and the
code disagree, the code wins. Defects and gaps are not described here; they
live in [`AUDIT.md`](AUDIT.md), and this file only cites their IDs.

Last mapped: 2026-12-05, on branch `bugfix/audit-remediation` (after `5f72a22`),
while batch B1 (invite-based joining, decision D1) was still being written.
On 2026-12-13 the test counts and four rows were corrected against HEAD `aac5070`
(duplicate email, remove member, check for updates, Android release build), and
the terms, consent and retention rows against the uncommitted R-001 / R-011 work.
Reviewer F, read from the code. Nothing was built, run or installed for this
pass.

**Status values**

| Status | Meaning |
|---|---|
| **done** | The code path exists end to end, and a test covers it (or, where noted, it was seen working) |
| **partial** | Some of it exists. The row says which part is missing |
| **broken** | It is implemented, but does not do what it claims |
| **missing** | It was specified or drawn, and is not implemented |
| **deferred** | A document explicitly puts it in a later phase. These are listed only in the last table |
| **superseded** | Promised by a planning doc that a working doc has since overruled. Listed so it is not forgotten, but not owed |

"Done" means the code exists and its tests passed when the suites were last run
(2026-12-13: backend 451, mobile 347, web 124). It does **not** mean the feature
was exercised on a phone. Android has run on one real phone (S24 Ultra, per
`PENDING.md`, not re-checked here). iOS has never been built.

**Where each promise comes from** (abbreviations used in the tables)

| Code | Document | Kind |
|---|---|---|
| CLAUDE | `CLAUDE.md` | working |
| API | `docs/API.md` | working |
| ARCH | `docs/ARCHITECTURE.md` | working |
| CANVAS-M | `frontend/docs/design/web/BeepMyDevice.dc.html` (mobile canvas, the authority for screens) | working |
| CANVAS-W | `frontend/docs/design/web/Web Dashboard.dc.html` (dashboard canvas) | working |
| PEND | `PENDING.md` | working |
| D1–D6 | Decisions in `docs/AUDIT.md` | working |
| README | `README.md`, `frontend/README.md`, `web/README.md` | working (README.md partly stale, see FEAT-017) |
| DEPLOY | `docs/DEPLOYMENT.md`, `docs/PUSH_SETUP.md` | working |
| SPEC | `docs/WiFi_Alert_System_Specification.md` | planning |
| DOCS | `docs/BeepMyDevice_Complete_Documentation.md` | planning |
| BRIEF | `docs/BeepMyDevice_Professional_Brief.md` | planning |
| UIB | `docs/BeepMyDevice_UI_UX_Design_Brief.md`, `docs/Claude_Design_Prompt.md` | planning (the canvas wins where they differ) |
| P1 | `docs/Phase_1_Complete_Implementation_Prompt.md`, `docs/ENHANCED_Phase_1_Complete_Prompt.md` | planning |
| WEBP | `docs/Phase_1_Web_Implementation_Prompt.md` | planning |
| git | a `feat:` commit body, by hash | record |

The rest of `docs/` (GitHub/repository setup, today checklist, project summary,
master index, the Claude Design how-tos) describes process and adds no product
features beyond those above. The one exception is `BeepMyDevice_GitHub_Setup.md`'s
suggestion of Sentry monitoring, which is FEAT-020.

---

## Product boundary: what this deliberately does not do

- **Work off the home network.** The WiFi network is the authorization
  boundary. Alerting a device elsewhere is what Find My already does.
- **Locate a device on a map.** GPS appears in SPEC/DOCS as Phase 2+/3, and is
  listed under Deferred. It conflicts with this boundary.
- **Replace Find My.** This fills the gap Find My leaves: the household with
  several accounts.
- **Scan from the backend.** Discovery runs on the phone (CLAUDE). The server
  cannot see the home network.

---

## Accounts & auth

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Register with email + password | SPEC, DOCS §1.1, P1, API | done | `backend/src/routes/auth.py:42`; `test_auth.py::TestRegister` |
| Duplicate email shown as a field error | API, CLAUDE (`VAL_*` highlights) | done | `EmailTakenError` → `VAL_006` (`routes/auth.py:162`, `constants.py:329`), a field error: BE-019 |
| Login, JWT issued | SPEC, DOCS §1.1, API | done | `auth.py:70`; `test_auth.py::TestLogin` |
| bcrypt password hashing | DOCS §1.1, BRIEF | done | `backend/src/services/auth_service.py` (`hash_password`) |
| Token expiry (D5: 15-minute access token, 7-day sliding session) | DOCS §1.1, D5 | done | `session_service.py`, `backend/src/utils/constants.py` (M2a) |
| Token checked on every protected endpoint | DOCS §1.1 | done | `backend/src/middleware/auth_middleware.py:52`; `TestTokenVerification` |
| Session refresh (token refresh) | P1 "Token refresh" | done | `POST /auth/refresh`, rotating with reuse detection; both api-clients refresh transparently (FEAT-003, M2a) |
| Logout (revocation) | SPEC, DOCS §1.1, API | done | sessions in `auth_sessions`, checked per request; also logout-all, password change/reset (SEC-004, M2a) |
| Logout confirmation dialog | CANVAS-M, UIB | done | `frontend/src/screens/AppStack/SettingsScreen.tsx:217`. The dialog's promise is false: REL-015 |
| Change password (mobile Profile, web Settings) | CANVAS-M, CANVAS-W, API | done | `auth.py:106`; `ProfileScreen.tsx:105-143`; `web/src/pages/SettingsPage.tsx:161`; `test_account.py::TestChangePassword` |
| Forgot password (request email) | CANVAS-M/W link, API | done | `auth.py:140`; `ForgotPasswordScreen.tsx`; `web/src/pages/AuthPage.tsx:83` |
| Reset password (consume the emailed link) | API | broken | the endpoint works, but no client route or screen: BE-011 (+FE-015) |
| Password reset email delivery | DEPLOY (PUSH_SETUP "optional") | partial | SMTP if configured, otherwise the token is logged: SEC-005 |
| Show/hide password toggle | CANVAS-M, UIB | done | `frontend/src/components/TextField.tsx:79-87`; git `f5d3e68` |
| Password strength meter, confirm-match hint (mobile) | CANVAS-M, UIB | done | `RegisterScreen.tsx:57-68`, `:157-165` |
| Confirm password (web) | CANVAS-W | done | `web/src/pages/AuthPage.tsx:45-68` |
| Live "email available" check at sign-up | CANVAS-M, UIB | missing | shows "Looks good" (format only) at `RegisterScreen.tsx:91-96`: FEAT-018 |
| Terms and privacy consent checkbox at sign-up | CANVAS-M, CANVAS-W | done | `RegisterScreen.tsx` (replaced by an "already accepted" line when this phone has accepted the current version); `web/src/pages/AuthPage.tsx`; D11, D13, R-001 |
| Session restore on launch (splash) | CANVAS-M, UIB, frontend/README | done | `frontend/src/navigation/RootNavigator.tsx:20` |
| `AUTH_002`/`AUTH_003` end the session; other `AUTH_*` are banners | CLAUDE (says all `AUTH_*`), D4 | done | per D4. CLAUDE wording drift: FE-012 |
| Profile: display name, avatar, edit, "Admin since" | CANVAS-M (profile row), CANVAS-W (Account) | missing | web draws them disabled (`SettingsPage.tsx:105,113`): FEAT-008 |
| Email verification ("Email verified · Resend") | CANVAS-W | missing | FEAT-011 |
| Delete account (in app and on the web) | CANVAS-W (Danger zone), privacy policy text | missing | REL-003 (Play-blocking) |
| Credentials in secure storage | — (hardening) | partial | AsyncStorage / localStorage: FE-008, SEC-009 |
| Rate limiting on login / forgot / register | SPEC pre-launch, BRIEF (Phase 2) | done | in-process, single worker; table in `docs/API.md` (SEC-002, M2a) |

## Devices & registration

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Auto-register on app launch | DOCS §1.2, P1 | done | `frontend/src/hooks/useDeviceRegistration.ts:74`; `backend/src/routes/devices.py:90` |
| Detect device type iOS/Android/Windows/macOS | DOCS §1.2, P1 | done | `frontend/src/services/device.ts:76`. Only Android and iOS builds exist: FEAT-017 |
| Read WiFi BSSID (and SSID) | DOCS §1.2, CLAUDE | done | `device.ts:93-129`. Permission handling: FE-007, REL-007, REL-009, REL-010 |
| Placeholder BSSIDs rejected on both sides | CLAUDE | done | `backend/src/utils/validators.py:17`; `frontend/src/services/device.ts:19` |
| One phone = one row (install id, push token) | git `38a86cd`, `82b804d` | broken | duplicates across sign-out, sign-in, account switch and reinstall: BE-001, DB-001, DB-002, BE-003, BE-004, FE-001, FE-002 |
| Location permission explained / re-requested | frontend/docs/FEATURES slice 6 | missing | FE-007, REL-007 |
| Device list scoped to the caller's network | SPEC, DOCS §1.2, API | partial | `devices.py:127`; lists rows that left or are stale: BE-009 (D2) |
| Device list pagination (all devices reachable) | DOCS, API | partial | the backend pages correctly; mobile never loads page 2: FE-004, FE-003, BE-010 |
| Sort: online first, then by name | UIB | broken | sorts by stored status: BE-010 |
| Device detail (OS, last seen, battery, registered, ID, history) | CANVAS-M, UIB, API | done | `frontend/src/screens/AppStack/DeviceDetailScreen.tsx:111-206`; `devices.py:212` |
| Heartbeat every 30 s with battery and BSSID | DOCS §1.2, SPEC, CLAUDE | done | `useDeviceRegistration.ts:122`; `devices.py:229`; `TestHeartbeat` |
| Heartbeat from a foreign BSSID → `UNKNOWN` | CLAUDE | done | `device_service.py`; `test_alerts.py::TestAlertAuthorization` |
| Derived status ONLINE/OFFLINE/UNKNOWN | DOCS §1.4, CLAUDE | done | `device_service.effective_status`; `TestStatusGoesStale` |
| Battery level display, null shows nothing | DOCS §1.2, CANVAS-M | done | `frontend/src/components/BatteryIndicator.tsx:1-28` |
| Remove device (admin), with confirmation | SPEC, DOCS §1.2, CANVAS-M | done | `devices.py:259`; `DeviceDetailScreen.tsx:219-258`. Silent on failure: FE-013 |
| Owner removing their own device on someone else's network | — (gap) | partial | under B1, `devices.py:267` lets an admin remove a member's device. A member cannot remove their own: FEAT-002 |
| Re-register on BSSID change, push-token rotation | DOCS §1.6, P1 | done | `frontend/src/hooks/usePushNotifications.ts:52`. Drop race: FE-002 |
| Stale rows pruned / 90-day retention | privacy policy text | missing | BE-004, DB-004, REL-016 |

## Networks & invites (decision D1, batch B1 in progress)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| A network is created by its admin's first device | ARCH, D1 | partial (B1) | `backend/src/services/network_service.py:141` (uncommitted B1 work) |
| BSSID pre-claim cannot capture someone else's group | D1 | partial (B1) | SEC-001, BE-006 (B1, not yet verified) |
| One router = one network (other bands and mesh nodes are aliases) | CLAUDE, git `e4d060a` | partial | `network_service.py:120` `adopt_bssid`. Splits remain: BE-007, DB-006, DB-007 |
| Explicit current/home network | — (gap) | missing | resolved by heartbeat order: BE-008 |
| Admin creates / lists / revokes invite codes (API) | D1 | partial (B1) | `backend/src/routes/networks.py:52`, `:79`, `:95` |
| Redeem invite: signed-in user (`POST /networks/join`) or guest (`invite_code` on register) | D1 | partial (B1) | `networks.py:109`; `devices.py:98-112`; `backend/src/schemas/device.py:39` |
| Invite UI: show code/QR (admin), enter or scan code (joiner), both apps | D1 | missing | nothing in `frontend/src` or `web/src`: FEAT-001 (critical) |
| Member list and remove member | D1 ("admin can remove a member") | done | `DELETE /networks/members/{member_user_id}` (`routes/networks.py`), `removeMember` in both apps, mobile Network members screen and web MembersSection: FEAT-002 |
| Show current network name / router MAC; rename network | SPEC (Settings), CANVAS-W (WiFi networks, WiFi status tile), frontend/README | missing | `SettingsPage.tsx:347-360` disabled. The mobile Settings docstring promises it, but the screen has no row (`SettingsScreen.tsx:1`): FEAT-009 |
| Several networks per user | ARCH (extension points), SPEC (Phase 2+) | deferred | see the Deferred table |

## Alerts & sound

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Send to one device (confirm modal, sending state, toast) | SPEC, CANVAS-M, UIB | done | `frontend/src/screens/AppStack/DashboardScreen.tsx:112-116`; `AlertModal`. No toast from detail: FE-013 |
| Send to several / all (web Select all) | CANVAS-W, API | done | `web/src/components/SendAlertDialog.tsx:176` |
| Alert the whole network from the phone | SPEC, DOCS §1.3 | missing | mobile is per device only: FEAT-015 |
| Three-stage authorization, all-or-nothing | CLAUDE, ARCH | done | `backend/src/services/alert_service.py`; `test_alerts.py::TestAlertAuthorization` |
| OFFLINE alertable, only UNKNOWN blocks (mirrored in 3 places) | CLAUDE, PEND | done | `test_alerts.py::TestQuietDevicesAreStillTargets`; `frontend/src/utils/helpers.ts`; `web/src/services/device.service.ts` |
| Guests receive and cannot send (`ALERT_005`) | CLAUDE, git `bd663a9` | done | `auth_middleware.py:175`; `test_rejects_guest_sender_with_alert_005` |
| Route per platform (APNs/FCM) | SPEC, DOCS §1.3 | done | `notification_service.py:123`; tested with mocks |
| Retry with backoff; dead tokens cleared | DOCS §1.6 | partial | FCM `InvalidArgumentError` is retried and never cleared: BE-018 |
| Per-device delivery status in the send response | frontend/docs/FEATURES slice 8, API | partial | `backend/src/routes/alerts.py:86-97`. Opt-out reported as a failure: BE-015 |
| Per-device delivery kept in history; "Partial" status | CANVAS-W (Alerts, Alert details) | missing | only one overall status is stored (`alerts.py:101-111`, `alert_log.py:30-31`): FEAT-005 |
| Alert status RECEIVED (acknowledgement) | DOCS §1.3, P1, PEND item 1 | missing | FEAT-004 |
| Alert history (all; per device) | SPEC, DOCS §1.3, CANVAS-M/W | done | `alerts.py:126`, `:144`; `TestAlertLogs`, `TestDeviceAlertHistory`. Info leak after a move: SEC-014 |
| Alert history filters (range, device, status) and details dialog | CANVAS-W | done | `web/src/pages/AlertsPage.tsx:67-101`, `:200-237`. Filters apply per page (`web/README.md`) |
| Custom alert message | CANVAS-W | missing | disabled field `SendAlertDialog.tsx:237-243`: FEAT-010 |
| Per-alert Sound / Vibration in the send dialog | CANVAS-W | broken | the toggles save the *sender's* own preferences, but are labelled as acting on the target: FEAT-006 |
| Sound + vibration on the receiving phone | SPEC, DOCS §1.3 | partial | Android channels done (`AlertChannels.kt:60`). Short sound, DND not bypassed, foreground on the media stream: REL-012, REL-013 |
| "Alert even on silent mode" | CANVAS-M (Notifications), git `c76d8d2` | done (Android, seen on hardware per PEND) | `NotificationSettingsScreen.tsx:68`; `SettingsPage.tsx:247` |
| Push TTL long enough to reach a sleeping phone | CLAUDE (OFFLINE stays alertable) | broken | TTL is 10 s: REL-006 |

## Notifications (reviewer E owns this area; IDs cited)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| FCM push on Android | SPEC, DOCS §1.6 | done (seen on hardware per PEND) | `notification_service.py`; `frontend/src/services/notification.ts` |
| APNs push on iOS, critical alerts | SPEC, DOCS §1.6 | partial | code exists, never built or run, no APNs key: PEND item 2 |
| Notification permission request, and the denied state | DOCS §1.6, UIB ("Push notification permission denied" banner) | partial | REL-004 |
| Foreground alerts survive sign-in/out | — | broken | REL-005 |
| Notification channels, wire contract with the backend | PEND | done | `AlertChannels.kt`; `ANDROID_CHANNEL_ALERT` in `backend/src/utils/constants.py` |
| Server-enforced notification preferences | API, PEND | done | `auth.py:182`, `:195`; `test_account.py::TestNotificationPreferences` |
| Preference toggles reflect the OS state | CANVAS-M (Push notifications toggle) | partial | REL-011 |
| Background handler, notification icon | — (platform) | partial | REL-017, REL-018 |
| Survive app hibernation / battery optimisation | — (platform) | missing | REL-014 |

## Guests

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Guest device-scoped token, heartbeat only | CLAUDE, ARCH | done | `auth_middleware.py:106`; `test_devices.py` |
| Guest auto-registers with no account | git `bd663a9`, ARCH | superseded | D1 now requires an invite (`devices.py:98-112`). Until FEAT-001 lands, a signed-out phone cannot register at all |
| Guest badge beside the status badge, neutral styling | CANVAS-M, UIB, CLAUDE | done | `frontend/src/components/GuestBadge.tsx`; `web/src/components/primitives.tsx` (`GuestTag`) |
| Admin removes a guest (detail, mobile Settings list, web Manage guests) | CANVAS-M, CANVAS-W | done | `DeviceDetailScreen.tsx:228`; `SettingsScreen.tsx:53-56`; `SettingsPage.tsx:290-340`. False success toast: FE-013 |
| "Manage guests" row in mobile Settings opens the list | CANVAS-M | broken | no `onPress`: FE-011 |
| Guest promoted on sign-in, demoted on sign-out without a duplicate row | ARCH (extension points) | broken | DB-002, FE-001 |
| Canvas text "alerts are disabled until the owner approves it" | CANVAS-M (detail, guest) | superseded | CLAUDE says guests receive alerts, and the app follows CLAUDE. The canvas text is stale |

## Discovery (devices seen on the WiFi, not registered)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Scan from the phone: mDNS plus a bounded subnet sweep | CLAUDE, git `53848a3` | partial | `frontend/src/services/discovery.ts:207`. Never run on a real network: FEAT-007, PEND item 3 |
| `POST /devices/scan` (admin only), `GET /devices/discovered`, `DELETE …/{id}` | API | done | `devices.py:156`, `:174`, `:196`; `test_discovery.py` |
| Rows keyed by `(wifi_id, ip)`; stale rows dropped | PEND | done | `discovery_service.py`; `TestRescanning` |
| Discovered devices can never be alerted | CLAUDE | done | separate table; `TestDiscoveredIsNotADevice` |
| Web "Devices on your WiFi" panel, All/Registered/Unregistered filter, Ignore | CANVAS-W | partial | `web/src/pages/DashboardPage.tsx:172-281`. Registered devices shown twice: FE-006 |
| Results visible on the phone that scanned | — (gap) | missing | the phone gets only a count toast (`DashboardScreen.tsx:86-92`): FEAT-007 |
| Scan button only for the admin; scan errors shown | CLAUDE error contract | broken | FE-014 |
| UI says "discovered", never "all" | CLAUDE, PEND | done | `DashboardPage.tsx:281` |

## Real-time status

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Authenticated `/ws/status` (JWT as the first frame, timeout) | SPEC, DOCS §1.4, API | done (untested) | `backend/src/routes/websocket.py:20`. No socket tests, token not re-checked: BE-012, SEC-015 |
| Status and battery frames on heartbeat, to the network admin only | DOCS §1.4 | done | `devices.py` heartbeat route; `websocket_manager.py:46` |
| ONLINE→OFFLINE pushed live; device added/removed/moved events | P1 ("Device added/removed events"), UIB | missing | BE-012, FE-005 |
| Reconnect with backoff, Live/Reconnecting indicator | frontend/docs/FEATURES slice 9 | partial | `frontend/src/services/websocket.ts:87-119`; `web/src/hooks/useStatusSocket.ts:52`. Mobile gives up for good: FE-018 |
| Socket closed on logout | SPEC | done | `frontend/src/context/DeviceContext.tsx:154` |
| Lists refresh when membership changes | DOCS §1.4 ("connection state monitoring") | missing | FE-005 |
| Several API workers | — | deferred | single worker until Redis (CLAUDE, Phase 2) |

## Settings & profile (mobile)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Settings screen: account row, change password, devices, notifications, app, about, log out | CANVAS-M | done | `SettingsScreen.tsx:82-222` |
| "Manage devices" row with count | CANVAS-M | partial | navigates to Dashboard (`:110-113`). The count comes from a truncated page: FE-004 |
| "How to register a device?" help | CANVAS-M, UIB | broken | inert row: FE-011 |
| Push / Sound / Vibration toggles | CANVAS-M | partial | server preferences only (`:145-180`): REL-011 |
| Notifications screen (alert on silent) | CANVAS-M (updated), git `c76d8d2` | done | `NotificationSettingsScreen.tsx:62-91` |
| Version row | CANVAS-M | done | `SettingsScreen.tsx:190` (version mismatch: REL-019) |
| Check for updates | CANVAS-M, UIB | superseded | the row was removed rather than faked (REL-019, PLAY-036); Play handles updates. A server-side minimum-version prompt is PLAY-045 |
| Terms of service | CANVAS-M, CANVAS-W, UIB | done | versioned in `web/legal/documents.json`; both Settings rows open it: FEAT-012, PLAY-003 |
| Privacy policy screen, reachable signed out | CANVAS-M, git `5e6f50b` | done | `frontend/src/navigation/AuthNavigator.tsx:34`, `AppNavigator.tsx:37`. Accuracy: REL-016 |
| Profile screen (email, member since, change password) | CANVAS-M, frontend/README | done | `frontend/src/screens/AppStack/ProfileScreen.tsx:93-143` |

## Web dashboard

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Sign in / register / forgot password | CANVAS-W, WEBP | done | `web/src/pages/AuthPage.tsx:20-83` |
| Sidebar layout: Dashboard, Devices, Alerts, Activity, Settings | CANVAS-W, WEBP | done | `web/src/App.tsx:43-49`; `web/src/components/Layout.tsx` |
| Summary tiles (alertable, alerts today, feed status) | CANVAS-W | partial | `DashboardPage.tsx:44-70`. The "WiFi status / network name / signal" tile became "Status feed", because the API has no network record: FEAT-009 |
| Device table, "View all" | CANVAS-W | done | `DashboardPage.tsx:75-80` |
| Device "Details" action, card "···" menu, per-device detail | CANVAS-W | missing | FEAT-013 |
| Devices page: search, status filter, sort, remove with confirm | CANVAS-W | done | `web/src/pages/DevicesPage.tsx:25-252`. Swallowed error: FE-010 |
| Send alert dialog | CANVAS-W | partial | selection works. Sound/Vibration broken (FEAT-006), custom message missing (FEAT-010) |
| Alert history with filters and details | CANVAS-W | done | see Alerts |
| Activity: 7-day chart, delivery rate, most alerted | CANVAS-W | done | `web/src/pages/ActivityPage.tsx:25-57`. Computed client-side from a sample (`web/README.md`) |
| Activity: recent events feed (joins, went offline) | CANVAS-W | partial | alerts only (`ActivityPage.tsx:75-100`): FEAT-014 |
| Settings: change password, notifications, manage guests, privacy, about | CANVAS-W | done | `SettingsPage.tsx:161-403` |
| Settings: email alerts, daily summary email | CANVAS-W (Notifications) | missing | FEAT-011 |
| Settings: profile, WiFi networks/rename, delete account, terms | CANVAS-W | missing | drawn disabled: FEAT-008, FEAT-009, REL-003, FEAT-012 |
| Public `/privacy` page | git `6f5278a`, Play | done | `App.tsx:32-33`. Hosting caveat: REL-021 |
| Live status socket | CANVAS-W | partial | `useStatusSocket.ts`. List never refetches: FE-005 |
| Error banners auto-close; all errors shown | CLAUDE | broken | FE-009, FE-010 |
| Palette parity with mobile | CLAUDE | done | `web/src/styles/tokens.test.ts` |
| Docker image; nginx proxies `/api/v1` and `/ws` | WEBP, DEPLOY | done | `web/Dockerfile`; `web/templates/default.conf.template`. Headers: SEC-008 |
| Mobile app on the web at `/app` | WEBP | partial | builds locally (`npm run web`, port 19006). Not deployed, and by design it cannot register a device (CLAUDE) |
| Web push | — | not planned | inert by design (`web/src/config/firebase.ts`) |

## Admin

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Only the network admin sends alerts | SPEC, DOCS §1.3, CLAUDE | done | `alert_service.py`; `TestAlertAuthorization` |
| Admin sees every device on the network, guests included | CLAUDE, git `bd663a9` | done | `devices.py:127` (with BE-009 caveats) |
| Admin approval before a device joins | ARCH (Phase 2), old FEATURES (Phase 2) | superseded | replaced by D1 invites (FEAT-001) |
| Multi-admin | BRIEF/README (Phase 2), DOCS (Phase 3) | deferred | see the Deferred table |

## Legal / compliance

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Privacy policy, in app and on the web, sharing one text | CANVAS-M, CANVAS-W | partial | written. It omits data the app collects: REL-016 |
| Terms accepted once, where first needed (Sign up for accounts, Join network for guests; no launch screen) | CANVAS-M, CANVAS-W, D11, D13 | done | `RegisterScreen.tsx`, `JoinNetworkScreen.tsx`, `useTermsSync.ts`; `frontend/__tests__/consent.test.tsx`: R-001, FEAT-022 |
| Terms of service (versioned; re-prompt on `TERMS_VERSION` change, `POST /auth/terms`) | CANVAS-M/W, UIB | done | `backend/tests/test_terms.py`: FEAT-012, PLAY-003 |
| Account deletion (in app and on the web) | Play policy, policy text | missing | REL-003 |
| Prominent disclosure before collecting location | Play policy | missing | REL-007 |
| Data safety form, listing, closed test | Play | missing (owner) | REL-021 |
| Alert-history retention as stated (90 days) | policy text | done | `AlertService.prune_expired_logs`, `ALERT_LOG_RETENTION_DAYS`, hourly gate; `test_alerts.py::TestAlertLogRetention`: R-011 |

## Platform

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Health check `GET /health` | API | done | `backend/src/main.py`. Envelope exemption: BE-022 |
| One response envelope, `errors` always an array | CLAUDE, BRIEF | done | `backend/src/utils/responses.py` |
| Correlation ID per session, bound per request | CLAUDE, DOCS | done | `backend/src/middleware/logging_middleware.py:18`; `frontend/src/utils/api-client.ts` |
| Blocking calls off the event loop | CLAUDE | partial | BE-013, BE-014 |
| Error-code vocabulary shared by both apps | CLAUDE | partial | FE-012 |
| Migrations match the models | DEVELOPMENT | done | verified at `e4d060a` (old FEATURES). B1 adds `0007` (was `f3b8d2a61c47`), not yet verified |
| Docker compose: API + PostgreSQL | DEPLOY | done | `backend/docker/docker-compose.yml`. Default password: SEC-010 |
| Android release build Play accepts (API 36, signing, AAB, 16 KB) | DEPLOY | partial | targetSdk 36, release signing from BMD_UPLOAD_* (refuses debug/unsigned), `bundle:android` AAB, R8, 16 KB alignment all in place; the only AAB built so far is signed with a throwaway key: the owner's upload key is still missing. REL-001, REL-002, REL-008, REL-019 |
| iOS build | SPEC, DOCS, README | partial | never built: PEND item 2, FEAT-017 |
| macOS / Windows apps | SPEC wk 4-5, DOCS §1.2, README | missing | no native projects: FEAT-017 |
| Offline handling (no-connection state) | SPEC wk 5-6 and pre-launch checklist | missing | FEAT-016 |
| Crash reporting / monitoring; backups rehearsed | SPEC pre-launch, GitHub_Setup (Sentry), DEPLOY | missing | FEAT-020 |
| CI | BRIEF | deliberately off | staged in `.github/workflows.disabled/` (CLAUDE) |
| Dependency hygiene | — | partial | SEC-012, SEC-013 |

## Planning-brief items that the canvas did not adopt

UIB (the 8-screen brief) predates the canvas, and the canvas wins (CLAUDE). These
items were promised there only. They are listed so the owner can strike them or
build them. They are grouped in FEAT-019.

| Item | Source | Status |
|---|---|---|
| Haptic feedback on Send | UIB "Haptic Feedback" | missing |
| Search bar on the mobile dashboard | UIB §4 (optional) | missing |
| "Owner: …" row on device detail | UIB §6 | missing |
| "See all" link when alert history has more than 5 entries | UIB §6 | missing |
| Low-battery warning on a card | UIB §4 | missing (colour tiers only) |
| Swipe to dismiss the error banner | UIB §8 | missing (the X works) |
| Red errors, green online | UIB palette | superseded (one accent, CLAUDE / PEND) |
| Rounded corners, shadows | UIB, P1 design system | superseded (zero radius, CLAUDE) |

---

## Deferred (explicitly later phase)

Owner decision needed for each. Nothing here is owed for the Play release.

| Feature | Source (phase) | Note |
|---|---|---|
| Device groups; alert a group | DOCS (Phase 2), BRIEF (Phase 2), README (Phase 2), SPEC (Phase 2+), ARCH | no schema yet |
| Multi-admin per network | BRIEF/README (Phase 2), DOCS (Phase 3), SPEC (Phase 2+) | the docs disagree on the phase. D1 members are a first step |
| Guest approval / admin-approved joining | ARCH extension points (Phase 2) | superseded by D1 invites |
| Rate limiting | BRIEF (Phase 2), old FEATURES (Phase 2) | built in-process (SEC-002, M2a); Redis-backed in Phase 2 |
| Redis pub/sub, so the API can run several workers | CLAUDE (Phase 2) | single worker until then |
| Async SQLAlchemy migration | CLAUDE ("until an end-to-end async migration") | no phase named |
| Custom alert sounds | DOCS/BRIEF/README (Phase 3), SPEC (Phase 2+) | — |
| Device location (GPS) | DOCS/README (Phase 3), SPEC (Phase 2+) | conflicts with the product boundary above |
| Alert statistics | DOCS/README (Phase 3), SPEC (Phase 2+) | partly built client-side on web Activity |
| Smart device naming (LLM) | SPEC (Phase 2+) | — |
| Multiple WiFi networks per user | SPEC (Phase 2+), ARCH | the schema allows it. BE-008 is the current problem |
| Persistent connections | SPEC (Phase 2+) | — |
| WiFi scanning for unknown devices | DOCS/README (Phase 3) | **built early**, see Discovery |
| Dark mode | Claude_Design_Prompt ("optional for Phase 2"), UIB ("Future") | — |
| Tablet layout | UIB ("Future Phase 2") | — |
| Edit email address | UIB §7 ("future") | — |

## Conflicts between documents, noted

- **Guests.** CANVAS-M says guests' alerts are "disabled until the owner
  approves". CLAUDE and the code say guests receive alerts. CLAUDE wins. Under D1,
  "auto-register" is replaced by "redeem an invite".
- **Alert button.** frontend/docs/FEATURES slice 7 and UIB disable Send for
  OFFLINE devices. CLAUDE (since `c76d8d2`) keeps OFFLINE alertable. CLAUDE wins.
- **"Partial" alert status.** `web/README.md` and `AlertsPage.tsx:1` say the
  server never partially delivers. It does: authorization is all-or-nothing, but
  push delivery is per device, and a 1-of-3 failure is logged `SENT`. See FEAT-005.
- **Send-alert Sound/Vibration.** `web/README.md` calls them the "recipient's"
  preferences. They are the sender's. See FEAT-006.
- **Platforms.** README "Key Features" lists macOS and Windows, and its Platform
  Status table marks every platform "Planned". Android has shipped to a phone,
  and macOS/Windows do not exist. See FEAT-017.
- **Multi-admin phase.** It is Phase 2 in BRIEF and README, and Phase 3 in DOCS.
- **"WiFi scanning" phase.** It is Phase 3 in DOCS and README, and is already built.
- **`AUTH_*` logs out.** CLAUDE says so. D4 and the code end the session only on
  `AUTH_002`/`AUTH_003` (FE-012). Every other doc now says so (M2a); CLAUDE.md
  waits for the owner (DOC-001).
