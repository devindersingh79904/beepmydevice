# BeepMyDevice — Architecture

## System Diagram

```mermaid
flowchart LR
    Mobile["React Native App\n(Android / iOS)"] -->|HTTPS + WS /ws/status| API["FastAPI API\n(--workers 1, Uvicorn)"]
    Web["React 18 Dashboard\n(Vite / Nginx)"] -->|"/api/v1/* -> /*\n/ws/* -> /ws/*"| API
    API -->|SQLAlchemy 2.0 sync\nvia run_blocking| DB[(PostgreSQL 17)]
    API -->|firebase-admin| FCM["Firebase Cloud Messaging\n(Android Push)"]
    API -->|HTTP/2 ES256 JWT| APNs["Apple Push Notification\nService (iOS Push)"]
    API -->|SMTP STARTTLS| Mail["Transactional Email\n(Password Reset)"]
    FCM --> Mobile
    APNs --> Mobile
```

## Tech Stack
| Layer | Stack |
|---|---|
| Backend | Python 3.11/3.12, FastAPI 0.165, Starlette 1.10, SQLAlchemy 2.0 (sync via `run_blocking`), Alembic (0001–0018), PostgreSQL 17, PyJWT, bcrypt, `firebase-admin`, `httpx[http2]`, `pytest` |
| Mobile | React Native 0.88.1 (New Arch, Hermes), TypeScript strict, React Navigation 7, axios, `@react-native-firebase/messaging`, `react-native-keychain`, `react-native-zeroconf`, `@react-native-community/netinfo`, native `AlertAlarm.kt`, Jest |
| Web | React 18, Vite 5, `react-router-dom` 7, axios, nginx (reverse proxy strips `/api/v1`), Vitest + Testing Library |

## Layering & Data Flow
- **Backend:** `routes/` (HTTP/WS only) → `services/` (pure domain logic, raises `LookupError`/`PermissionError`/`ValueError`) → `models/` (SQLAlchemy ORM). `src/utils/errors.py::api_error` maps domain exceptions to the standard `{success, data, errors}` envelope.
- **Clients:** `screens/` or `pages/` → `hooks/` & `contexts/` → `services/` → single `utils/api-client.ts` (axios with proactive + single-flight JWT refresh; web uses `refresh-lock.ts` across tabs).
- **Network Identity & Trust Boundary:**
  - `wifi_networks` is keyed by `(user_id, mac_address)` — never BSSID alone. Mesh/multi-band BSSIDs live in `network_bssids`.
  - Non-admins join via single-use hashed `network_invites` (`network_members`).
  - Guest devices (`devices.user_id IS NULL`) get a device-scoped token valid only for heartbeat.
  - WiFi discovery (`frontend/src/services/discovery.ts`) runs on the phone (mDNS + port sweep) and posts to `POST /devices/scan` into `discovered_devices` (never `devices`).
- **Alert Delivery Flow:**
  1. `POST /alerts/send` → `AlertDispatcher` → `AlertService.resolve_targets` (all targets share `wifi_id`, caller is admin/member, no target left).
  2. `open_alert` persists `alert_logs` + `PENDING` `alert_deliveries` rows.
  3. Push fan-out (`gather_with_limit`) sends to FCM/APNs with `alert_id`; `record_outcomes` writes `SENT`/`FAILED`/`SUPPRESSED`.
  4. Phone acknowledges via `POST /alerts/{alert_id}/received` (`PENDING`/`SENT` → `RECEIVED`). Native `AlertMessagingService` / `AlertRingLedger` rings after 5 s if JS does not claim it.

## External Integrations & Known Limits
- **FCM / APNs:** Cloud push is the sole alert transport; WiFi BSSID is the identity/proximity check.
- **Single-Worker Limit (Phase 2):** `WebSocketManager` (max `WS_MAX_SOCKETS_PER_SESSION = 10`, close code `4001`) and IP/user rate-limit counters live in process memory; API must run `--workers 1` until Redis pub/sub is added.
- **Sync SQLAlchemy:** Runs behind `run_blocking` until an end-to-end async migration.
- **CI:** Workflows in `.github/workflows.disabled/` are intentionally disabled.

## Environment Variables
- **Backend (`backend/.env`, validated by `backend/src/config.py`):**
  - DB: `DATABASE_URL`, `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT`, `DB_POOL_RECYCLE`, `DB_ECHO`
  - Auth: `SECRET_KEY` (refuses placeholder; >= 32 bytes in prod), `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `REFRESH_TOKEN_EXPIRE_DAYS`
  - Push: `FIREBASE_PROJECT_ID`, `FIREBASE_PRIVATE_KEY_ID`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL`; `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_KEY_PATH`, `APPLE_BUNDLE_ID`, `APPLE_USE_SANDBOX`
  - Server/Security: `ENVIRONMENT` (`development`|`test`|`production`), `SERVER_HOST`, `SERVER_PORT`, `DEBUG`, `LOG_LEVEL`, `LOG_FILE_PATH`, `CORS_ORIGINS`, `FORWARDED_ALLOW_IPS`, `MIN_APP_VERSION`
  - Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_USE_TLS`, `SMTP_FROM_ADDRESS`, `SMTP_TIMEOUT_SECONDS`, `SMTP_LINK_LIFETIME_HINT`, `PASSWORD_RESET_URL_BASE`
- **Mobile (`frontend/.env`):** `API_BASE_URL`, `WS_BASE_URL` only (release build rejects any other key).
