# Development Guide

---

## First-time setup

```bash
git clone git@github.com:devindersingh79904/beepmydevice.git
cd beepmydevice
```

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt    # includes the test tools, pytest-timeout among them
cp .env.example .env
python -c "import secrets; print(secrets.token_urlsafe(64))"   # paste into SECRET_KEY
python -m alembic upgrade head
uvicorn src.main:app --reload
```

The app refuses to start while `SECRET_KEY` is the `.env.example` placeholder.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
cd ios && pod install && cd ..    # iOS only
npm run ios                        # or: npm run android
```

### Web dashboard

```bash
cd web
npm install
npm run dev                        # http://localhost:3000, proxies to the API on :8000
```

`npm run dev` and `npm run build` render the legal pages from
`web/legal/documents.json` even while it still holds placeholders such as
`[CONTACT EMAIL]`. A release build does not: `npm run build:release`, the
dashboard's Docker image and the compose stack all run `npm run legal:check`
first and fail on any placeholder (R-003). To run the compose stack locally
before the owner has filled them, opt in for that build:

```bash
cd backend
ALLOW_LEGAL_PLACEHOLDERS=true docker compose -f docker/docker-compose.yml up --build
```

That image shows placeholder legal text and must never be deployed; see
`docs/DEPLOYMENT.md`, "Legal pages: the release gate".

### Verify

- Backend: <http://localhost:8000/docs> renders Swagger
- Health: `curl http://localhost:8000/health`
- Frontend: app launches on the simulator
- Database: `psql -d beepmydevice_dev -c "\dt"` lists the ten tables plus
  `alembic_version`
- Readiness: `curl http://localhost:8000/health/ready` answers `{"status": "ready"}`
  once the schema is at head

---

## Testing on a physical device

`localhost` on a phone points at the phone. Set `API_BASE_URL` in
`frontend/.env` to your machine's LAN address:

```
API_BASE_URL=http://192.168.1.20:8000
WS_BASE_URL=ws://192.168.1.20:8000
```

Then bind the backend to all interfaces (`SERVER_HOST=0.0.0.0`, already the
default) and allow the port through your firewall.

Push notifications cannot be tested on a simulator. iOS requires a real device
and a paid Apple Developer account; Android works on an emulator with Google
Play services.

---

## Daily workflow

```bash
git pull origin master
git checkout -b feature/device-grouping
# work
git commit -m "feat: add device groups to alert service"
git push origin feature/device-grouping
# open a PR against master
```

**Branches:** `feature/…`, `bugfix/…`, `docs/…`, `hotfix/…`
**Commits:** `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`
One logical change per commit.

---

## Before committing

```bash
# Backend
cd backend && black src/ && pylint src/ && mypy src/ && pytest

# Frontend
cd frontend && npm run lint && npm run typecheck && npm test
```

CI is currently disabled -- the workflows sit in `.github/workflows.disabled/`,
where GitHub does not run them. Run these checks locally until enough of
Phase 1 is implemented for a green build, then rename the directory back to
`.github/workflows/`.

---

## Database changes

Never edit a table by hand. Generate a migration:

```bash
cd backend
python -m alembic revision --autogenerate -m "add device_groups table"
# writes migrations/versions/NNNN_add_device_groups_table.py with the next number
# review the generated file — autogenerate misses renames and constraints
python -m alembic upgrade head
```

Revision ids are sequential: the id is the four-digit number the file name
starts with (`0001` … `0017`; head `0017`). `migrations/env.py` assigns the
next number itself (`process_revision_directives` in
`migrations/revision_ids.py`); `--rev-id NNNN` still overrides it. Because
`alembic.ini` sets `revision_environment = true`, even a plain
`alembic revision`, and `alembic history`, connect to the database in
`DATABASE_URL` and fail with `OperationalError` when none is reachable
(MIG-002).

The first ten migrations once had random hash ids. A database migrated before
the renumbering still records one in `alembic_version`; every online Alembic
command (`upgrade`, `current`, `check`, …) rewrites it to its number first, in
the same transaction, so no manual `alembic stamp` is ever needed. The mapping
is `LEGACY_REVISION_IDS` and is kept forever.

Roll back one step with `python -m alembic downgrade -1`.

Create a schema with `python -m alembic upgrade head`. Anything that must reach
production goes through a migration.

Two development tools live in `scripts/`. Both refuse to run unless
`ENVIRONMENT` is `development` or `test`, before opening a connection, and
neither is ever run by the container entrypoint.

```bash
python -m scripts.init_db       # create missing tables from the models (no Alembic stamp)
python -m scripts.seed_data     # one admin, their network, one device per type
python -m scripts.seed_data --email me@example.com --password '<at least 8 chars>'
```

`seed_data` creates one account through the same services as the API, the
network it administers (BSSID `DA:7A:5E:ED:00:01`, `Seeded-Home-WiFi`) and an
iOS, Android, Windows and macOS device with no push token. The default email is
`admin@example.com` (email validation refuses `.local`). The password is random
(`secrets`) unless `--password` gives one that meets the server's rules; a
generated one is printed once to stdout and never logged. An email that already
has an account is refused and nothing changes. There is no global admin role:
the admin of a network is the account that owns it.

---

## Running a single test

```bash
# Backend
pytest tests/test_alerts.py
pytest tests/test_alerts.py::TestAlertAuthorization
pytest tests/test_alerts.py::TestAlertAuthorization::test_rejects_non_admin_sender_with_alert_003
pytest -k "heartbeat"
# Every test is capped at 120 s by pytest-timeout (pyproject.toml), and a
# WebSocket frame that never arrives fails after 10 s (conftest.receive_frame).
# An "unknown config option: timeout" warning means pytest-timeout is missing:
# reinstall requirements.txt.

# Frontend
npm test -- hooks.test.ts
npm test -- -t "auto-clears errors"
```

---

## Coding standards

Three documents, in order of specificity:

1. [`CODING_STANDARDS.md`](CODING_STANDARDS.md) — the cross-cutting contract:
   response envelope, error codes, logging, correlation IDs, pagination.
2. [`../backend/docs/CODING_STYLE.md`](../backend/docs/CODING_STYLE.md) —
   Python and FastAPI specifics.
3. [`../frontend/docs/CODING_STYLE.md`](../frontend/docs/CODING_STYLE.md) —
   React Native and TypeScript specifics.

Claude Code skills for each side live in `.claude/skills/` and load the relevant
rules automatically when working in that directory.

---

## Troubleshooting

**`SECRET_KEY` validation error on startup** — expected. Generate a real key.

**Metro cache errors after changing `babel.config.js`** —
`npm start -- --reset-cache`.

**Path aliases resolve in the editor but fail at runtime** — aliases are defined
twice, in `tsconfig.json` (type-checking) and `babel.config.js` (bundling).
Both must be updated together.

**`getWifiMacAddress` returns null** — location permission is denied. Both
platforms treat the BSSID as location data. The app cannot identify the network
without it.

**Alerts stop arriving with no error** — the push token rotated and was not
re-registered. Check `onTokenRefresh` is wired up.

**Dashboard status stops updating** — the WebSocket dropped and did not
reconnect, or the API is running multiple workers. `WebSocketManager` is
in-process; multi-worker needs the Redis pub/sub planned for Phase 2.
