# BeepMyDevice — Technical Specification

## 1. Implemented Features (Phase 1)
- **Auth & Sessions (`backend/src/routes/auth.py`, `frontend/src/screens/AuthStack/`, `web/src/pages/AuthPage.tsx`):**
  - Email/password registration & login, 15-min access JWT + 7-day rotating single-use refresh token (`POST /auth/refresh` with 60 s `REFRESH_REUSE_GRACE_SECONDS` window).
  - Password reset via SMTP email (`POST /auth/forgot-password`, `POST /auth/reset-password` → web `/reset-password`), account deletion (`DELETE /auth/account`), Terms acceptance (`POST /auth/terms`).
- **Networks & Invites (`backend/src/routes/networks.py`):**
  - Networks keyed by `(user_id, mac_address)` with multi-BSSID aliases (`network_bssids`).
  - Single-use hashed invite codes (`network_invites`), member management (`network_members`), admin network rename (`PATCH /networks/current`).
- **Devices & Discovery (`backend/src/routes/devices.py`, `frontend/src/services/discovery.ts`):**
  - Owned & guest (`user_id IS NULL`, heartbeat-only device token) registration (`POST /devices/register`), 30 s heartbeat (`POST /devices/heartbeat`), `UNKNOWN` status when BSSID leaves network.
  - Client-side WiFi mDNS + port sweep (`POST /devices/scan` → `discovered_devices` table, separate from `devices`).
- **Alerts & Real-Time (`backend/src/routes/alerts.py`, `backend/src/routes/websocket.py`):**
  - All-or-nothing network authorization (`AlertService.resolve_targets`), FCM/APNs fan-out (`AlertDispatcher`), receipt ack (`POST /alerts/{id}/received` → `RECEIVED`), 90-day alert history (`alert_logs`, `alert_deliveries`).
  - Native Android alarm fallback (`AlertMessagingService` / `AlertRingLedger`, 5 s claim window).
  - Live WebSocket `/ws/status` (max 10 sockets/session, close `4001` on eviction).
- **Probes & Legal:** `GET`/`HEAD /health`, `GET`/`HEAD /health/ready`, static legal HTML (`/privacy`, `/terms`, `/delete-account`) generated from `web/legal/documents.json`.

## 2. Planned / Pending Features (Next Scope)
- **Release Legal & Deploy Prep (`BMD-1`):** Replace `[PLACEHOLDER]` fields in `web/legal/documents.json`, pass `npm run legal:check`, run `npm run legal:sync` in `frontend/`.
  - Files: `web/legal/documents.json`, `frontend/` synced legal assets.
  - UI impact: `yes` (static legal pages & mobile `LegalDocumentScreen.tsx`).
- **iOS APNs Token Registration (`BMD-2`):** Send native APNs device token on iOS instead of FCM token so backend `apns_sender` can deliver directly.
  - Files: `frontend/src/services/` (push registration), `frontend/__tests__/`.
  - UI impact: `no`.
- **Mobile "Alert All" (`BMD-3`, `FEAT-015`):** Add one-tap "Alert All" on `frontend/src/screens/AppStack/DashboardScreen.tsx` using existing `POST /alerts/send` batch support.
  - Files: `frontend/src/screens/AppStack/DashboardScreen.tsx`, `frontend/src/hooks/`, `frontend/__tests__/`.
  - UI impact: `yes` (mobile dashboard).
- **User Profile Endpoints & Web UI (`BMD-4`, `FEAT-008`):** Optional display name / photo endpoints (`PATCH /auth/profile`) and web settings wiring, or removal from design canvas.
  - Files: `backend/src/routes/auth.py`, `backend/src/schemas/`, `backend/src/services/`, `web/src/pages/SettingsPage.tsx`.
  - UI impact: `yes` (web settings / mobile `ProfileScreen.tsx`).
- **Multi-Worker Redis Pub/Sub (`BMD-5`, Phase 2):** Move `WebSocketManager` broadcast and `rate_limit.py` counters from in-memory to Redis to lift `--workers 1`.
  - Files: `backend/src/services/websocket_manager.py`, `backend/src/middleware/rate_limit.py`, `backend/src/config.py`, `backend/docker/docker-compose.yml`.
  - UI impact: `no`.
- **Web CI Workflow & Proxy Hardening (`BMD-6`):** Add staged `web-tests.yml` in `.github/workflows.disabled/` and document/validate `CORS_ORIGINS` / `FORWARDED_ALLOW_IPS` production defaults.
  - Files: `.github/workflows.disabled/web-tests.yml`, `backend/docker/docker-compose.yml`.
  - UI impact: `no`.

## 3. Contracts & Edge Cases
1. **Response Envelope:** Every HTTP response (except `/health`, `/health/ready`) uses `{success, data, errors}` with `data.pagination` for lists.
2. **Error Codes:** `AUTH_002` (after failed refresh) and `AUTH_003` (without `field`) end the session silently; all other `AUTH_*`/`VAL_*` render inline or as 5 s banners.
3. **BSSID Validation:** `validate_bssid` uses `fullmatch`; placeholder `02:00:00:00:00:00` and surrounding whitespace are rejected.
4. **Alertability:** Only `UNKNOWN` blocks alerts; `OFFLINE` devices remain alertable via FCM/APNs.
5. **WebSocket Close `4001`:** Clients must NOT auto-reconnect on `4001` (`WS_SUPERSEDED`).
6. **Web Proxy:** Dashboard calls `/api/v1/*`; Vite/nginx strips `/api/v1` before forwarding to FastAPI.
