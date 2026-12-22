# Deployment Guide

Target: the API at `api.beepmydevice.com` and the dashboard at
`app.beepmydevice.com`, hosted alongside the existing `devinderpansar.com`
infrastructure. (`beepmydevice.com` itself is a parked lander, not the API.)

---

## Topology

```
Internet
   |  HTTPS 443 / WSS
   v
Nginx  (TLS termination, reverse proxy, WebSocket upgrade)
   |                        |
   |  HTTP 8000             |  HTTP 80
   v                        v
Uvicorn                   Dashboard  (nginx serving web/dist)
   |                        |
   |                        '--> proxies /api/v1 and /ws back to Uvicorn
   v
PostgreSQL 17
```

Uvicorn never faces the internet directly. Nginx terminates TLS, handles the
WebSocket upgrade, and applies connection limits.

The dashboard is a third deployable (`web/`, its own Dockerfile). It carries
its own nginx, which serves the static bundle and proxies the two API paths, so
the browser sees one origin and needs no CORS entry. Putting it on a separate
origin also works -- see **Dashboard** below.

---

## Prerequisites

- A server with Docker and Docker Compose
- DNS A records for `api.beepmydevice.com` and `app.beepmydevice.com` pointing at it
- PostgreSQL 12+, either containerised or managed. **17 is what the suite
  is run against** (all tests on 2026-12-22, every migration through `0018`) and what compose and CI
  pin; anything from 12 up should work, but 17 is the verified one
- Firebase service-account credentials
- An APNs `.p8` key, its key ID and your team ID (iOS only, which has not shipped;
  mount the key into the container read-only and set `APPLE_KEY_PATH` to its
  absolute path there -- the image copies no key)

---

## Backend

### Production environment

Copy `.env.example` to `.env` on the server and set:

```
ENVIRONMENT=production
DEBUG=False
LOG_LEVEL=INFO
SECRET_KEY=<a freshly generated 64-byte key, never the dev one>
DATABASE_URL=postgresql://user:password@db-host:5432/beepmydevice
CORS_ORIGINS=["https://app.beepmydevice.com"]   # or [] if the dashboard is same-origin
APPLE_USE_SANDBOX=False
```

`ENVIRONMENT=production` disables `/docs` and `/redoc` automatically.

**The scheme must be `postgresql://`, not `postgres://`.** Managed-database
panels (EasyPanel, Heroku, Render) hand you a URL beginning `postgres://`.
SQLAlchemy 2.0 removed that alias, so pasting it verbatim fails at import with
`Can't load plugin: sqlalchemy.dialects:postgres` — before the app logs
anything of its own. Rewrite the scheme; the rest of the URL, `?sslmode=`
included, is passed through to psycopg2 unchanged.

On a platform where you set variables in a form rather than a file, the same
values apply, and two are easy to miss: `LOG_FILE_PATH=` (empty, see below) and
`RUN_MIGRATIONS=true` on the first deploy, since there is no volume to have
been migrated already. If neither `DATABASE_URL` nor `SECRET_KEY` is set at
all, the container exits at import with a pydantic `2 validation errors for
Settings` — that is the guard working, not a build problem.

`APPLE_USE_SANDBOX=False` is easy to forget and fails silently — sandbox tokens
are rejected by the production APNs endpoint, so alerts simply never arrive.

Never reuse the development `SECRET_KEY`. Rotating it invalidates every issued
token and forces all users to log in again, so generate the production key once
and store it in your secret manager. Rotating it also changes the subkey the
refresh grace window derives from it (`HMAC(SECRET_KEY, "bmd-refresh-kdf")`,
FEAT-003), so a client whose refresh retry spans the rotation is treated as
reusing a refresh token and that session is ended.

### Build and run

```bash
cd backend/docker
export POSTGRES_PASSWORD='<a generated password>'   # or put it in backend/docker/.env
export IMAGE_TAG=$(git rev-parse --short HEAD)     # compose tags both images with it
docker compose build                                # beepmydevice-api:$IMAGE_TAG, beepmydevice-web:$IMAGE_TAG
docker compose up -d db
docker compose exec db pg_dump -U beepmydevice -Fc beepmydevice > pre-$IMAGE_TAG.dump
docker compose run --rm api python -m alembic upgrade head   # new code, old containers still serving
docker compose up -d
```

Migrate **before** the new API starts (DEP-004): `up -d` first would serve the
new code against the old schema until the migration ran, and every request
touching a new table would 500. `docker compose run --rm` migrates from the new
image in a one-off container. Take the dump every time (DEP-002). Compose names
the images itself (DEP-002): `${API_IMAGE:-beepmydevice-api}:${IMAGE_TAG:-latest}`
and `${WEB_IMAGE:-beepmydevice-web}:${IMAGE_TAG:-latest}`, so every release keeps
its own tag to roll back to and no manual `docker tag` is needed; `latest` is
only the default for a local run.

Compose also sets the runtime limits (DEP-018): every container's `json-file`
log rotates at `LOG_MAX_SIZE` (10m) keeping `LOG_MAX_FILE` (5) files; memory is
capped at `DB_MEMORY_LIMIT` (1g), `API_MEMORY_LIMIT` (512m) and
`WEB_MEMORY_LIMIT` (128m); and the stop grace periods are 60 s (db), 30 s (api:
sockets close and reset emails still being sent get up to 10 s) and 10 s (web).
A reset email leaves after its token is committed, and that one transaction
runs with `synchronous_commit` off (SEC-007: the same statements for a known
and an unknown address, and the commit does not wait on a WAL flush for
either). A database crash within a fraction of a second of the request can
therefore lose a token whose email still goes out; that link reads as invalid
and the person requests another.
Each value can be overridden from the environment or `backend/docker/.env`.

Compose refuses to start without `POSTGRES_PASSWORD`; there is no default
password (SEC-010). Every port it publishes (5432, 8000, 8080) is bound to
`127.0.0.1`, so only the TLS proxy on the same host reaches them.
`RUN_MIGRATIONS` defaults to `false` (DEP-005); for a local first run against
an empty volume use `RUN_MIGRATIONS=true docker compose up --build`.

**Client addresses behind the proxy (SEC-019).** Per-address rate limits key on
the client uvicorn reports. Uvicorn believes `X-Forwarded-For` only from the
addresses in `FORWARDED_ALLOW_IPS` (an address or CIDR, comma separated; the
image default is `127.0.0.1`). Compose sets it to its own network,
`172.28.0.0/24`, where the dashboard's nginx runs and where the host's TLS
proxy appears as the gateway. On a platform (EasyPanel and the like) set it to
the network your proxy connects from. Never `*`: uvicorn would then believe a
hop the client wrote itself. If it is wrong, every user shares the proxy's one
counter and one script locks everyone out of sign-in. Uvicorn reads it from
the process environment, never from `backend/.env` (the app reads that file
only to validate the value): the image and compose set it in the
environment, and a bare `uvicorn` behind a proxy needs it exported. Check
after deploying: the API's access log should show the real client addresses,
not the proxy's.

**Two proxies in a row (R-012).** When the TLS edge (Traefik, Caddy, a cloud
load balancer) forwards to the dashboard's nginx, which forwards to the API,
nginx *appends* the edge's address to `X-Forwarded-For`: the API sees
`<client>, <edge>` from nginx. Uvicorn walks that list from the right, past
every address in `FORWARDED_ALLOW_IPS`, and takes the first one it does not
trust. Trusting only nginx's network therefore yields the **edge's** address
for every user; `FORWARDED_ALLOW_IPS` must name **both** hops, e.g.
`172.28.0.0/24,10.0.1.0/24` (compose network, edge network). In compose the
host's edge proxy appears as the gateway `172.28.0.1`, already inside the
default. On a platform, find the edge's network (`docker network inspect`)
and add it. Anything left of the edge is what the client wrote and is
ignored. The setting is validated at boot: an entry that is not an address,
a CIDR or a `unix:` socket refuses to start, and `*` refuses to start in
production. Per-address limits key an IPv6 client on its `/64` (SEC-020).

The image builds from `backend/Dockerfile` with `backend/` as its context.
That is the conventional location on purpose: a platform building from the
repo (EasyPanel, Railway, Render) is pointed at build path `backend` and finds
`Dockerfile` with no further configuration.

**Migrations run as a separate step, not on container start.** An automatic
migration on boot means a crash-looping container attempts the same migration
on every restart.

The image's entrypoint *can* run them, gated behind `RUN_MIGRATIONS=true`.
Compose passes the variable through but defaults it to `false`; set it for a
local `up` against an empty volume, which otherwise starts an API with no
tables -- it reports healthy and then 500s on the first query, with the real
cause (`relation "users" does not exist`) buried in a stack trace. Leave it
unset for a real deploy and keep the explicit step above.

Before either, the entrypoint validates the configuration once with
`python -m src.check_config`, which needs no database. Invalid settings (for
example production without SMTP, with `SMTP_USE_TLS=False`, or `localhost` in
`CORS_ORIGINS`) stop the container at once with
`[entrypoint] configuration invalid; not retrying` and one line per problem;
the migration retry is left for a database that is not ready yet.
`ALLOW_MISSING_SMTP=true` lets production start before a mail provider is set
up; password reset sends nothing until then, so remove it once SMTP is set.
EasyPanel builds `master` when Deploy is clicked on each service; auto deploy
is off, so a push alone changes nothing live. Neither that message nor the app's own startup error repeats the
rejected input, so no secret reaches the deploy log (DEP-020).

Both paths run `python -m alembic upgrade head` through `migrations/env.py`, so
both translate an old revision id. Migration ids were renumbered to `0001` …
`0010` (new ones continue the sequence; head is `0018`); a database still recording one of the old hash ids (production, until
its next migration) has that row rewritten to the matching number before
Alembic reads it, in the same transaction. **No `alembic stamp` or other manual
step is needed** — `alembic current` simply reports the number afterwards.

Migration `0012` (R-011) only adds two indexes on `alert_logs` (GIN on
`target_devices`, btree on `wifi_id`); `downgrade -1` drops them and loses no
data. `CREATE INDEX` locks `alert_logs` against writes while it builds, which is
brief at today's size. From that release the API also deletes alert history
older than 90 days (`ALERT_LOG_RETENTION_DAYS`) in its periodic pass, at most
once an hour (`ALERT_LOG_PRUNE_INTERVAL_SECONDS`); there is
no new environment variable.

Migration `0013` (FEAT-004, FEAT-005, DB-011) adds `alert_deliveries`, one row
per target of an alert, and CHECK constraints on `devices.status`,
`device_type`, `battery_level` (0-100), `alert_logs.status` and
`discovered_devices.discovered_via`. Before adding them it resets any stray
device status to `UNKNOWN` (which fails closed) and any out-of-range battery
level, so the upgrade cannot be refused by an old row. `downgrade -1` drops the
table and the constraints; per-target outcomes recorded since are lost, the
alerts themselves are kept. Alerts sent before `0013` have no deliveries and
show "Not recorded" per device. From this release the API also returns
`min_app_version` (`MIN_APP_VERSION`, default in code) from
`POST /devices/register`; raise it only once the matching app build is live on
Play, or every installed phone is told to update to a build it cannot get.

Migrations `0014`-`0018` (this release): `0014` adds
`wifi_networks.display_name`, the admin's name for the network
(`PATCH /networks/current`, FEAT-009); `0015` adds
`auth_sessions.previous_token_hash` and `rotated_at` for the refresh grace
window (FEAT-003); `0016` names every device with no name `Unknown device` and
makes `devices.device_name` NOT NULL (DB-014); `0017` replaces the single
`alert_logs.sender_user_id` index with one on `(sender_user_id, created_at
DESC)`, which serves the history page directly (DB-010); `0018` adds
the optional `users.display_name` (FEAT-008). All five are
reversible with `downgrade`; `0016`'s downgrade keeps the backfilled names. Sessions opened
before `0015` work as before and gain the grace window at their next refresh.

Two container settings worth knowing:

- **`LOG_FILE_PATH` should be empty in a container**, which is now the default
  in code and in the image (DEP-008); a set path adds a file rotating at 10 MB,
  five kept. If the rotation is refused (on Windows, another process holding
  the file: pytest beside a dev server), the file keeps growing, one line goes
  to stderr, and rotation is tried again after 60 s (R-013). Logs then go to stdout,
  where `docker logs` and every hosting platform read them. A log file inside a
  container is written to a layer discarded when the container is replaced, so
  the lines you most want after a crash are the ones guaranteed to be gone.
- The image runs as a non-root user, and `/app` is chowned to it so a
  configured log path still works. Without that, a set `LOG_FILE_PATH` fails
  with `Permission denied: 'logs'` in a restart loop, behind a healthcheck that
  never passes.

### Verify

```bash
curl https://api.beepmydevice.com/health          # {"status": "ok"}
curl -I https://api.beepmydevice.com/health       # HEAD answers 200 too
curl -f https://api.beepmydevice.com/health/ready # {"status": "ready"}, else 503
docker compose logs -f api
```

`/health` (GET or HEAD) is liveness only: it touches neither the database nor
the schema revision, so it reports 200 with the database down. `/health/ready`
is the readiness check (DEP-013): `SELECT 1` plus the schema at this build's
Alembic head, `503` with `{"status": "not_ready", "checks": {...}}` otherwise.
Use it as the smoke test after every deploy and for monitoring; the container
healthcheck stays on `/health`, so a database outage does not restart the API. The
app's offline banner probes it with HEAD, so an API that answers 405 to HEAD
(any build before this one) makes every phone think it is offline.

---

## Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name api.beepmydevice.com;

    ssl_certificate     /etc/letsencrypt/live/api.beepmydevice.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.beepmydevice.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /ws/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade    $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host       $host;

        # Heartbeats arrive every 30s; the default 60s read timeout would
        # close idle dashboard sockets between them.
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}

server {
    listen 80;
    server_name api.beepmydevice.com;
    return 301 https://$host$request_uri;
}
```

TLS via Let's Encrypt:

```bash
sudo certbot --nginx -d api.beepmydevice.com
```

Renewal is automatic; confirm with `sudo certbot renew --dry-run`.

---

## Worker count

Run **one** Uvicorn worker for now.

Two structures live in process memory, and both break silently when there is
more than one process -- whether that is a second worker or a second replica
behind a load balancer.

`WebSocketManager` keeps connections in process memory, so a heartbeat handled
by worker A never reaches a dashboard connected to worker B — the status
display silently stops updating for some users while continuing to look live.

**The rate-limit counters are the other.** Each process counts on its own, so
N processes allow N times every limit (SEC-002). Session revocation is not
affected: it lives in the database. Per-address limits also need the real
client address: behind a reverse proxy, set uvicorn's `FORWARDED_ALLOW_IPS` to
the proxy's address, or every client shares one counter.

Redis-backed pub/sub is the Phase 2 fix for both. Until then a single worker is
a correctness requirement, not a performance choice, and `--workers 1` is
written into the image's `CMD` so it is not left to a default. If your platform
has a replicas or min-instances setting, it must be 1.

---

## Database

```bash
# Backup
pg_dump -Fc beepmydevice > backup-$(date +%F).dump

# Restore
pg_restore -d beepmydevice --clean backup-2026-08-30.dump
```

Schedule daily backups and test a restore before you need one. Use PgBouncer if
the connection count grows past what `DB_POOL_SIZE` comfortably covers.

---

## Dashboard

Its own image, with its own nginx. Every response carries the security headers
in `web/templates/snippets/security-headers.conf.template` (SEC-008): a
Content-Security-Policy allowing script, style, fonts and images from the
dashboard's own origin only, `frame-ancestors 'none'`, HSTS, `nosniff`,
`Referrer-Policy: no-referrer` and a Permissions-Policy. Two things to know:

- **HSTS is only valid behind HTTPS.** Browsers ignore it over plain http, so
  it does nothing locally; once a browser has seen it over https it refuses
  http for this host and its subdomains for a year. Serve the dashboard only
  over HTTPS. (The API's own TLS edge needs HSTS too: DEP-011.)
  HTTPS also keeps tabs from signing each other out: they take turns to
  refresh the session through the Web Locks API, which browsers expose only
  in a secure context (HTTPS or localhost); over plain HTTP the dashboard
  falls back to a best-effort localStorage lease (R-007).
- **`CSP_CONNECT_SRC`** (empty by default) adds origins to `connect-src`. The
  default build talks to `/api/v1` and `/ws/status` on its own origin, which
  needs nothing. A build with an absolute `VITE_API_BASE_URL` or `VITE_WS_URL`
  must list those origins, e.g.
  `-e CSP_CONNECT_SRC="https://api.example.com wss://api.example.com"`, or the
  browser blocks every request.

```bash
docker build -t beepmydevice-web ./web
# The upstream must be reachable from inside the container: 127.0.0.1 there is
# the container itself (DEP-015). Use the API's compose service on a shared
# network, or host.docker.internal for an API on the host, and set API_HOST
# with it, since it becomes the upstream Host header and TLS name.
docker run -p 8080:80 \
  -e API_UPSTREAM=host.docker.internal:8000 -e API_HOST=host.docker.internal \
  --add-host=host.docker.internal:host-gateway beepmydevice-web
```

### Legal pages: the release gate (R-003)

`/privacy`, `/terms` and `/delete-account` are rendered at build time from
`web/legal/documents.json`, whose `operator` block still holds the drafts'
placeholders (`[CONTACT EMAIL]`, `[OPERATOR LEGAL NAME]`,
`[OPERATOR POSTAL ADDRESS]`, `[COUNTRY OR STATE WHOSE LAW GOVERNS]`,
`[NUMBER]`). A release must not publish them, so:

- `npm run legal:check` (from `web/`) exits 1 and lists every `[UPPER CASE]`
  placeholder with its JSON path while any remains; keys beginning `_` are
  source-only notes and are skipped. Needs Node 22.18 or later (it runs the
  TypeScript file directly).
- `npm run build:release` runs it before `npm run build`. Use it for any build
  that will be deployed.
- **The Docker image runs `build:release`**, so `docker build ./web` fails
  until the placeholders are filled. So does the compose build
  (`backend/docker/docker-compose.yml`), which is the production deploy path:
  its `web` service passes `ALLOW_LEGAL_PLACEHOLDERS` from the environment,
  defaulting to `false`. Never set it on a deploy host.
- **Local opt-in only.** Before the owner has filled them, a developer builds
  with `docker build --build-arg ALLOW_LEGAL_PLACEHOLDERS=true ./web`, or
  `ALLOW_LEGAL_PLACEHOLDERS=true docker compose -f docker/docker-compose.yml up --build`
  from `backend/`. The build prints a warning, and that image must not be
  deployed.
- `npm run build` and `npm run dev` do not check, so development is unaffected.

Once the owner has filled `documents.json` after legal review, run
`npm run legal:check`, then `npm run legal:sync` in `frontend/` so the app's
copy matches.

`API_UPSTREAM` is substituted at container **start**, not baked in, so one
image serves any environment. Only variables beginning `API_` or `CSP_` are
substituted (`NGINX_ENVSUBST_FILTER`); without that filter envsubst would also replace
nginx's own `$host` and `$remote_addr` with empty strings, which presents as a
broken backend rather than a broken config.

The browser calls `/api/v1/*`, and nginx strips the prefix via the trailing
slash on `proxy_pass`. The backend mounts its routers at the root; the prefix
exists only so the browser can tell an endpoint from the dashboard's own
`/devices` and `/alerts` pages, which would otherwise be ambiguous on a shared
origin. **Dropping that trailing slash 404s every request.**

To serve the dashboard from a different origin instead, bake absolute URLs in
at build time — Vite inlines them:

```bash
docker build -t beepmydevice-web \
  --build-arg VITE_API_BASE_URL=https://api.beepmydevice.com \
  --build-arg VITE_WS_URL=wss://api.beepmydevice.com/ws/status ./web
```

Then add that origin to `CORS_ORIGINS` on the API, or every browser call fails
preflight. `CORS_ORIGINS` defaults to an empty list — nothing is allowed
until it is set.

---

## A PostgreSQL gotcha

**`initdb` only runs on an empty volume.** Changing `POSTGRES_USER` or
`POSTGRES_PASSWORD` in the compose file does nothing to a volume that already
exists: the old role stays, and the API fails with `password authentication
failed for user ...`, which reads like a wrong password rather than a stale
volume.

A fresh host never hits this. On a machine that has run an earlier
configuration, either match the existing credentials or destroy the volume:

```bash
docker compose -f docker/docker-compose.yml down -v   # destroys the data
```

### And a major version cannot be changed in place

The same volume rule bites harder on an upgrade. A data directory belongs to
the major version that created it, and a newer server refuses to open it:

```
FATAL:  database files are incompatible with server
DETAIL: The data directory was initialized by PostgreSQL version 15,
        which is not compatible with this version 17.11.
```

So bumping `image:` from 15 to 17 does not migrate anything — it stops the
database from starting. Moving real data across a major version means a dump
and restore, taken **with the old version still running**:

```bash
# with the 15 container still up
docker compose exec db pg_dump -U beepmydevice -Fc beepmydevice > pre-upgrade.dump

# then change the image, recreate the volume, and load it back
docker compose down -v
docker compose up -d db
docker compose exec -T db pg_restore -U beepmydevice -d beepmydevice --clean < pre-upgrade.dump
```

A development volume holding nothing you care about is simpler: `down -v` and
let it re-initialise.

---

## Mobile releases

### Android

```bash
cd frontend
npm run bundle:android -- -PversionCode=<next>
# android/app/build/outputs/bundle/release/app-release.aab  (what Play takes)
# npm run build:android builds an APK instead, for sideloading only
```

The release build is signed with your upload key from the `BMD_UPLOAD_*`
Gradle properties or environment and fails without them (SEC-011); enrol in
Play App Signing and publish through the Google Play Console. Ship the
production `google-services.json`, which is gitignored. R8 is on: keep
`mapping.txt` from each release, and the bundle carries native debug symbols
(`debugSymbolLevel 'SYMBOL_TABLE'`, PLAY-033).

**Release build machine (DEP-016).** JDK 17 or later (Gradle 9.4.1;
JDK 21 and 25 have both built it), and an Android SDK with its licences
accepted (`sdkmanager --licenses`; without them Gradle cannot install what is
missing and fails), platform 36, build-tools 36.0.0 and NDK 27.1.12297006
(`frontend/android/build.gradle`).

**A release build requires HTTPS.** The release network security config
allows no cleartext for any host (FE-017), and the release Gradle tasks refuse
a non-`https` `API_BASE_URL` or non-`wss` `WS_BASE_URL`. Only debug builds
allow cleartext (`android/app/src/debug/res/xml/network_security_config.xml`),
for a development API on `http://10.0.2.2:8000`. The WiFi sweep is unaffected:
it probes local addresses with TCP sockets (`LanProbeModule.kt`), not http.

### iOS

```bash
cd frontend
npm run build:ios
```

Archive in Xcode and upload via Organizer to App Store Connect. Confirm the
production APNs environment is selected — a build shipped against sandbox
receives no alerts, with no error to indicate why.

Before either release, point `frontend/.env` at production (DEP-003). These
are the only two keys it may hold; a release build refuses any other
(PLAY-032), and the app appends `/ws/status` itself:

```
API_BASE_URL=https://api.beepmydevice.com
WS_BASE_URL=wss://api.beepmydevice.com
```

---

## Release checklist

- [ ] `SECRET_KEY` freshly generated, not the dev value
- [ ] `ENVIRONMENT=production`, `DEBUG=False`
- [ ] `APPLE_USE_SANDBOX=False`
- [ ] `CORS_ORIGINS` restricted to the production origin
- [ ] Migrations applied
- [ ] TLS certificate valid, renewal tested
- [ ] `/health` returns 200 through Nginx, and `/health/ready` returns 200
      (database reachable, schema at the release's head)
- [ ] WebSocket upgrade verified through Nginx, not just against Uvicorn
- [ ] Push tested end-to-end on a real Android device, and the alert shows
      "Received" in the dashboard history (iOS once it is built, PENDING §4)
- [ ] Database backup taken and a restore rehearsed
- [ ] Frontend `.env` pointing at production
- [ ] Single Uvicorn worker confirmed, and replicas set to 1
- [ ] `LOG_FILE_PATH` empty so logs reach stdout
- [ ] Dashboard reachable, and a client route (`/devices`) survives a reload
- [ ] `API_UPSTREAM` or `VITE_API_BASE_URL` pointing at the real API
- [ ] `npm run legal:check` passes in `web/`, and the dashboard image was built
      without `ALLOW_LEGAL_PLACEHOLDERS` (its `org.beepmydevice.legal-placeholders`
      label reads `false`)

---

## Rollback

Roll the schema back **with the new image**, while it still holds the newer
revision file; the previous image does not have it, and Alembic fails with
"Can't locate revision" (DEP-002). Then start the previous tag.

```bash
cd backend/docker
docker compose stop api
docker compose run --rm api python -m alembic downgrade <previous head>   # only if the release migrated, and the migration is reversible
IMAGE_TAG=<previous tag> docker compose up -d --no-build api web
```

Roll the schema back only when the release actually applied a migration, and
only when that migration is reversible. Otherwise restore the dump taken before
migrating (`pg_restore --clean`) and start the previous tag. Rolling back past
`0007` is restore-only: its downgrade drops invites and memberships, and fails
once two admins share a BSSID.
