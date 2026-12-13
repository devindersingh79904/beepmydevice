# Architecture

High- and low-level design for BeepMyDevice.

---

## The central idea

Every device finder on the market groups devices by **account**. BeepMyDevice
groups them by **network**.

That one substitution is what makes cross-account alerting possible, and it is
also the security model: a device may be alerted only by someone on the same
WiFi network. The network is the proximity proof -- you can only ring what is
already within earshot.

It also means an account is only needed to *send*. A device can be findable
without one, which is what guest access is: a phone with no account redeems a
single-use invite from the network's admin and then appears in the admin's
list, alertable. Being on the WiFi is not enough on its own -- the BSSID is
broadcast to anyone in range, so the invite is what admits a phone (decision
D1 in `docs/AUDIT.md`).

Everything below follows from that decision.

---

## System overview

```
+-----------------------------------------------------------+
|  Mobile app (React Native)   .   Web dashboard (React)   |
|  Android (run on hardware) . iOS (not yet built)          |
+-----------+---------------------------------+-------------+
            | HTTPS + WSS                     | push receipt
            v                                 ^
+-----------------------------------------+---+-------------+
|              FastAPI backend            |                 |
|  +-----------------------------------+  |                 |
|  | routes/     thin HTTP + WS layer  |  |                 |
|  +-----------------------------------+  |                 |
|  | services/   auth . device . alert |  |                 |
|  |      network . notification . ws  |--+                 |
|  +-----------------------------------+                    |
|  | models/     SQLAlchemy ORM        |                    |
|  +-----------------------------------+                    |
+-----------+---------------------+-------------------------+
            v                     v
   +----------------+    +------------------+
   |  PostgreSQL    |    |  FCM  .  APNs    |
   +----------------+    +------------------+
```

Alerts travel **out through the push providers**, not over the local network.
The server is a cloud relay: there is no hub, bridge or daemon in the home. The
WiFi network is used purely as an identity check, never as a transport.

---

## Layering

```
routes/      HTTP shape only. Parse, delegate, format.
  |
services/    All domain rules. No FastAPI imports.
  |
models/      Persistence only.
```

Nothing calls upward. Services raise domain exceptions (LookupError,
PermissionError, ValueError) and routes translate them into error codes, so the
domain logic has no idea HTTP exists and could be reused by a worker or CLI
unchanged.

### The services

| Service | Owns |
|---|---|
| `AuthService` | Accounts, token verification, terms, preferences |
| `PasswordService` (+ `passwords.py`) | Changing and resetting passwords, ending the sessions that knew the old one; bcrypt hashing |
| `SessionService` | Sign-in sessions (`auth_sessions`), refresh-token rotation, reuse detection and the reuse grace window |
| `DeviceService` | The registry: listing, access checks, heartbeats, derived status, the offline sweep, removal |
| `DeviceRegistrar` (`device_registration.py`, + `DeviceDetails`) | Registration: one install is one row, in the network it belongs to |
| `DeviceIdentity` | Matching, replacing and retiring rows under an advisory lock |
| `device_tokens.py` | Guest device tokens, scoped to one device's own heartbeat |
| `NetworkService` | Which network a BSSID and a user resolve to, BSSID adoption, the broadcast audience |
| `NetworkRecordService` (`network_record.py`) | The caller's network as a record, and its rename (FEAT-009) |
| `InviteService`, `MembershipService` | Invite codes, members, leaving and removal (D1, D10) |
| `AlertService` | Authorization (the three checks) and writing the alert with its per-target deliveries |
| `AlertDispatcher` (`alert_dispatch.py`) | Sending end to end: authorise, record, push, settle |
| `DeliveryLedger` (`alert_ledger.py`), `AlertReceiptService`, `AlertHistoryService` | Delivery outcomes and the stale sweep; receipts; history and retention |
| `DiscoveryService` | What a phone reported seeing on the network |
| `NotificationService` (+ `fcm_sender.py`, `apns_sender.py`, `push_types.py`) | Provider adapter -- FCM for Android, APNs for iOS |
| `WebSocketManager` | Live connections, the per-session socket cap, status broadcasting |
| `readiness.py` | `/health/ready`: database reachable and schema at the code's Alembic head |
| `factories.py` | Wiring: builds each service with its collaborators for one request's session |

`AlertService` is the security-critical one. `NotificationService` exists so
that alert logic never branches on platform: it hands over a target and a
message, and provider choice is made in one place. No service imports FastAPI
or Starlette: `WebSocketManager` depends on a `StatusSocket` protocol
(`send_json`, `close`) and the route passes the real socket in (QUAL-008).
Routes raise every error through `src/utils/errors.py::api_error`, which builds
the standard envelope (QUAL-006).

---

## Data model

```
users --+--< wifi_networks --+--< devices --< alert_deliveries >--+
        |                    +--< network_bssids                  |
        |                    +--< network_members >-- users       |
        |                    +--< network_invites                 |
        |                    +--< discovered_devices              |
        |                    +--< alert_logs ---------------------+
        +--< auth_sessions
```

Ten tables, UUID primary keys throughout, all timestamps UTC. Seventeen Alembic
revisions, `0001`-`0017` (head `0017`).

A network's name is `wifi_networks.display_name` when its admin has renamed it
(`PATCH /networks/current`, migration `0014`), otherwise its SSID; the SSID
itself (`network_name`) is never overwritten, because BSSID adoption matches on
it. `devices.device_name` is NOT NULL (migration `0016`).

A network is identified by its **admin plus its BSSID** --
`UNIQUE (user_id, mac_address)` -- never by the BSSID alone, so two accounts on
one router get two separate groups and claiming someone's BSSID first gains
nothing (SEC-001).

A router usually advertises more than one BSSID -- one per band, one per mesh
node -- and each is a different MAC. Every BSSID of a network, the first one
included, is a `network_bssids` row keyed `(user_id, mac_address)`. A BSSID
becomes part of a network when a device already on it registers from it
broadcasting the **same SSID**; the device's row stays put and the home stays
one alert group.

Devices carry a foreign key to both the user and the network -- the user for
ownership, the network for the alert-group check. One install is one row:
partial unique indexes on `install_id` and `push_token` (D10, DB-001).

An alert is one `alert_logs` row plus one `alert_deliveries` row per target
(migration `0013`), written **before** the push so the push can carry the
`alert_id`; each delivery moves from PENDING to SENT, FAILED, SUPPRESSED or,
when the phone acknowledges, RECEIVED. `alert_logs.target_devices` (a text
array) stays as the record of who was targeted, including devices since
removed; a device's history filters it with `@>`, served by a GIN index,
together with the indexed `wifi_id` (migration `0012`). Rows older than
`ALERT_LOG_RETENTION_DAYS` (90) are deleted by the API's periodic pass.
CHECK constraints keep the enumerated columns (`devices.status`,
`device_type`, `battery_level`, the alert and delivery statuses,
`discovered_via`) to the values the code branches on.

**`discovered_devices` is not a device table.** It
holds what a phone reported seeing on the network -- a TV, a printer, a router
-- with no push token, no status, and no way to be alerted. It hangs off
`wifi_networks`, keyed by `(wifi_id, ip_address)` rather than by MAC, because a
MAC is not obtainable from a modern phone. Keeping it separate from `devices`
is what stops a Send alert button appearing over a printer.

**`devices.user_id` is nullable**, and that is the whole guest mechanism:

| | `user_id` | Receives alerts | Sends alerts | Lists devices |
|---|---|---|---|---|
| Owned | the owner | yes | yes, if the network's admin or a member (D12) | yes |
| Guest | null | yes | never | never |

Guest-ness is derived from `user_id IS NULL` rather than stored in a column of
its own, so the two can never drift apart. The API exposes it as `is_guest`.

Foreign keys cascade, so deleting a user removes their sessions, networks,
devices, alerts and deliveries in one statement (DB-009).

Full DDL: [BeepMyDevice_Repository_Setup.md](BeepMyDevice_Repository_Setup.md).

---

## Key flows

### Device registration

```
Terms accepted (Sign up, or Join network for a guest)
  -> location disclosure, then permission -> read WiFi BSSID
  -> notification pre-prompt, then permission -> push token
  -> POST /devices/register
       signed in?  -> owned device: the user's own network, or one they
                      were invited into (invite_code, or POST /networks/join)
       not signed in? -> guest device: needs an invite_code; belongs to the
                         network only, issued a device token for its own heartbeat
  -> device stored with status ONLINE; the response carries is_network_admin
     and min_app_version
```

Nothing leaves the phone before the terms are accepted (PLAY-005).

Which branch runs is decided by whether the request carries a valid user token,
never by anything in the request body -- a client cannot ask to be an owner.

Location permission is required because both platforms classify the BSSID as
location data. Without it the app cannot identify the network, and therefore
cannot work at all.

A guest registration requires an invite from an existing network's admin.
Otherwise the first device on an unknown MAC would create an ownerless network
that nobody could ever administer, and anyone in radio range could add
themselves to a household's group.

The **device token** issued to a guest authorises exactly one thing: that
device's own heartbeat. It cannot list devices, cannot send alerts, and is
scoped to a single `device_id`, so one guest cannot act on behalf of another.

### Guest access

A guest is a full participant in being *found* and a non-participant in
everything else:

- Appears in the admin's device list immediately, badged "Guest"
- Receives alerts exactly like an owned device
- Cannot send alerts -- it has no user token, so it cannot authenticate at the
  alert endpoint at all
- Cannot enumerate the network it joined
- Can be removed by the admin at any time

The disabled alert button in the UI is presentation, not the control. The
control is that sending requires a user token a guest does not have.

### Heartbeat

Every 30 seconds a device sends its battery level and its *current* WiFi MAC.
The server checks that MAC belongs to the device's network (its first MAC or
any alias):

| Condition | Resulting status |
|---|---|
| MAC is one of the network's | `ONLINE` |
| Any other MAC | `UNKNOWN` |
| No heartbeat for 90s (3 x interval) | `OFFLINE` |

`UNKNOWN` is a distinct state on purpose. The device is reachable, but it has
left the network, so it is outside the alert group and must not be alertable.

### Sending an alert

```
POST /alerts/send
  -> AlertService.resolve_targets
     1. all targets share one wifi_id?  no -> ALERT_001
     2. sender its admin or a member?   no -> ALERT_003   (D12)
     3. any target still on the network? no -> ALERT_002
  -> open_alert: alert_logs row + one PENDING alert_deliveries row per target
  -> snapshot each target as a PushTarget (token, platform, owner's style,
     notifications-off)
  -> commit: no transaction is held across the network calls
  -> fan out via FCM / APNs (alert_id and device_id in the data), bounded
     concurrency, worker threads
  -> clear disowned tokens; record_outcomes: SENT / FAILED / SUPPRESSED
  -> return per-device delivery status

Later, on the phone that rang:
POST /alerts/{alert_id}/received   (device token, or the owner's user token)
  -> PENDING or SENT -> RECEIVED; the alert becomes RECEIVED
```

The checks run in that order and any failure aborts the entire request before
anything is written or pushed: **authorization** is all-or-nothing, so a
request naming one device on another network rings nothing. **Delivery** is
then per device: one failed push does not fail the others, and the alert's
overall status is RECEIVED once any target acknowledged, SENT if any push was
accepted, otherwise FAILED. A periodic sweep fails deliveries still PENDING
after a lost send.

Note what is **not** checked: that the sender owns each target. Guest devices
have no owner, and alerting them is the point of guest access, so shared network
membership carries the entire membership boundary. Ownership is still required
of the *sender* -- check 2 -- which is what makes a guest structurally unable to
send rather than merely blocked in the interface.

Delivery status is reported per device: a failed push surfaces as `ALERT_004`
for that device (`PUSH_001` when the server has no credentials for that
provider), and a target whose owner turned notifications off is `SUPPRESSED`
with `ALERT_006`, which is not a failure.

The fan-out threads receive only frozen `PushTarget` values and a notifier with
no session: a SQLAlchemy `Session` belongs to one thread at a time, so every
ORM read (the owner's preferences included) happens before the fan-out and
every write (clearing a dead token, the audit row) after it, on the request's
side (R-005). Only a transient failure is retried; a dead token or an
unconfigured provider is not. One target takes at most
`PUSH_TARGET_WORST_CASE_SECONDS` (36 s: three 10 s attempts plus 2 s and 4 s of
backoff), and the targets go out `PUSH_MAX_CONCURRENT_SENDS` (10) at a time.

### Real-time status

The dashboard opens a WebSocket to `/ws/status` and sends its JWT as the first
frame -- the handshake cannot carry an `Authorization` header. Every change to
which devices a network lists is pushed to its admin and members: heartbeats,
registrations, removals, moves to another network, and a device going quiet,
which a background sweep notices every heartbeat interval (status is otherwise
derived on read). A status frame patches one row; any other frame makes the
client refetch its list, which both apps also do on reconnect and on returning
to the foreground. See `docs/API.md` for the frame types.

A frame goes to every connection of the audience at once, inside the request
that caused it, each send bounded by `WS_SEND_TIMEOUT_SECONDS` (2 s). A
connection that does not take its frame in time is closed with 1013 (try again
later); the client reconnects and refetches, so one slow dashboard cannot stall
a heartbeat.

A session holds at most `WS_MAX_SOCKETS_PER_SESSION` (10) authenticated
sockets. Registering one more evicts that session's oldest with the application
close code 4001 `WS_SUPERSEDED` (BE-030). Neither client reconnects on 4001 --
otherwise two tabs at the cap would evict each other in a loop -- so the web
dashboard shows live updates as paused with a Reconnect button, and the phone
reopens only on its next foreground or pull-to-refresh. A removed member, and
the owner of a removed device, also receive `device_removed` although they are
no longer in the audience (BE-027).

**Known limit:** `WebSocketManager` holds connections in process memory. A
multi-process deployment needs shared pub/sub (Redis) so a heartbeat handled by
one worker reaches a dashboard connected to another. Single-worker deployment is
fine for Phase 1; this is a Phase 2 item. The rate limiter
(`src/utils/rate_limit.py`, SEC-002) has the same limit: its counters are per
process, so N workers would allow N times each limit.

**Sessions.** A sign-in is a row in `auth_sessions`. The access token (15
minutes) names it and every request checks it still exists, so revocation is
immediate and survives restarts; the refresh token (7 days unused, D5) rotates
on each use, and a reused one ends the session -- except a retry of the
secret the last rotation superseded, within `REFRESH_REUSE_GRACE_SECONDS`
(60), which is answered with the same pair that rotation issued (a client whose
response was lost; FEAT-003). Successor secrets are HMAC-derived from their
predecessor under a subkey of `SECRET_KEY`, so only hashes are stored
(`refresh_token_hash`, `previous_token_hash`, `rotated_at`; migration `0015`); rotating
`SECRET_KEY` turns any retry spanning the rotation into reuse. Sign-out, sign-out everywhere,
password change and reset, and account deletion delete rows and close the
sockets those sessions opened; a 30-second periodic check closes any other
socket whose session ended. On the web the tokens stay in `localStorage`
(D5): an XSS could still read them, a risk reduced by the short access token,
rotation, server-side revocation and the CSP, not removed. The CSP (SEC-008)
allows script only from the dashboard's own origin -- no inline script, no
`eval`, no third-party host -- so an injected `<script>` or `onerror=` does not
run. What remains: a bug in the dashboard's own bundle, or in a dependency
inside it, that executes attacker-controlled data as code, or a compromise of
the origin that serves the bundle. Either can read `localStorage` and replay
the tokens for up to the refresh token's 7 days, until sign-out or a password
change ends the session. On the phone the tokens are in the Android Keystore /
iOS Keychain (FE-008), not in AsyncStorage.

---

## Security

**Authentication** -- bcrypt password hashing; a 15-minute access JWT naming a
server-side session, renewed through a rotating refresh token (see Sessions
above), carried in the `Authorization` header. Per-address and per-account rate
limits on the auth and registration routes. Tokens never appear in URLs or
logs.

**Authorization** -- network membership and admin rights are re-verified on the
server for every alert. The client is never trusted to assert which network it
is on: the WiFi MAC arrives with each heartbeat and is checked against the
registration.

**Guest scope** -- a guest device holds a device token, not a user token. It is
scoped to one `device_id` and authorises only that device's heartbeat. Every
capability beyond being alerted requires a user token, so guest restrictions are
structural rather than enforced by the UI.

**Transport** -- HTTPS and WSS in production, terminated at Nginx.

**Data** -- passwords and push tokens are never logged and never returned by any
endpoint. Errors return generic messages; internal detail stays server-side.

### Threat notes

**Joining takes an invite (D1).** The BSSID is not a secret -- it is visible to
anyone in radio range and published in wardriving databases -- so knowing it
admits nobody. A guest, or a signed-in user joining a network they do not
administer, needs a single-use invite code from its admin (10 of 30 symbols,
HMAC-hashed, 30 minutes). Registering with a BSSID someone else administers
without one is `INVITE_002`; claiming a BSSID first only creates the claimant's
own empty group (SEC-001). Guest registration and invite redemption are rate
limited (SEC-002), and the admin can remove any device or member at any time.

What an admitted guest gets is bounded: it **receives** alerts and **appears in
the admin's list**, and it **cannot** list devices, read any device's details or
send alerts -- its device token authorises only its own heartbeat.

**MAC spoofing.** A device reporting a MAC it cannot actually see stays in the
network it was admitted to; a heartbeat from a BSSID outside that network sets
it `UNKNOWN`, which makes it unalertable until it reports from home again.

---

## Cross-cutting concerns

**Correlation IDs.** The client generates one UUID per session and sends it as
`X-Correlation-ID`. The backend binds it to a `ContextVar` in middleware, so
every log line from every service carries it without being passed explicitly.
One ID traces a request across both sides of the stack.

**The response envelope.** Every endpoint returns the same shape, so the client
parses one structure. `errors` is always an array -- validation returns one
entry per bad field, and the UI renders all of them at once.

**Event loop discipline.** Handlers are `async def`, but SQLAlchemy sync
sessions, bcrypt and the push SDKs all block. Each is offloaded via
`run_blocking`; a bare call would stall every concurrent request, which matters
when every registered device heartbeats every 30 seconds.

---

## Extension points

The design leaves room for the planned phases without rework:

- **Device groups (Phase 2)** -- a `device_groups` table and a group filter in
  `AlertService.resolve_targets`; no change to the authorization checks.
- **Multi-admin (Phase 2)** -- an admin role on the user/network join; only
  `verify_admin` changes.
- **Promoting a guest** -- a guest that later signs in keeps its one row per
  install; `user_id` is set and `is_guest` follows (DB-002).
- **Multiple networks** -- already supported by the schema; a user may own many
  `wifi_networks` rows.
- **New platforms** -- add a `DeviceType` and a branch in `NotificationService`;
  nothing else is platform-aware.
