# BeepMyDevice — Implementation Plan

## Roadmap & Ticket Order

```mermaid
flowchart LR
    T1["BMD-1: Legal & Sync (S)"] --> T6["BMD-6: Web CI & Proxy Config (S)"]
    T2["BMD-2: iOS APNs Token (S)"]
    T3["BMD-3: Mobile Alert All (S)"]
    T4["BMD-4: Profile API & Web UI (M)"]
    T5["BMD-5: Redis WS & Rate Limits (L)"]
```

| Order | Ticket | Summary | Size | Depends On | QA E2E | Status |
|---|---|---|---|---|---|---|
| 1 | `BMD-1` | Finalize `web/legal/documents.json` placeholders & sync to mobile | S | — | Yes | `Planning` (owner legal text) |
| 2 | `BMD-2` | Send APNs device token on iOS instead of FCM token | S | — | No (needs Mac) | `Done` (merged to `dev`) |
| 3 | `BMD-3` | Add "Alert All" action on mobile dashboard (`FEAT-015`) | S | — | Yes | `Done` (merged to `dev`) |
| 4 | `BMD-4` | Add user profile update endpoint & web UI (`FEAT-008`) | M | — | Yes | `Done` (merged to `dev`) |
| 5 | `BMD-5` | Back `WebSocketManager` & rate limiter with Redis pub/sub | L | — | Yes | `Done` (merged to `dev`) |
| 6 | `BMD-6` | Add staged web CI workflow & production proxy hardening | S | `BMD-1` | No | `Done` (merged to `dev`) |

## Rollout Notes
- **Deploy order:** Always deploy `backend` (with `alembic upgrade head` after `pg_dump`) before `web` or `frontend` builds.
- **Legal gate:** `web` `npm run build:release` and Docker builds fail until `BMD-1` replaces all `[PLACEHOLDER]` strings in `web/legal/documents.json`.
- **Single-worker constraint:** Keep `uvicorn --workers 1` until `BMD-5` ships.
- **CI:** Keep workflows in `.github/workflows.disabled/` until explicitly asked to enable GitHub Actions.
