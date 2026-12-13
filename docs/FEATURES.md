# Features

The complete feature inventory: every feature any document in this repository
has promised, with its state **as the code stands**. Where a document and the
code disagree, the code wins. Defects and gaps are not described here; they
live in [`AUDIT.md`](AUDIT.md), and this file only cites their IDs.

First mapped 2026-12-05 by reviewer F, read from the code. Re-mapped
2026-12-13 against the working tree of `fix/pending-items` (uncommitted on top
of `926d8ea`): every row whose AUDIT finding has since been fixed or verified
now says so, and the evidence points at the fixing ID rather than at line
numbers that have moved. Updated again after batch 2 (uncommitted on top of
`2f96281`). Read from the code and the AUDIT register; nothing was
built or installed for this pass beyond re-running the three test suites.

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
(2026-12-13, after batch 2 of `fix/pending-items`: backend 656, mobile 578,
web 299). It does **not** mean the feature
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
| D1–D13 | Decisions in `docs/AUDIT.md` | working |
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
| Session refresh (token refresh) | P1 "Token refresh" | done | `POST /auth/refresh`, rotating with reuse detection; both api-clients refresh transparently (M2a). A retry of the just-superseded token within `REFRESH_REUSE_GRACE_SECONDS` (60) gets the same pair back instead of ending the session (FEAT-003, migration 0015) |
| Logout (revocation) | SPEC, DOCS §1.1, API | done | sessions in `auth_sessions`, checked per request; also logout-all, password change/reset (SEC-004, M2a) |
| Logout confirmation dialog | CANVAS-M, UIB | done | `SettingsScreen.tsx` (`useLogoutConfirm`, single submit: PLAY-028); logout clears this install's push token on the server (REL-015) |
| Change password (mobile Profile, web Settings) | CANVAS-M, CANVAS-W, API | done | `auth.py:106`; `ProfileScreen.tsx:105-143`; `web/src/pages/SettingsPage.tsx:161`; `test_account.py::TestChangePassword` |
| Forgot password (request email) | CANVAS-M/W link, API | done | `auth.py:140`; `ForgotPasswordScreen.tsx`; `web/src/pages/AuthPage.tsx:83` |
| Reset password (consume the emailed link) | API | done | web `/reset-password` page (`web/src/pages/ResetPasswordPage.tsx`), `PASSWORD_RESET_URL_BASE` points at it: BE-011 (+FE-015) |
| Password reset email delivery | DEPLOY (PUSH_SETUP "optional") | done | SMTP with a verified STARTTLS context (R-004); production refuses to boot without SMTP, and the token is never logged (SEC-005). The send is a detached task, and known and unknown addresses take the same path, so timing does not reveal an account: SEC-007 |
| Show/hide password toggle | CANVAS-M, UIB | done | `frontend/src/components/TextField.tsx:79-87`; git `f5d3e68` |
| Password strength meter, confirm-match hint (mobile) | CANVAS-M, UIB | done | `RegisterScreen.tsx:57-68`, `:157-165` |
| Confirm password (web) | CANVAS-W | done | `web/src/pages/AuthPage.tsx:45-68` |
| Live "email available" check at sign-up | CANVAS-M, UIB | missing | shows "Looks good" (format only) at `RegisterScreen.tsx:91-96`: FEAT-018 |
| Terms and privacy consent checkbox at sign-up | CANVAS-M, CANVAS-W | done | `RegisterScreen.tsx` (replaced by an "already accepted" line when this phone has accepted the current version); `web/src/pages/AuthPage.tsx`; D11, D13, R-001 |
| Session restore on launch (splash) | CANVAS-M, UIB, frontend/README | done | `frontend/src/navigation/RootNavigator.tsx:20` |
| `AUTH_002`/`AUTH_003` end the session (and are not shown); other `AUTH_*` are banners | CLAUDE, D4 | done | `isAuthError` in both `types/api.ts`; mobile `ErrorContext`, web `useApiErrors`: FE-012, FE-010 |
| Profile: display name, avatar, edit, "Admin since" | CANVAS-M (profile row), CANVAS-W (Account) | missing | no profile endpoint; the web's disabled controls were removed (the canvas still draws them): FEAT-008 |
| Email verification ("Email verified · Resend") | CANVAS-W | missing | FEAT-011 |
| Delete account (in app and on the web) | CANVAS-W (Danger zone), privacy policy text | done | `DELETE /auth/account`; `DeleteAccountScreen.tsx`, web `DeleteAccountDialog`, static `/delete-account` page: REL-003 |
| Credentials in secure storage | — (hardening) | done (mobile) / accepted (web) | Keystore/Keychain via `frontend/src/utils/credentials.ts` (FE-008); web localStorage under D5 with a CSP (SEC-009) |
| Rate limiting on login / forgot / register | SPEC pre-launch, BRIEF (Phase 2) | done | in-process, single worker; table in `docs/API.md` (SEC-002, M2a) |

## Devices & registration

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Auto-register on app launch | DOCS §1.2, P1 | done | `frontend/src/hooks/useDeviceRegistration.ts:74`; `backend/src/routes/devices.py:90` |
| Detect device type iOS/Android/Windows/macOS | DOCS §1.2, P1 | done | `frontend/src/services/device.ts:76`. Only Android and iOS builds exist: FEAT-017 |
| Read WiFi BSSID (and SSID) | DOCS §1.2, CLAUDE | done | `device.ts:93-129`. Permission handling: FE-007, REL-007, REL-009, REL-010 |
| Placeholder BSSIDs rejected on both sides | CLAUDE | done | `validate_bssid` (`fullmatch`) on register, heartbeat and scan (`backend/src/utils/validators.py`); `frontend/src/services/device.ts`: R-002 |
| One phone = one row (install id, push token) | git `38a86cd`, `82b804d` | done | partial unique indexes plus an advisory lock (`device_identity.py`); verified through sign-out, sign-in, account switch and reinstall: BE-001, DB-001, DB-002, BE-003, FE-001, FE-002 |
| Location permission explained / re-requested | frontend/docs/FEATURES slice 6 | done | disclosure before the prompt, denied/approximate notices with retry: FE-007, REL-007, REL-009 |
| Device list scoped to the caller's network | SPEC, DOCS §1.2, API | done | `in_network_now` excludes devices that left (UNKNOWN), keeps OFFLINE: BE-009 (D2) |
| Device list pagination (all devices reachable) | DOCS, API | done | both apps load every page at `MAX_PAGE_SIZE`, de-duplicated by `device_id`: FE-003, FE-004, BE-010 |
| Sort: online first, then by name | UIB | superseded | the API sorts by a stable key (`device_name, device_id`) so pages never repeat or skip (BE-010) |
| Device detail (OS, last seen, battery, registered, ID, history) | CANVAS-M, UIB, API | done | `frontend/src/screens/AppStack/DeviceDetailScreen.tsx:111-206`; `devices.py:212` |
| Heartbeat every 30 s with battery and BSSID | DOCS §1.2, SPEC, CLAUDE | done | `useDeviceRegistration.ts:122`; `devices.py:229`; `TestHeartbeat` |
| Heartbeat from a foreign BSSID → `UNKNOWN` | CLAUDE | done | `device_service.py`; `test_alerts.py::TestAlertAuthorization` |
| Derived status ONLINE/OFFLINE/UNKNOWN | DOCS §1.4, CLAUDE | done | `device_service.effective_status`; `TestStatusGoesStale` |
| Battery level display, null shows nothing | DOCS §1.2, CANVAS-M | done | `frontend/src/components/BatteryIndicator.tsx:1-28` |
| Remove device (admin), with confirmation | SPEC, DOCS §1.2, CANVAS-M | done | `DELETE /devices/{id}`; `DeviceDetailScreen.tsx`; failures are shown (FE-013) |
| Owner removing their own device on someone else's network | — (gap) | done | a member leaves through `DELETE /networks/memberships/{wifi_id}`, which removes their devices there: FEAT-002 |
| Re-register on BSSID change, push-token rotation | DOCS §1.6, P1 | done | registrations are queued, never dropped (`utils/serial.ts`): FE-002 |
| Stale rows pruned | privacy policy text | done | push-token supersede, and look-alike rows pruned after `DEVICE_RETIRE_AFTER_DAYS` (30) of silence: BE-004, BE-026 |
| Update prompt for an unsupported app version | — (DEP-019) | done | `min_app_version` from register; `useUpdatePrompt`: DEP-019, PLAY-045 |

## Networks & invites (decision D1)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| A network is created by its admin's first device | ARCH, D1, D10 | done | `network_service.py`; only on a user's first registration, or an explicit "Use this WiFi as my network": D10, BE-023 |
| BSSID pre-claim cannot capture someone else's group | D1 | done | network identity is admin + BSSID: SEC-001, BE-006 |
| One router = one network (other bands and mesh nodes are aliases) | CLAUDE, git `e4d060a` | done | `adopt_bssid` with SSID backfill; `network_bssids` keyed `(user_id, mac_address)`: BE-007, DB-006, DB-007 |
| Explicit current/home network | — (gap) | done | `current_network_id` is the oldest administered network, not heartbeat order: BE-008 |
| Admin creates / lists / revokes invite codes (API) | D1 | done | `backend/src/routes/networks.py` (`/networks/invites`) |
| Redeem invite: signed-in user (`POST /networks/join`) or guest (`invite_code` on register) | D1 | done | `routes/networks.py`, `routes/devices.py`; membership persists (`TestMembershipResolution`) |
| Invite UI: show code/QR (admin), enter or scan code (joiner), both apps | D1 | done | mobile `InviteScreen`, `JoinNetworkScreen`; web `InvitesSection`: FEAT-001 |
| Member list and remove member | D1 ("admin can remove a member") | done | `DELETE /networks/members/{member_user_id}` (`routes/networks.py`), `removeMember` in both apps, mobile Network members screen and web MembersSection: FEAT-002 |
| Show current network name / router MAC; rename network | SPEC (Settings), CANVAS-W (WiFi networks, WiFi status tile), frontend/README | done | `GET`/`PATCH /networks/current` (rename is admin-only and sets `display_name`, never the SSID); network section in web Settings with Rename, and in mobile Settings (`settings/NetworkSection.tsx`): FEAT-009, `tests/test_networks.py::TestNetworkRecord` |
| Several networks per user | ARCH (extension points), SPEC (Phase 2+) | deferred | see the Deferred table |

## Alerts & sound

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Send to one device (confirm modal, sending state, toast) | SPEC, CANVAS-M, UIB | done | `DashboardScreen.tsx`, `DeviceDetailScreen.tsx` (toast from detail too: FE-013); `AlertModal` |
| Send to several / all (web Select all) | CANVAS-W, API | done | `web/src/components/SendAlertDialog.tsx`: an explicit list up to `MAX_ALERT_TARGETS` (100), otherwise the whole network (`device_ids: []`) |
| Alert the whole network from the phone | SPEC, DOCS §1.3 | missing | mobile is per device only: FEAT-015 |
| Three-stage authorization, all-or-nothing | CLAUDE, ARCH | done | `AlertService.resolve_targets`; `test_alerts.py::TestAlertAuthorization` |
| OFFLINE alertable, only UNKNOWN blocks (mirrored in 3 places) | CLAUDE, PEND | done | `test_alerts.py::TestQuietDevicesAreStillTargets`; `frontend/src/utils/helpers.ts`; `web/src/utils/devices.ts` |
| Guests receive and cannot send (`ALERT_005`) | CLAUDE, git `bd663a9` | done | `auth_middleware.py:175`; `test_rejects_guest_sender_with_alert_005` |
| Route per platform (APNs/FCM) | SPEC, DOCS §1.3 | done | `notification_service.py:123`; tested with mocks |
| Retry with backoff; dead tokens cleared | DOCS §1.6 | done | FCM `INVALID_ARGUMENT` naming the token is `TOKEN_INVALID` (cleared, not retried); an unconfigured provider is `PUSH_001`, never retried: BE-018, R-016 |
| Per-device delivery status in the send response | frontend/docs/FEATURES slice 8, API | done | `delivery_status` per target; a notifications-off target is `SUPPRESSED` with `ALERT_006`, not a failure: BE-015 |
| Per-device delivery kept in history | CANVAS-W (Alerts, Alert details) | done | `alert_deliveries`, returned as `deliveries` by both history endpoints; shown in web Alert details and mobile device history. A partial delivery is `SENT` overall with `FAILED` rows; there is no separate "Partial" status: FEAT-005 |
| Alert status RECEIVED (acknowledgement) | DOCS §1.3, P1, PEND item 1 | done (not yet seen on a phone) | `POST /alerts/{alert_id}/received`, called from the app's push handler (`services/alertReceipt.ts`); `test_alert_receipts.py`: FEAT-004 |
| Alert history (all; per device) | SPEC, DOCS §1.3, CANVAS-M/W | done | `GET /alerts/logs`, `/alerts/logs/device/{id}`; scoped to the device's current network (SEC-014) |
| Alert history filters (range, device, status, outcome) and details dialog | CANVAS-W | done | `web/src/pages/AlertsPage.tsx`; the outcome filter matches any target's delivery. Filters apply per page (`web/README.md`) |
| Custom alert message | CANVAS-W | missing | the request carries `device_ids` only; the disabled field was removed (the canvas still draws it): FEAT-010 |
| Per-alert Sound / Vibration in the send dialog | CANVAS-W | done (relabelled) | labelled "on your own devices", with a note that a recipient's phone follows its owner's settings: FEAT-006 |
| Sound + vibration on the receiving phone | SPEC, DOCS §1.3 | done (Android) | data-only push; the app posts one insistent ringing notification with Stop in every state (`AlertAlarm.kt`): REL-012, REL-013. If JS does not claim a push within 5 s, a native fallback rings it (`AlertMessagingService`, `AlertRingLedger`; REL-027, not yet seen on a phone). DND copy matches behaviour: REL-026 |
| "Alert even on silent mode" | CANVAS-M (Notifications), git `c76d8d2` | done (Android, seen on hardware per PEND) | `NotificationSettingsScreen.tsx:68`; `SettingsPage.tsx:247` |
| Push TTL long enough to reach a sleeping phone | CLAUDE (OFFLINE stays alertable) | done | `ALERT_PUSH_TTL_SECONDS` = 300: REL-006 |

## Notifications (reviewer E owns this area; IDs cited)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| FCM push on Android | SPEC, DOCS §1.6 | done (seen on hardware per PEND) | `notification_service.py`; `frontend/src/services/notification.ts` |
| APNs push on iOS, critical alerts | SPEC, DOCS §1.6 | partial | code exists, never built or run, no APNs key: PEND item 2 |
| Notification permission request, and the denied state | DOCS §1.6, UIB ("Push notification permission denied" banner) | done | pre-prompt, denied notice, Open settings, recheck on return: REL-004, PLAY-049 |
| Foreground alerts survive sign-in/out | — | done | listener tied to the push token: REL-005 |
| Notification channels, wire contract with the backend | PEND | done | `AlertChannels.kt`; `ANDROID_CHANNEL_ALERT` in `backend/src/utils/constants.py` |
| Server-enforced notification preferences | API, PEND | done | `auth.py:182`, `:195`; `test_account.py::TestNotificationPreferences` |
| Preference toggles reflect the OS state | CANVAS-M (Push notifications toggle) | done | "Off in system settings" while the OS blocks notifications: REL-011 |
| Background handler, notification icon | — (platform) | done | handler registered in `index.js`; `ic_notification`: REL-017, REL-018 |
| Survive app hibernation / battery optimisation | — (platform) | done | "Keep alerts working" notice and the battery Help topic: REL-014, PLAY-039 |

## Guests

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Guest device-scoped token, heartbeat only | CLAUDE, ARCH | done | `auth_middleware.py:106`; `test_devices.py` |
| Guest auto-registers with no account | git `bd663a9`, ARCH | superseded | D1 requires an invite; a signed-out phone joins through Join network (FEAT-001) |
| Guest badge beside the status badge, neutral styling | CANVAS-M, UIB, CLAUDE | done | `frontend/src/components/GuestBadge.tsx`; `web/src/components/primitives.tsx` (`GuestTag`) |
| Admin removes a guest (detail, mobile Settings list, web Manage guests) | CANVAS-M, CANVAS-W | done | `DeviceDetailScreen.tsx`, `SettingsScreen.tsx`, `SettingsPage.tsx`; success shown only on success (FE-013) |
| "Manage guests" row in mobile Settings opens the list | CANVAS-M | done | scrolls to Guest management: FE-011 |
| Guest promoted on sign-in, demoted on sign-out without a duplicate row | ARCH (extension points) | done | one install is one row: DB-002, FE-001 |
| Canvas text "alerts are disabled until the owner approves it" | CANVAS-M (detail, guest) | superseded | CLAUDE says guests receive alerts, and the app follows CLAUDE. The canvas text is stale |

## Discovery (devices seen on the WiFi, not registered)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Scan from the phone: mDNS plus a bounded subnet sweep | CLAUDE, git `53848a3` | partial | `frontend/src/services/discovery.ts` (one mDNS browse per type, R-006; TCP sweep via `LanProbeModule.kt`). Never run on a real home network: PEND item 3 |
| `POST /devices/scan` (admin only), `GET /devices/discovered`, `DELETE …/{id}` | API | done | `devices.py:156`, `:174`, `:196`; `test_discovery.py` |
| Rows keyed by `(wifi_id, ip)`; stale rows dropped | PEND | done | `discovery_service.py`; `TestRescanning` |
| Discovered devices can never be alerted | CLAUDE | done | separate table; `TestDiscoveredIsNotADevice` |
| Web "Devices on your WiFi" panel, Ignore | CANVAS-W | done | `web/src/pages/DashboardPage.tsx` lists only discovered (unregistered) rows, so a registered device appears once: FE-006 |
| Results visible on the phone that scanned | — (gap) | done | "Devices on your WiFi" screen (`DiscoveredScreen.tsx`, `useDiscovered`) with Ignore and the partial-discovery note, never a Send alert: FEAT-007, `__tests__/discovered.test.tsx` |
| Scan button only for the admin; scan errors shown | CLAUDE error contract | done | `is_network_admin` from register hides Scan from members and guests; refusals show the server's message: FE-014 |
| UI says "discovered", never "all" | CLAUDE, PEND | done | `DashboardPage.tsx`; mobile scan note (PLAY-017) |

## Real-time status

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Authenticated `/ws/status` (JWT as the first frame, timeout) | SPEC, DOCS §1.4, API | done | `backend/src/routes/websocket.py`; `tests/test_websocket.py`; revoked sessions closed: BE-012, SEC-015 |
| Status and battery frames, to the network's admin and members | DOCS §1.4, D12 | done | `network_audience`; typed frames `subscribed`, `device_status`, `device_added`, `device_removed`: BE-012 |
| ONLINE→OFFLINE pushed live; device added/removed/moved events | P1 ("Device added/removed events"), UIB | done | periodic offline sweep (one conditional UPDATE, BE-029). A removed member, and a removed device's owner, get `device_removed`: BE-027 |
| Reconnect with backoff, Live/Reconnecting indicator | frontend/docs/FEATURES slice 9 | done | mobile reopens a socket that gave up on foreground and pull-to-refresh, and keeps the online count visible: FE-018. A socket evicted by the per-session cap (close code 4001 `WS_SUPERSEDED`, BE-030) is not reopened; the web shows live updates paused with a Reconnect button |
| Socket closed on logout | SPEC | done | `frontend/src/context/DeviceContext.tsx` |
| Lists refresh when membership changes | DOCS §1.4 ("connection state monitoring") | done | refetch on non-status frames, reconnect and foreground: FE-005 |
| Several API workers | — | deferred | single worker until Redis (CLAUDE, Phase 2) |

## Settings & profile (mobile)

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Settings screen: account row, change password, devices, notifications, app, about, log out | CANVAS-M | done | `SettingsScreen.tsx:82-222` |
| "Manage devices" row with count | CANVAS-M | done | navigates to Dashboard; the count covers every page (FE-004) |
| "How to register a device?" help, battery help | CANVAS-M, UIB | done | `HelpScreen.tsx` (two topics): FE-011, R-008, PLAY-039 |
| Push / Sound / Vibration toggles | CANVAS-M | done | server preferences, saved per key with failures shown (PLAY-024); OS state shown beside them (REL-011) |
| Notifications screen (alert on silent) | CANVAS-M (updated), git `c76d8d2` | done | `NotificationSettingsScreen.tsx:62-91` |
| Version row | CANVAS-M | done | `APP_VERSION` from `package.json` (REL-019) |
| Check for updates | CANVAS-M, UIB | superseded | the row was removed rather than faked (REL-019, PLAY-036); Play handles updates, and the app prompts below the server's `min_app_version` (DEP-019, PLAY-045) |
| Terms of service | CANVAS-M, CANVAS-W, UIB | done | versioned in `web/legal/documents.json`; both Settings rows open it: FEAT-012, PLAY-003 |
| Privacy policy screen, reachable signed out | CANVAS-M, git `5e6f50b` | done | `frontend/src/navigation/AuthNavigator.tsx:34`, `AppNavigator.tsx:37`. Accuracy: REL-016 |
| Profile screen (email, member since, change password) | CANVAS-M, frontend/README | done | `frontend/src/screens/AppStack/ProfileScreen.tsx` |
| Offline banner | SPEC wk 5-6 | done | `@react-native-community/netinfo` probing `HEAD /health`; "No connection" strip on every screen: FEAT-016 |

## Web dashboard

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Sign in / register / forgot password | CANVAS-W, WEBP | done | `web/src/pages/AuthPage.tsx:20-83` |
| Sidebar layout: Dashboard, Devices, Alerts, Activity, Settings | CANVAS-W, WEBP | done | `web/src/App.tsx:43-49`; `web/src/components/Layout.tsx` |
| Summary tiles (alertable, alerts today, WiFi status) | CANVAS-W | done | `DashboardPage.tsx`; the third tile is the canvas's WiFi tile, naming the network from `GET /networks/current` (no signal strength: the server cannot measure it): FEAT-009 |
| Device table, "View all" | CANVAS-W | done | `DashboardPage.tsx` |
| Device "Details" action, card "···" menu, per-device detail | CANVAS-W | done | Details on every Dashboard and Devices row opens `DeviceDetailDrawer.tsx` (`GET /devices/{id}`, its alert history, Send and admin-only Remove): FEAT-013 |
| Devices page: search, status filter, sort, remove with confirm | CANVAS-W | done | `web/src/pages/DevicesPage.tsx`; every non-field error reaches the banner (FE-010) |
| Send alert dialog | CANVAS-W | partial | selection and whole-network send work, outcome named per device; Sound/Vibration relabelled (FEAT-006); no custom message (FEAT-010) |
| Alert history with filters and details | CANVAS-W | done | see Alerts |
| Activity: 7-day chart, delivery rate, most alerted | CANVAS-W | done | `web/src/pages/ActivityPage.tsx`; the delivery rate counts per target and reports notifications-off apart (FEAT-005). Computed client-side from a sample (`web/README.md`) |
| Activity: recent events feed (joins, went offline) | CANVAS-W | partial | alerts only: FEAT-014 (deferred, D8) |
| Settings: change password, notifications, manage guests, invites, members, privacy, terms, delete account, about | CANVAS-W | done | `SettingsPage.tsx`, `InvitesSection`, `MembersSection`, `DeleteAccountDialog`: REL-003, FEAT-012 |
| Settings: email alerts, daily summary email | CANVAS-W (Notifications) | missing | FEAT-011 (deferred, D8) |
| Settings: profile, WiFi networks/rename | CANVAS-W | partial | WiFi network with Rename done (FEAT-009); profile has no endpoint, and its controls stay removed: FEAT-008 |
| Public `/privacy`, `/terms`, `/delete-account` pages | git `6f5278a`, Play | done | rendered at build time from `web/legal/documents.json`; the release build refuses placeholders (R-003, owner fills them). Hosting caveat: REL-021 |
| Live status socket | CANVAS-W | done | `useStatusSocket.ts`; the list refetches on reconnect and focus (FE-005) |
| Session shared safely across tabs | — (R-007) | done | refresh under a cross-tab lock (`web/src/utils/refresh-lock.ts`) |
| Error banners auto-close; all errors shown | CLAUDE | done | `ErrorBanner` closes after 5 s and has Dismiss: FE-009, FE-010 |
| Palette parity with mobile | CLAUDE | done | `web/src/styles/tokens.test.ts` |
| Docker image; nginx proxies `/api/v1` and `/ws` | WEBP, DEPLOY | done | `web/Dockerfile`; `web/templates/default.conf.template`. Headers: SEC-008 |
| Mobile app on the web at `/app` | WEBP | partial | builds locally (`npm run web`, port 19006). Not deployed, and by design it cannot register a device (CLAUDE) |
| Web push | — | not planned | the inert Firebase plumbing was removed (QUAL-025) |

## Admin

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Only the network admin sends alerts | SPEC, DOCS §1.3 | superseded | D12: the admin **or an invited member** may send; guests may not (`ALERT_005`). `TestAlertAuthorization` |
| Admin sees every device on the network, guests included | CLAUDE, git `bd663a9` | done | `GET /devices/list`; members see the same list (D12) |
| Admin approval before a device joins | ARCH (Phase 2), old FEATURES (Phase 2) | superseded | replaced by D1 invites (FEAT-001) |
| Multi-admin | BRIEF/README (Phase 2), DOCS (Phase 3) | deferred | see the Deferred table |

## Legal / compliance

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Privacy policy, in app and on the web, sharing one text | CANVAS-M, CANVAS-W | done (owner review pending) | `web/legal/documents.json`, synced to the app; checked against what the code collects (REL-016, PLAY-007). Operator placeholders: R-003 |
| Terms accepted once, where first needed (Sign up for accounts, Join network for guests; no launch screen) | CANVAS-M, CANVAS-W, D11, D13 | done | `RegisterScreen.tsx`, `JoinNetworkScreen.tsx`, `useTermsSync.ts`; `frontend/__tests__/consent.test.tsx`: R-001, FEAT-022 |
| Terms of service (versioned; re-prompt on `TERMS_VERSION` change, `POST /auth/terms`) | CANVAS-M/W, UIB | done | `backend/tests/test_terms.py`: FEAT-012, PLAY-003 |
| Account deletion (in app and on the web) | Play policy, policy text | done | REL-003 |
| Prominent disclosure before collecting location | Play policy | done | REL-007; nothing is sent before terms acceptance (PLAY-005, PLAY-029) |
| Data safety form, listing, closed test | Play | missing (owner) | REL-021 |
| Alert-history retention as stated (90 days) | policy text | done | `AlertService.prune_expired_logs`, `ALERT_LOG_RETENTION_DAYS`, hourly gate; `test_alerts.py::TestAlertLogRetention`: R-011 |

## Platform

| Feature | Promised in | Status | Evidence |
|---|---|---|---|
| Health check `GET`/`HEAD /health`, readiness `/health/ready` | API | done | `backend/src/main.py`: `/health` is liveness; `/health/ready` checks `SELECT 1` and the Alembic head (`services/readiness.py`, 503 otherwise, rate-limited, 3 s bound): DEP-013. Both are outside the envelope: BE-022 |
| One response envelope, `errors` always an array | CLAUDE, BRIEF | done | `backend/src/utils/responses.py` |
| Correlation ID per session, bound per request | CLAUDE, DOCS | done | `backend/src/middleware/logging_middleware.py:18`; `frontend/src/utils/api-client.ts` |
| Blocking calls off the event loop | CLAUDE | done | push fan-out on `PushTarget` snapshots (R-005, BE-013); admin checks under `run_blocking` (R-010, BE-014) |
| Error-code vocabulary shared by both apps | CLAUDE | done | D4 rule identical in both `types/api.ts`; `ALERT_ERROR_CODES` covers ALERT_001–008: FE-012 |
| Migrations match the models | DEVELOPMENT | done | 17 revisions, head `0017`; `downgrade base` / `upgrade head` / `check` clean on PG17 through `tests/test_migrations.py` (2026-12-13, batch 2) |
| Docker compose: API + PostgreSQL + dashboard | DEPLOY | done | `backend/docker/docker-compose.yml`; required password, loopback ports (SEC-010) |
| Android release build Play accepts (API 36, signing, AAB, 16 KB) | DEPLOY | partial | targetSdk 36, release signing from BMD_UPLOAD_* (refuses debug/unsigned), `bundle:android` AAB, R8, 16 KB alignment all in place; the only AAB built so far is signed with a throwaway key: the owner's upload key is still missing. REL-001, REL-002, REL-008, REL-019 |
| iOS build | SPEC, DOCS, README | partial | never built: PEND item 2, FEAT-017 |
| macOS / Windows apps | SPEC wk 4-5, DOCS §1.2, README | missing | no native projects: FEAT-017 |
| Offline handling (no-connection state) | SPEC wk 5-6 and pre-launch checklist | done (mobile) | FEAT-016 |
| Crash reporting / monitoring; backups rehearsed | SPEC pre-launch, GitHub_Setup (Sentry), DEPLOY | partial | decided by default as Play Vitals only, pending owner confirmation; global JS handler and native symbols in; uptime check and restore rehearsal are owner items: FEAT-020 |
| CI | BRIEF | deliberately off | staged in `.github/workflows.disabled/` (CLAUDE) |
| Dependency hygiene | — | done (runtime) | pip-audit 0; npm `--omit=dev` 0 in both apps; dev-only advisories wait for the vite/vitest upgrade: SEC-012, SEC-013 |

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
- **"Partial" alert status.** CANVAS-W draws a "Partial" filter. Authorization
  is all-or-nothing, but delivery is per device: a 1-of-3 failure is `SENT`
  overall with one `FAILED` delivery, and the web filters on per-target outcomes
  instead of a separate status (FEAT-005).
- **Platforms.** README "Key Features" lists macOS and Windows, and its Platform
  Status table marks every platform "Planned". Android has shipped to a phone,
  and macOS/Windows do not exist. See FEAT-017.
- **Multi-admin phase.** It is Phase 2 in BRIEF and README, and Phase 3 in DOCS.
- **"WiFi scanning" phase.** It is Phase 3 in DOCS and README, and is already built.
- **Removed web controls the canvas still draws.** CANVAS-W shows a profile, a
  network Rename and a custom alert message. The dashboard omits them until
  endpoints exist (FEAT-008, FEAT-009, FEAT-010); the canvas is left for the
  owner to change.
