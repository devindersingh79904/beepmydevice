# BeepMyDevice

**Find & Alert Your Devices at Home**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

BeepMyDevice makes any device on your home WiFi ring, regardless of which account it is
signed in to. Pick a device from the dashboard, tap **Send Alert**, and it beeps and
vibrates until you find it.

---

## The Problem

A typical household has an iPhone on one Apple ID, an iPad on another, an Android phone
on a Google account, a MacBook, and a Windows laptop. Every existing device finder is
locked to a single ecosystem *and* a single account:

| Tool | Cross-platform | Cross-account | Needs a hub |
|---|---|---|---|
| Apple Find My | Apple only | No — same Apple ID | No |
| Google Find My Device | Android only | No — same Google account | No |
| Tile / AirTag | Any (with tag) | Per-tag account | No |
| **BeepMyDevice** | **Android today; iOS planned (macOS/Windows not started)** | **Yes — any accounts** | **No** |

## The Solution

BeepMyDevice groups devices by **the WiFi network they are connected to** rather than by
the account they are signed in to. The admin of a home network invites the household's
phones with a one-time code; once in, they form one alert group whatever accounts they
use, and the admin or any invited member can beep them from one screen — no shared
login, no home hub, no bridge device.

Because alerts only reach devices on the same network as the sender, the WiFi itself acts
as the proximity check: you can only ring devices that are already within earshot.

---

## Key Features (Phase 1 — MVP)

- **Cross-account alerts** — beep devices signed in to different Apple IDs and Google accounts
- **Android app plus web dashboard** — one React Native app (Android runs; iOS is
  generated but has never been built) and a React admin dashboard
- **Real-time dashboard** — live online/offline status and battery level over WebSocket
- **Invite-only networks** — the owner (admin) and members they invited can trigger
  alerts; guests can only receive them. Joining needs a one-time invite code, and
  network membership is verified server-side on every request
- **WiFi discovery** — the phone scans for TVs, printers and speakers that advertise on
  the network, and both the phone and the web dashboard list them (partial by nature:
  phones and laptops stay hidden)
- **Your network, named** — both apps show the network (SSID, router BSSIDs, members),
  and its admin can rename it
- **Push-based delivery** — Firebase Cloud Messaging (Android) and APNs (iOS); no local
  network daemon required
- **Alert history** — every alert is logged with each device's outcome: sent, failed,
  notifications off, or received (the phone acknowledges the push); kept 90 days
- **30-second heartbeat** — devices report status and battery continuously

**Phase 2:** device grouping, selective alerts, Redis pub/sub for more than one API worker.
**Phase 3:** custom alert sounds, statistics.

See [`docs/FEATURES.md`](docs/FEATURES.md) for the complete breakdown.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Mobile app | React Native 0.88 (New Architecture), TypeScript, React Navigation 7 |
| Web dashboard | React 18, Vite, TypeScript; nginx in its image |
| State | React Context API |
| Backend API | Python 3.11 or 3.12 (not 3.13+), FastAPI, Uvicorn (ASGI) |
| ORM | SQLAlchemy 2.0+ |
| Database | PostgreSQL 12+ (17 is the one tested) |
| Migrations | Alembic |
| Auth | 15-minute access JWT (PyJWT) + rotating refresh token, sessions in the database, bcrypt |
| Validation | Pydantic v2 |
| Real-time | Native FastAPI WebSockets |
| Push (Android) | Firebase Cloud Messaging via `firebase-admin` |
| Push (iOS) | Apple Push Notification service (`.p8` token auth) |
| Container | Docker, docker-compose |
| CI/CD | GitHub Actions (staged, currently disabled) |
| Hosting | Nginx reverse proxy → Uvicorn, Let's Encrypt TLS |

---

## Project Structure

```
beepmydevice/
├── backend/          FastAPI service — routes → services → models
│   ├── src/
│   │   ├── models/       SQLAlchemy ORM models
│   │   ├── schemas/      Pydantic request/response contracts
│   │   ├── services/     All business logic (auth, device, alert, push, ws)
│   │   ├── routes/       HTTP + WebSocket endpoints (thin)
│   │   ├── middleware/   Auth and request/response logging
│   │   └── utils/        Logger, response envelope, errors, validators, constants
│   ├── tests/            pytest suite
│   ├── migrations/       Alembic versions
│   ├── docker/           Dockerfile + docker-compose
│   └── scripts/          DB init and seed helpers
│
├── frontend/         React Native app
│   └── src/
│       ├── screens/      AuthStack (login/register) + AppStack (dashboard etc)
│       ├── components/   Reusable UI pieces
│       ├── services/     API, WebSocket and push-notification clients
│       ├── hooks/        useAuth, useDevices, useWebSocket, useErrors
│       ├── context/      Auth, Device and Error providers
│       ├── navigation/   Root / Auth / App navigators
│       └── styles/       Theme, colors, spacing
│
├── web/              React admin dashboard (Vite); nginx serves it and proxies the API
│
├── docs/             Specifications, architecture, API reference, standards
└── .github/          Issue templates (CI workflows staged but disabled)
```

---

## Quick Start

### Prerequisites

- Python 3.11 or 3.12 (several pins have no wheels for 3.13+)
- Node.js 22.18+ (the web legal check runs TypeScript directly; the images use Node 24)
- PostgreSQL 12+
- Xcode 15+ (for iOS builds) / Android Studio (for Android builds)
- A Firebase project with Cloud Messaging enabled (Android push)
- An Apple Developer account with an APNs `.p8` key (iOS push)

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env              # then fill in your values
python -m alembic upgrade head
uvicorn src.main:app --reload --workers 1   # one worker: live status and rate limits are in memory
```

Interactive API docs: <http://localhost:8000/docs>

### Frontend

```bash
cd frontend
npm install
cp .env.example .env              # then fill in your values
npm run ios                       # or: npm run android
```

The iOS simulator cannot reach `localhost` from a physical device — set
`API_BASE_URL` to your machine's LAN IP when testing on real hardware.

---

## Testing

```bash
# Backend
cd backend
pytest                            # all tests
pytest tests/test_auth.py         # one file
pytest --cov=src --cov-report=term-missing

# Frontend
cd frontend
npm test
npm test -- --coverage
npm run lint

# Web dashboard
cd web
npm test && npm run typecheck && npm run lint
```

Target coverage is 70% minimum.

CI is currently switched off. The workflows live in `.github/workflows.disabled/`
and do nothing there -- GitHub only runs what is in `.github/workflows/`. Turn
them on by renaming the directory back, once there is enough implemented for a
green run:

```bash
git mv .github/workflows.disabled .github/workflows
```

---

## Documentation

| Guide | Purpose |
|---|---|
| [docs/INDEX.md](docs/INDEX.md) | **Master index (token-efficient) — start here** |
| [docs/architecture.md](docs/architecture.md) | Compact system diagram, stack, data flow, env vars |
| [docs/spec.md](docs/spec.md) | Implemented vs. planned features, contracts, edge cases |
| [docs/plan.md](docs/plan.md) | Ordered roadmap & Jira ticket plan |
| [docs/README.md](docs/README.md) | Legacy documentation index |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | High- and low-level design |
| [docs/API.md](docs/API.md) | Endpoint reference, response envelope, error codes |
| [docs/FEATURES.md](docs/FEATURES.md) | Feature list by phase |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup and daily workflow |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Production deployment |
| [docs/CODING_STANDARDS.md](docs/CODING_STANDARDS.md) | Conventions all code must follow |

---

## Git Workflow

```bash
git checkout -b feature/device-grouping
# ... work ...
git commit -m "feat: add device grouping to alert service"
git push origin feature/device-grouping
# open a pull request against master
```

**Branches:** `feature/…`, `bugfix/…`, `docs/…`, `hotfix/…`
**Commits:** `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`

---

## Platform Status

| Platform | Status |
|---|---|
| Android | Runs on real hardware and emulators; not yet on Google Play (see `PRODUCTION_READINESS_REPORT.md`) |
| iOS | Native project generated; never built (needs a Mac and an APNs key) |
| Web dashboard | Runs; an older build is live at app.beepmydevice.com (production is behind HEAD, DEP-001) |
| macOS / Windows | Not started: no native project exists |

---

## License

MIT — see [LICENSE](LICENSE).
