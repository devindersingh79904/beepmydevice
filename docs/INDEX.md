# BeepMyDevice — Master Index

WiFi-scoped cross-account device alert system: groups devices by **admin + router BSSID** (`UNIQUE(user_id, mac_address)`), not by Apple/Google account, and delivers alerts via FCM/APNs.

## Core Docs (Read These First)
- [`docs/architecture.md`](architecture.md) — System diagram, stack, data flow, integrations, env vars
- [`docs/spec.md`](spec.md) — Implemented vs. planned features, API/screen contracts, edge cases
- [`docs/plan.md`](plan.md) — Ordered ticket roadmap, dependencies, rollout notes
- [`docs/planning-log.md`](planning-log.md) — Decisions, Jira linkage (`BMD`), scope log
- [`docs/project.json`](project.json) — Jira project config (`BMD`, 7-stage board)
- [`PENDING.md`](../PENDING.md) — Release blockers, hardware checks, owner decisions
- [`CLAUDE.md`](../CLAUDE.md) — Full coding rules, invariants, and test notes
- Legacy reference docs: [`docs/API.md`](API.md), [`docs/FEATURES.md`](FEATURES.md), [`docs/AUDIT.md`](AUDIT.md), [`docs/DEPLOYMENT.md`](DEPLOYMENT.md), [`docs/RELEASE_READINESS.md`](RELEASE_READINESS.md)

## Entry Points & Key Modules
| Area | Entry Point | Key Modules |
|---|---|---|
| Backend API | `backend/src/main.py` | `routes/{auth,devices,alerts,networks,websocket}.py`, `services/`, `models/`, `schemas/`, `middleware/`, `utils/constants.py`, `migrations/versions/` (0001–0018) |
| Mobile App | `frontend/src/App.tsx` | `navigation/`, `screens/{AuthStack,AppStack,Consent}/`, `hooks/`, `context/`, `services/{discovery,api,...}`, `utils/{api-client,constants}.ts`, `styles/colors.ts` |
| Web Dashboard | `web/src/App.tsx` | `pages/`, `contexts/`, `hooks/`, `services/`, `utils/{api-client,devices,alerts,refresh-lock}.ts`, `legal/documents.json`, `styles/tokens.css`, `templates/default.conf.template` |
| Infra / CI | `backend/docker/docker-compose.yml` | `backend/Dockerfile`, `web/Dockerfile`, `.github/workflows.disabled/` (CI intentionally off) |

## Run & Test Commands
**Backend** (`cd backend`, Python 3.11/3.12 only — not 3.13+):
```bash
docker compose -f docker/docker-compose.yml up -d db
python -m alembic upgrade head
uvicorn src.main:app --reload --workers 1   # --workers 1 required (in-memory WS & rate limits)
pytest                                       # 697 tests; skips if PostgreSQL unreachable
black src/ && pylint src/ && mypy src/
```

**Mobile** (`cd frontend`, Node 22.18+):
```bash
npm start                                    # Metro bundler
npm run android                              # Build & run Android (JDK 17+, Gradle 9.4.1)
npm run bundle:android                       # Release AAB for Play Console
npm run legal:sync                           # Sync web/legal/documents.json -> frontend
npm test && npm run typecheck && npm run lint
```

**Web Dashboard** (`cd web`, Node 22.18+):
```bash
npm run dev                                  # Vite on :3000, proxies /api/v1 & /ws -> :8000
npm test && npm run typecheck && npm run lint
npm run build:release                        # Runs legal:check first (fails if placeholders remain)
```
