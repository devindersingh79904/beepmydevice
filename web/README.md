# BeepMyDevice — web dashboard

The admin interface: manage the devices on your network, send alerts, read the
history. Built from `frontend/docs/design/web/Web Dashboard.dc.html`, which is
the authority for what every screen looks like — read it before changing one.

React 18 + TypeScript (strict) + Vite. No framework beyond React Router: every
screen sits behind a bearer token, so there is nothing for a server to render
that the client would not immediately re-fetch.

## Running it

```bash
# The API has to be up first (from backend/)
docker compose -f docker/docker-compose.yml up -d db
uvicorn src.main:app --reload --workers 1

# Then, from web/
cp .env.example .env      # optional — see below
npm install
npm run dev               # http://localhost:3000
```

`npm run dev` proxies `/api` and `/ws` to `127.0.0.1:8000`, so the browser sees
one origin: no CORS preflight, and a WebSocket that inherits the page's scheme.

**`.env` is optional.** Every variable has a working default in
`src/config/env.ts`, and the dashboard runs with none of them set. What it
resolved to is logged once at boot — check the console first when it is talking
to the wrong API.

```bash
npm run build       # typechecks, then bundles to dist/
npm run build:release  # legal:check first: what a deploy runs (and the Docker image)
npm run legal:check # fails while legal/documents.json holds a [PLACEHOLDER] (R-003)
npm test            # vitest
npm run typecheck
npm run lint
```

## In Docker

```bash
docker build -t beepmydevice-web .
docker run -p 8080:80 beepmydevice-web
```

The image build runs `npm run build:release`, so it **fails while
`legal/documents.json` still holds a placeholder** (R-003): an image is what
gets deployed. Until the owner fills them, a local image needs
`--build-arg ALLOW_LEGAL_PLACEHOLDERS=true`, and must not be deployed. Any
value other than `true` or `false` fails the build, so the image's
`org.beepmydevice.legal-placeholders` label always names the build that ran.

Or with the API and database together, from `backend/`. Compose is the
production deploy path, so the gate holds there too; a local developer opts in
with `ALLOW_LEGAL_PLACEHOLDERS=true docker compose ... up --build`:

```bash
docker compose -f docker/docker-compose.yml up --build
# dashboard  http://localhost:8080
# API        http://localhost:8000
```

`templates/default.conf.template` serves the bundle and proxies `/api/v1` and
`/ws` to the API, which is why the same-origin defaults work in production too.
It is a template rather than a finished config because nginx:alpine runs
`envsubst` over it at container start, so **one image works against any API
host**:

```bash
docker run -p 8080:80 -e API_UPSTREAM=10.0.0.4:8000 beepmydevice-web
```

`API_UPSTREAM` defaults to `api:8000`, the compose service name. Only variables
starting `API_` are substituted (`NGINX_ENVSUBST_FILTER`) — without that filter
envsubst would also replace nginx's own `$host` and `$remote_addr` with empty
strings, which looks like a broken backend rather than a broken config.

The `/api/v1` prefix is stripped by the trailing slash on `proxy_pass`. The
backend mounts its routers at the root; the prefix exists only so the browser
can tell an endpoint from this dashboard's own `/devices` and `/alerts` pages.

See [`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md) for a full deployment.

## Layout

```
src/
  config/     env (defaulted, logged)
  styles/     tokens.css → base.css → layout.css, in that order
  types/      the API envelope and the domain objects
  constants/  strings.ts: every piece of UI copy (QUAL-001)
  utils/      the single axios instance, logger, storage, formatting, and the
              pure selectors: devices.ts (isAlertable, status frames, filters),
              alerts.ts, invites.ts
  services/   one module per API area, I/O only — screens never call the client directly
  contexts/   AuthContext (session), DeviceContext (list + status socket),
              NetworkContext (the network record and its rename)
  hooks/      one per write (useSendAlert, useJoinNetwork, …), useAsyncAction,
              useApiErrors, useStatusSocket, useDeviceDetail, …
  components/ the shared kit, the dialogs and the device details drawer
  pages/      Auth · Dashboard · Devices · Activity · Alerts · Settings
```

Strictly one-directional: `pages → hooks/contexts → services → api-client`.
Nothing calls upward, a page never imports axios, and no page or component
imports a service (QUAL-018). `max-lines-per-function` (60) is a lint error.

**Device details.** Details on any Dashboard or Devices row opens the canvas's
slide-out drawer (`components/DeviceDetailDrawer.tsx`, FEAT-013): the device
from `GET /devices/{id}`, the alerts that targeted it, Send alert, and Remove
for the network's admin.

**Live updates can pause.** One session holds at most 10 sockets; the server
closes the oldest with 4001 `WS_SUPERSEDED` when an eleventh opens (BE-030).
The dashboard does not reconnect on 4001 — two tabs at the cap would evict each
other forever — and shows updates as paused with a Reconnect button instead.

## The rules worth knowing before editing

**One axios instance**, in `utils/api-client.ts`. A second instance or a bare
`fetch` bypasses the interceptors and sends a request with no bearer token and
no correlation ID — which fails looking like a backend bug. Every path comes
from `API_ROUTES`; no URL strings at call sites.

**The payload is at `response.data.content`.** `data` is the envelope's
container. Reading `response.data.data` — a shape this API has never
returned — yields `undefined` everywhere, which is why exactly one function
unwraps it.

**Errors branch on the code, not the HTTP status.** `AUTH_002`/`AUTH_003` end
the session (D4; `AUTH_002` only after one refresh through `POST /auth/refresh`
fails), `VAL_*` marks the named field when the screen draws it, and everything
else, including a non-`VAL_*` error that names a field, is a banner that closes
itself after 5 s (`ErrorBanner`, whoever owns the errors). Every entry in the
array is rendered, not just the first; the only ones not shown are the
session-ending `AUTH_002`/`AUTH_003` (`isAuthError`), since the user is already
on the way to sign-in. 401 and a
session code are not the same thing: a guest at the alert endpoint gets 403
`ALERT_005`, and a wrong password is `AUTH_001`; neither logs anyone out.

**Tokens stay in `localStorage` (decision D5).** Cookie auth would need CSRF
protection across the API. The risk that any script on the origin can read
them is reduced, not removed: access tokens live 15 minutes, refresh tokens
rotate and reuse ends the session, sessions are revoked server-side (sign-out,
password change or reset), and the CSP (SEC-008) allows script only from
this origin, so injected inline script does not run. The residual risk, a bug
in the bundle itself executing attacker data or a compromised origin, is
recorded in docs/ARCHITECTURE.md. The headers live in
`templates/snippets/security-headers.conf.template`, included by every
location; see docs/DEPLOYMENT.md for HSTS and `CSP_CONNECT_SRC`.

**Zero corner radius.** The design system is square-cornered; the flat corner
is the look, not an oversight. Colours, spacing and radii come from
`styles/tokens.css` and nothing else — `src/styles/tokens.test.ts` fails the
build if the palette drifts from the mobile app's `colors.ts`.

**One accent.** Blue carries the primary action, the ONLINE badge, the guest
badge and error text alike. There is no red and no green. If errors should be
red, that is a design decision made in the token sheet, not at a call site.

**Log through `utils/logger.ts`.** `no-console` is a lint error. The logger
writes the project's shared format — `[TIME] [LEVEL] [CORRELATION_ID]
[SERVICE] message` — so one correlation ID greps across the browser console
and the API log, and it redacts anything whose key looks like a credential.

## Legal pages

`/privacy`, `/terms` and `/delete-account` are static HTML rendered at build
time from `legal/documents.json`, the single source of their text
(`src/legal/render.ts`, emitted by the plugin in `vite.config.ts` and served by
`vite dev` too). They need no JavaScript and are not `noindex`, so store
reviewers and crawlers can read them; nginx serves them via `$uri.html`. The
dashboard links to them rather than holding a copy. Its `"version"` is the
Terms version: sign-up sends it, and a session that accepted an older one is
asked to accept again before the dashboard opens.

## What the canvas draws and the dashboard does not

The canvas specifies controls the API cannot serve. They are left out, not
drawn disabled (FEAT-008, FEAT-010), and the canvas is left as drawn
for the owner to decide (PENDING.md §5): a control that does nothing
reads as broken, and a "not available yet" note is a promise the release
cannot keep.

| Control | Why |
|---|---|
| Display name, profile photo | No profile endpoint. Login returns `user_id` and the tokens with their expiry — not even the email |
| Custom alert message | `POST /alerts/send` accepts `device_ids` only |

The WiFi network the canvas draws is built (FEAT-009): Settings shows the
network from `GET /networks/current` with Rename for its admin
(`PATCH /networks/current` sets a display name, never the SSID), and the
dashboard's third tile names it.

Further gaps between the canvas and the server, handled rather than faked:

- The canvas offers a **"Partial"** alert status. The server has none: an alert
  any target was reached by is SENT (or RECEIVED), and a partial delivery shows
  per device in Alert details instead.
- **Per-device outcomes.** After a send, each target shows Sent, Failed or
  Notifications off (`SUPPRESSED`, `ALERT_006`: its owner turned them off,
  which is not a failure). Alert details show each target's delivery from
  `deliveries`, including Received once the phone acknowledged it.
- **Sound / Vibration** in the send-alert modal are the *sender's own*
  preferences, saved to `PUT /auth/preferences`, and labelled so (FEAT-006).
  They change nothing on a recipient's phone, which follows its owner's
  settings; a sender must not be able to override those.

**"Select all" past `MAX_ALERT_TARGETS`** sends the whole network (an empty
`device_ids`) rather than a list the server would refuse. Within the limit it
still names each device.

**Several tabs share one session.** Tokens live in `localStorage`, and a
refresh token is single use, so each refresh runs under a lock every tab shares
(`utils/refresh-lock.ts`: Web Locks, or a lease in storage where those are
missing). A tab that waited finds the token already rotated and uses it, rather
than spending the old one and being signed out for reuse (R-007). A sign-out or
sign-in in one tab reaches the others through the `storage` event.

## What is deliberately not here

**There is no web push.** The dashboard's job is to *send* alerts, which goes
through the REST API. Receiving would need a VAPID key, a service worker, and —
the part no key can fix — a WiFi BSSID, which no browser exposes at any
permission level. There is therefore no Firebase configuration in this app
(QUAL-025).

**Filtering and sorting are client-side.** The list endpoints accept `page` and
`limit` and nothing else. Inventing query parameters would fail silently:
FastAPI ignores unknown ones, so the server would return an unfiltered page and
the UI would look like it worked. The Alerts screen says when a filter applies
to the current page only.

**The Activity figures are computed here.** There is no statistics endpoint, so
delivery rate and most-alerted come from a bounded sample of real rows, and the
screen states the window it measured.
