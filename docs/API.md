# API Reference

Base URL: `http://localhost:8000` (dev) · `https://api.beepmydevice.com` (prod; the dashboard reaches it as `/api/v1/...` through its own nginx, which strips the prefix)
Interactive docs: `/docs` (disabled in production)

---

## Request headers

| Header | Required | Notes |
|---|---|---|
| `Authorization` | All except register/login and guest device registration | `Bearer {token}` |
| `X-Correlation-ID` | Recommended | One UUID per client session; generated server-side if absent |
| `Content-Type` | On POST/PUT | `application/json` |

---

## The response envelope

Every endpoint returns the same shape. There are no bare payloads and no bare
lists.

**Success**

```json
{
  "success": true,
  "status_code": 200,
  "data": {
    "content": [{ "device_id": "…", "device_name": "iPhone 17" }],
    "pagination": {
      "current_page": 1,
      "total_pages": 5,
      "total_count": 100,
      "page_size": 20,
      "has_next": true,
      "has_prev": false
    }
  },
  "errors": [],
  "correlation_id": "req-uuid",
  "timestamp": "2026-08-30T14:30:45.123Z",
  "message": "Devices retrieved successfully"
}
```

`data.content` holds the payload for single items and collections alike.
`data.pagination` is present only on list endpoints.

**Error**

```json
{
  "success": false,
  "status_code": 400,
  "data": null,
  "errors": [
    { "field": "email", "message": "Please enter a valid email address", "code": "VAL_003" },
    { "field": "password", "message": "Password must be at least 8 characters", "code": "VAL_004" }
  ],
  "correlation_id": "req-uuid",
  "timestamp": "2026-08-30T14:30:45.123Z"
}
```

`errors` is **always an array**, even for a single failure. Validation returns
one entry per invalid field so the client can highlight all of them at once
rather than surfacing them one submission at a time.

---

## Pagination

```
GET /devices/list?page=1&limit=20&sort=-created_at
```

| Param | Default | Max | Notes |
|---|---|---|---|
| `page` | 1 | — | 1-indexed |
| `limit` | 20 | 100 | Values above the max are rejected |
| `sort` | — | — | Field name; prefix `-` for descending |

---

## Authentication

### Sessions

A sign-in (register or login) opens one **session**, stored server-side in
`auth_sessions`. It hands out two tokens:

| Field | What it is | Lifetime |
|---|---|---|
| `token` | Access token: a JWT naming the session, sent as `Authorization: Bearer` | `expires_at`, 15 minutes |
| `refresh_token` | `<session_id>.<secret>`, used only at `POST /auth/refresh` | `refresh_expires_at`, 7 days unused (D5) |

Every request checks that the session still exists, so ending it takes effect at
once, for every worker and across a restart (SEC-004). Sessions end on sign-out,
sign-out everywhere, a password change (every session but the caller's), a
password reset (all), reuse of a superseded refresh token (outside the grace
window below), and account deletion.
Ending a session also closes the status sockets it opened.

The register, login and refresh responses share one shape:

```json
{ "user_id": "uuid", "token": "…", "token_type": "Bearer", "expires_at": "…",
  "refresh_token": "…", "refresh_expires_at": "…", "terms_version": "2026-12-13" }
```

Clients renew the access token shortly before `expires_at`, and once more on an
`AUTH_002`, then replay the request. Only when the refresh itself is refused do
they end the session (D4: only `AUTH_002`/`AUTH_003` end a session).

### Rate limits

Abuse-prone endpoints answer **429** with `RATE_001` and a `Retry-After` header
(seconds) once a limit is reached (SEC-002). Counters are sliding windows held
in process memory — correct only with a single worker, like the WebSocket
registry. Per-address limits use the client address uvicorn reports; behind a
reverse proxy set `FORWARDED_ALLOW_IPS` to the proxy, or every client shares
the proxy's address.

| Endpoint | Limit | Key |
|---|---|---|
| `POST /auth/login` | 30 / minute | address |
| `POST /auth/login` failures | 5 / 15 minutes, then refused even with the right password | account **and** address (no lockout from elsewhere) |
| `POST /auth/register` | 20 / hour | address |
| `POST /auth/refresh` | 60 / minute | address |
| `POST /auth/forgot-password` | 10 / 15 minutes | address |
| `POST /auth/forgot-password` | 3 / hour | email address, known or not |
| `POST /auth/reset-password` | 10 / 15 minutes | address |
| `POST /devices/register` | 60 / hour; 10 / hour for a new guest | address |
| Invite redemption (`/networks/join`, `invite_code` at registration) | 10 / 15 minutes | address |
| `POST /devices/scan` | 30 / 15 minutes | address |
| `PUT /devices/{id}/heartbeat` | 10 / minute, counted after authentication | device |
| `POST /alerts/{alert_id}/received` | 60 / minute, counted before authentication | address |

The numbers are named constants in `backend/src/utils/constants.py`.

### POST /auth/register

```json
{ "email": "user@example.com", "password": "at-least-8-chars", "terms_version": "2026-12-13" }
```

Returns `201` with the session tokens above, so the client can register its
device without a second round trip.

Errors: `VAL_003` invalid email · `VAL_004` weak password · `VAL_005` current
terms not accepted · `409 VAL_006` email already registered, on `email`
(BE-019). That last answer tells a caller the address has an account. With no
email verification yet (D8) that is the accepted cost of sign-up (SEC-007),
bounded by the register rate limit; login and forgot-password reveal nothing.

Validation failures return **422** with one entry per bad field, so a client can
highlight all of them in one pass. `VAL_003` and `VAL_004` are per-field codes:
a generic `VAL_002` is only used for fields with no code of their own.

### POST /auth/login

```json
{ "email": "user@example.com", "password": "…" }
```

Returns `200` with the same token payload.

Errors: `AUTH_001` invalid credentials · `RATE_001` too many attempts. An
unknown email and a wrong password return the identical error — the endpoint
does not reveal whether an address is registered.

### POST /auth/refresh

```json
{ "refresh_token": "…" }
```

Returns `200` with new tokens; the presented refresh token stops working. No
`Authorization` header is needed. Presenting a refresh token that was already
used ends the session for every holder (reuse detection) — so a client must
never run two refreshes at once.

**Grace window (FEAT-003).** A refresh whose response was lost (a timeout on a
flaky network) can be retried: the refresh token the *last* rotation replaced,
presented again within 60 seconds of that rotation
(`REFRESH_REUSE_GRACE_SECONDS`), returns exactly the pair that rotation issued
— the same `token`, `expires_at`, `refresh_token` and `refresh_expires_at` —
and changes nothing. An older refresh token, or the replaced one after the
window, still ends the session. The new secret is derived from the old one
under the server key, so the server stores only hashes; the accepted cost is
that a copy of the replaced token presented inside the window receives the
same pair instead of ending the session.

Errors: `AUTH_002` the session went unused past `refresh_expires_at` ·
`AUTH_003` the session has ended or the token is not valid. Either way the
client signs in again.

### POST /auth/logout

```json
{ "device_id": "uuid" }
```

Ends the caller's session; an expired access token still ends it. Returns `200`
whether or not there was a session. The body is optional; a
`device_id` names the phone signing out, and if the caller owns that device its
push token is cleared, so it stops receiving the account's alerts (REL-015).
The row, its install id and its network stay: signing in again re-registers
the phone's new token into the same row. The app also deletes the FCM token
itself, which covers a session the server had already ended.

### POST /auth/logout-all

Ends every session of the caller's account, this one included, and closes their
status sockets. Requires a valid access token.

### POST /auth/terms

```json
{ "terms_version": "2026-12-13" }
```

Records that the signed-in caller accepted the current Terms of Service and
Privacy Policy. Both apps call it when `TERMS_VERSION` has changed since the
account last accepted ("We updated our terms"). The mobile app also calls it
without showing the terms again when this phone already accepted the current
version (Join network as a guest) and the account signing in holds an older or
no version (`useTermsSync`, AUDIT D11). Sign-up records acceptance itself, so a
new account never calls it. Returns
`{ "terms_version": "…", "terms_accepted_at": "…" }` in `data`.

Errors: `VAL_005` the version is missing or not the current one · `AUTH_003`
the account no longer exists.

### DELETE /auth/account

```json
{ "password": "…" }
```

Deletes the caller's account at once, with everything that cascades from it:
its phones, every network it owns (with every device in it, guests' and
members' included), their invites and alert history, and its memberships of
other networks. Every session ends and its status sockets close. The password is
required so a stolen but still-valid token cannot delete the account.

Errors: `AUTH_001` wrong password (the session stays valid) · `AUTH_003` the
account no longer exists.

### PUT /auth/change-password

```json
{ "current_password": "…", "new_password": "at-least-8-chars" }
```

Requires the current password as well as the new one: without it a stolen but
still-valid token would be enough to lock the real owner out. Every other
session of the account ends; the caller's stays signed in.

Errors: `AUTH_001` current password wrong · `VAL_004` new password too weak.

### POST /auth/forgot-password

```json
{ "email": "user@example.com" }
```

Always returns `200` with the same message, registered or not — otherwise this
becomes the account enumerator `/auth/login` deliberately is not. Known and
unknown addresses do the same database work (one `UPDATE` keyed on the address,
then a commit), and the email is a detached job that neither this response nor
the next request on the same keep-alive connection waits for, so timing does
not show whether an account exists (SEC-007). The token is single-use, expires in an hour, and is stored
only as a SHA-256 hash. With no SMTP configured nothing is sent, and the link is
never logged.

### POST /auth/reset-password

```json
{ "token": "…", "new_password": "at-least-8-chars" }
```

Ends every session of the account. Errors: `AUTH_003` on the `token` field —
token unknown, already used, or expired. Because it names a field, it does not
end the session of whoever opens the link.

### GET /auth/preferences · PUT /auth/preferences

```json
{
  "notifications_enabled": true,
  "sound_enabled": true,
  "vibration_enabled": false,
  "alert_on_silent": false
}
```

On `PUT` every field is optional; only what is sent is written, so a client can
push the one toggle the user flipped without clobbering a change made on
another device.

`notifications_enabled` is enforced server-side: an alert is not pushed to a
device whose owner has switched it off. Guest devices have no owner and so are
unaffected by anyone's preferences.

`alert_on_silent`, `sound_enabled` and `vibration_enabled` travel in every
alert push. The Android push is data-only (`type`, `title`, `body`, `sound`,
`vibration`, `alert_on_silent`, all strings; priority high, TTL 300 s), so the
system never draws it: the app posts the ringing notification itself in every
app state -- from `onMessage` in the foreground, and from the background
handler registered in `index.js` when the app is in the background or was
killed. The app picks a notification channel from the three flags
(`AlertChannels.kt`): sound off is the silent channel, `alert_on_silent` the
alarm stream (which the ringer switch does not mute), otherwise the
notification stream; vibration off has its own variant. A channel's audio is
frozen when Android creates it, which is why there is one per combination,
created on first use, and why their ids are versioned (`beepmydevice.alert.v2.*`).
The notification repeats (`FLAG_INSISTENT`) until Stop, a tap, opening the app
or two minutes (`ALERT_RING_TIMEOUT_MS`). On iOS `alert_on_silent` decides
whether to send a critical alert.

---

## Devices

### POST /devices/register

The only endpoint that accepts an unauthenticated request. What gets created
depends on whether an `Authorization` header is present — **not** on anything
in the body, so a client cannot ask to be an owner.

```json
{
  "device_name": "Devinder's iPhone",
  "device_type": "ios",
  "device_os_version": "17.2",
  "push_token": "…",
  "wifi_mac": "00:1A:2B:3C:4D:5E",
  "network_name": "Home-WiFi"
}
```

`device_name` is required (up to 255 characters) and stored NOT NULL, so every
device in a response has one (DB-014; rows from before the rule read
`Unknown device`).

`invite_code` (optional) redeems an admin's invite: required for a guest with
no device token, optional for a signed-in user joining someone else's network.

`new_network` (optional, default `false`) is "Use this WiFi as my network": a
signed-in user's device moves to a network of the user's own on this BSSID,
created if needed. It is the only way to a further network (decision D10). A
guest's is ignored. `invite_code` wins if both are sent.

**With a user token — owned device**

```json
{ "device_id": "uuid", "is_guest": false, "device_token": null,
  "network_name": "Home-WiFi", "status": "ONLINE", "min_app_version": "1.0.0",
  "is_network_admin": false }
```

`network_name` in the request is the SSID the phone reports. In the response
it is the network's **label** — the admin's name for it (`PATCH
/networks/current`), else its SSID — the same label every response that names
a network returns (invite, join, memberships). Only `GET /networks/current`
returns the two apart, as `name` and `ssid`.

`is_network_admin` is true when the caller administers the network the device
is now on, which is when `POST /devices/scan` from this phone is
accepted; the app shows Scan only then (FE-014). Always false for a guest.
Additive: an app that predates it ignores it, and an app that finds it missing
(an older API) keeps showing Scan and lets the server answer.

**Without a token — guest device**

```json
{ "device_id": "uuid", "is_guest": true, "device_token": "…",
  "network_name": "Home-WiFi", "status": "ONLINE", "min_app_version": "1.0.0" }
```

`min_app_version` (both cases) is the oldest app version this API still
serves, as `MAJOR.MINOR.PATCH` (PLAY-045). An app whose own version is lower
asks its user to update. It comes from the `MIN_APP_VERSION` setting (default
`DEFAULT_MIN_APP_VERSION`, `1.0.0`; anything but `MAJOR.MINOR.PATCH` refuses to
boot) and is raised together with a breaking API change.

**A BSSID alone never admits anyone to another account's network** (decision
D1 in `docs/AUDIT.md`). A network is identified by its admin plus its BSSID, so
two accounts on the same router have two separate networks.

- **Guest (no token):** needs an `invite_code`; it is placed in the invite's
  network. Without one: **403** `INVITE_002`. A returning guest presents its
  `device_token` as the Bearer token and keeps its row; nothing else (not
  `install_id`) finds a guest row. A guest whose row was removed needs a new
  invite.
- **Signed-in user — a phone stays in the network it belongs to** (decision
  D10). A device that already has a row keeps its network; this BSSID is added
  to it only if it reports the same SSID (another band or mesh node, at most 16
  BSSIDs per network). From anywhere else it stays put and reads `UNKNOWN`. A
  device with no row joins a network the user was invited into that has this
  BSSID, else one they administer that has it, else the user's home network
  (their newest membership, else the network the dashboard shows), as
  `UNKNOWN` unless the SSID matches. Only a user who neither administers nor
  belongs to any network gets one created automatically. With an
  `invite_code` the user becomes a member (see `POST /networks/join`) and the
  device is placed in the invite's network; with `new_network` it moves to the
  user's own network on this BSSID.
- `status` is `ONLINE` when `wifi_mac` is one of the network's BSSIDs, else
  `UNKNOWN` (e.g. an invite redeemed away from home).

**One install is one row** (B2). `install_id` and `push_token` are each
unique in the database (NULLs allowed; an empty or blank value is stored as
NULL), so whatever the phone does — sign out and in, another account signing in
on it, guest to owned and back, a token rotation, a relaunch, a retried or
concurrent request — it has exactly one row. The row a request finds is the
guest's own (by its `device_token`), else the one with this `install_id`,
else (a client that sends none) the one with this push token, whoever it
belongs to:

- When the caller is the party that row belongs to (the same account, or a
  guest presenting that row's `device_token`), it is updated in place and
  keeps its `device_id`.
- Otherwise it is **replaced**: the old row is deleted and a new one, with a
  new `device_id`, is written for the caller. That covers another account
  signing in on the phone, an account signing in on a guest phone, and a guest
  with an invite on a phone that had an owned row. Old device tokens, and the
  old row's alert history, do not carry over; an `install_id` alone never
  captures anyone else's row. A tokenless request with no invite is still
  `INVITE_002` and changes nothing, so signing out never creates a guest row.
- Any other row holding the same `install_id` or push token is deleted.
- When an install registers for the first time, the same account's rows with
  the same `device_name` and `device_type` that have not heartbeated within
  the offline window are deleted as the same phone under an older install id
  (an iOS reinstall, an Android factory reset, a build signed with another
  key). A matching phone that is still heartbeating is kept.

Registrations of one install or push token are serialised on a transaction
advisory lock, so two at once read the same row rather than both inserting.
Two simultaneous first registrations on one BSSID end in one network, not an
error.

Errors: `VAL_002` malformed or placeholder `wifi_mac` (`02:00:00:00:00:00` is
what Android reports without location access; the whole value must be the MAC,
so surrounding whitespace or a trailing newline is rejected, not stripped;
case and `:`/`-` are free) · `DEVICE_003` unsupported
`device_type` · `AUTH_003` a user token was supplied but is invalid (an expired
session must not silently downgrade a device into a guest) · `INVITE_002` a
guest without an invite · `INVITE_001` the invite is unknown, expired, revoked
or used (both 403, `field: "invite_code"`).

### GET /devices/list

Query: `page`, `limit`. Returns **the devices that belong to the caller's
network now**, guests included, each flagged with `is_guest` (decisions D2 and
D12). The caller's network is the one they administer (for a user with several,
the oldest, fixed regardless of heartbeats), else the one they were most
recently invited into; the whole-network alert resolves the same network, and
for an admin so does `GET /devices/discovered`. A user who neither administers
nor belongs to a network gets an empty list. Scoped by network rather than by
owner — guest devices are precisely the ones an admin may need to find. Push
tokens are never included.

A device that has left the network (`UNKNOWN`) is not listed, and comes back
once it heartbeats or registers from one of the network's BSSIDs. `OFFLINE`
devices are listed: a push still reaches them. `total_count` counts the same
set. Ordered by `device_name`, then `device_id` — a key no heartbeat changes,
so paging never repeats or skips a device; group by status on the client.

Requires a user token. A guest holds only a device token and can never
enumerate the network it joined.

### GET /devices/{device_id}

Returns one device to anyone who administers or belongs to its network (D12),
including an `UNKNOWN` one. Errors: `DEVICE_001` not found · `AUTH_004` the
caller does not belong to its network.

### PUT /devices/{device_id}/heartbeat

```json
{ "battery_level": 85, "wifi_mac": "00:1A:2B:3C:4D:5E" }
```

Called every 30 seconds. `battery_level` may be `null` on platforms without a
battery. The `wifi_mac` is re-sent each time so the server can detect a device
that has moved off its network — any MAC that is not the network's own or one of
its aliases sets status to `UNKNOWN`, not `ONLINE`.

Accepts **either** the owner's user token or the `device_token` issued at guest
registration, since guests must keep reporting status without an account.
Either credential must resolve to *this* device: one device may never heartbeat
on behalf of another.

Errors: `DEVICE_001` not found · `VAL_002` battery outside 0–100 · `AUTH_004`
credential belongs to a different device.

### DELETE /devices/{device_id}

Unregisters a device and clears its push token. Only the network admin may
remove a device (members may not, D12), and may remove any device on their
network, guests included. Removing an invited member's
device also revokes that member's membership (and removes their other devices
on the network). Either way the device cannot rejoin without a new invite.

---

### POST /devices/scan

```json
{
  "wifi_mac": "00:1A:2B:3C:4D:5E",
  "devices": [
    { "ip_address": "192.168.1.30", "device_name": "Living Room TV",
      "device_type": "tv", "discovered_via": "MDNS" },
    { "ip_address": "192.168.1.44", "device_name": null,
      "device_type": null, "discovered_via": "SWEEP" }
  ]
}
```

Records what a client saw on its WiFi network. **The scan runs on the phone,
not on the server.** This API is a cloud relay: an ARP or subnet scan executed
here enumerates the hosting provider's network -- other tenants' machines --
and never sees the caller's home at all. A client that is actually on the
network is the only thing that can do the looking, so this endpoint is the only
way these rows ever appear.

Every field is a claim by that client and is stored for display only. A
discovered device has no push token and can never be alerted. The one thing
verified is `wifi_mac`: it must name a network the caller already administers,
and it is validated exactly as at registration (a placeholder BSSID is `422`).
A scan never *creates* a network -- if it could, naming a MAC would be enough
to claim the router it belongs to.

`discovered_via` is `MDNS` or `SWEEP`, and the two are not equally trustworthy:
an mDNS name is what the device says it is called, while a sweep result means
only that something answered at that address. A sweep therefore sends
`device_name: null` rather than inventing one.

At most 512 observations per submission. Rows are keyed by
`(wifi_id, ip_address)`, not by MAC: a MAC is not obtainable -- Android has
blocked `/proc/net/arp` since API 29 and neither mDNS nor an HTTP probe reveals
one -- so keying on it would collapse a whole network into a single row.

Errors: `DEVICE_005` the caller does not administer this network (403) ·
`VAL_002` a malformed address or an oversized list (422).

### GET /devices/discovered

Returns the observations for the caller's current network, most recently seen
first. Empty for a network nobody has scanned, which is not an error.

Observations older than 24 hours are dropped when the next scan arrives:
something unplugged last week never appears in a scan again and would otherwise
sit in the dashboard forever.

### DELETE /devices/discovered/{discovered_id}

Drops one observation. It reappears if a later scan sees the device again --
this is a record of what is on the network, not a list the admin curates.

Errors: `DEVICE_005` unknown id, or one on a network the caller does not
administer (403). Both report the same code deliberately: telling them apart
would let a caller probe which ids exist on networks they cannot see.

---

## Alerts

### POST /alerts/send

```json
{ "device_ids": ["uuid-1", "uuid-2"] }
```

An empty `device_ids` targets every device on the sender's network. At most
100 ids (`MAX_ALERT_TARGETS`); more is `422`. The web dashboard applies the
same cap before sending (`web/src/utils/constants.ts`, paired with the backend
schema), so a larger selection is refused in the dialog, not by the server.

Returns `200`:

```json
{
  "alert_id": "uuid",
  "status": "SENT",
  "delivery_status": [
    { "device_id": "uuid-1", "device_name": "Samsung S24", "status": "SENT", "error_code": null },
    { "device_id": "uuid-2", "device_name": "iPad", "status": "FAILED", "error_code": "ALERT_004" },
    { "device_id": "uuid-3", "device_name": "Pixel", "status": "SUPPRESSED", "error_code": "ALERT_006" }
  ]
}
```

Status is reported per device, so one failed push does not fail the others.
Each line is the stored delivery row, so it always matches the history. A
device's `status` is `SENT` (the provider accepted the push), `RECEIVED` (the
phone acknowledged before the provider answered), `FAILED` (`error_code` says
why) or `SUPPRESSED` (its owner turned notifications off, `ALERT_006`; nothing
was sent, and that is not a failure). The overall `status` is `RECEIVED` once
any target acknowledged, else `SENT` when any push was accepted, else `FAILED`;
a partial delivery is `SENT` with the failures listed per device. When every
target was suppressed the message says notifications are off rather than
"could not be delivered".

A target deleted while its push was in flight takes its delivery row with it,
so it is **left out** of `delivery_status`, which can therefore be shorter than
the target list (or empty), and the overall `status` is settled from the rows
that remain. It is still listed in the alert's `target_devices`.

Likewise, an alert deleted while its pushes were in flight -- its sender's
account deletion cascades to the alert and every delivery row -- leaves nothing
to report: the send still answers `200` with overall `status` `FAILED` and an
empty `delivery_status`, not a `500`.

**Receipts (FEAT-004).** The alert, and one `PENDING` delivery per target, are
written before any push, so every push carries `alert_id` and the target's
`device_id` in its data (beside `type`, `title`, `body` and the style flags).
The app acknowledges with `POST /alerts/{alert_id}/received`, below, which
moves the delivery to `RECEIVED` and the alert's overall status to `RECEIVED`.
Should the API die between writing those rows and recording the outcomes, its
periodic pass fails any delivery still `PENDING` past its alert's stale cutoff
with `PUSH_001`, and the alert with it unless another target was reached. The
cutoff is twice that alert's own worst-case send time, `ceil(targets / 10)`
waves of up to 36 s, so 72 s a wave (`ALERT_DELIVERY_STALE_SECONDS_PER_WAVE`);
never less than `ALERT_DELIVERY_STALE_SECONDS` (twelve minutes): a whole-network
send has no target cap, and one still in flight is never overtaken. The pass
skips any row a send has locked to record its outcome, and both lock deliveries
in key order, so they cannot deadlock.

An empty `device_ids` targets every device `GET /devices/list` shows the
caller, **guests included**.

Authorization runs three checks before anything is sent — all targets share one
network, the sender is that network's admin **or a member of it** (decision
D12), and no target has left that network. Any failure aborts the whole
request; there is no partial delivery.

Note that targets need not be *owned* by the sender: guest devices belong to no
account at all, and alerting them is the point of guest access. Shared network
membership is the boundary, not ownership — and since only an invite makes a
member (D1), membership is admitted by the admin. An account is still required
of the **sender**, which is what makes guest sending impossible rather than
merely hidden — a guest holds only a device token and cannot authenticate here.

Errors: `ALERT_001` targets on different networks (400) · `ALERT_002` no
targets available (400) · `ALERT_003` permission denied (403) · `ALERT_004`
push delivery failed (per device, inside a 200) · `PUSH_001` the server has no
credentials for that device's push provider (per device, inside a 200; not
retried, and the device keeps its push token) · `ALERT_005` a guest attempted
to send (403).

`ALERT_005` is what a guest gets for presenting its `device_token` here. That is
a valid credential which simply may not do this, so it is reported as its own
code rather than as `AUTH_003` — `AUTH_002`/`AUTH_003` tell the client to end the
session and show the login screen, which is the wrong response to "you are a
guest".

Naming an `UNKNOWN` device explicitly is `ALERT_002` and sends nothing at all.
An empty `device_ids` instead targets every device still attached to the
network, since the caller named nobody in particular.

`OFFLINE` is **not** a bar to being alerted. It means only that the device has
not heartbeated recently, which every phone stops doing within ninety seconds
of being put down, while FCM and APNs deliver to a phone that is asleep or
locked. `UNKNOWN` is the bar, and it is a different claim: the device answered
from a *different* WiFi MAC, so the proximity guarantee no longer covers it.

### POST /alerts/{alert_id}/received

Called by the app when an alert push arrives, in every app state (foreground,
background, killed). The body is the `device_id` the push carried:

```json
{ "device_id": "uuid" }
```

Authorised by **that device's own device token** (a guest) or **its owner's
user token**, and limited to 60 a minute per address (`RATE_001`, see Rate
limits). Returns `200`:

```json
{ "alert_id": "uuid", "device_id": "uuid", "recorded": true }
```

Only a `PENDING` or `SENT` delivery becomes `RECEIVED` (a phone may answer
before the provider does; the later provider answer does not undo it).
Idempotent: a repeat answers `200` with `recorded: false` and changes nothing.

Errors: `AUTH_002`/`AUTH_003` token expired, invalid or its session ended
(401) · `ALERT_007` no such alert for this device, **or** the caller does not
speak for the device (404; one answer for both, so IDs cannot be probed, and
never an `AUTH_*` code, so a stray receipt never signs the app out) ·
`ALERT_008` the push to this device failed or was suppressed, so it cannot
have been received (409).

### GET /alerts/logs

Query: `page`, `limit`. Returns the caller's alert history, newest first. Each
entry has `alert_id`, `target_devices`, `status` (`SENT`, `RECEIVED` or
`FAILED`), `created_at` and `deliveries`: one
`{device_id, status, error_code, received_at}` per target, `status` being
`PENDING`, `SENT`, `RECEIVED`, `FAILED` or `SUPPRESSED` (FEAT-005). Alerts sent
before per-target records existed have an empty `deliveries`; a removed
device's delivery goes with it, while `target_devices` keeps its ID.

Alert history is kept 90 days (`ALERT_LOG_RETENTION_DAYS`); older rows are
deleted by the API's periodic pass, at most once an hour
(`ALERT_LOG_PRUNE_INTERVAL_SECONDS`), so neither log endpoint returns them.

### GET /alerts/logs/device/{device_id}

Query: `page`, `limit`. Returns the alerts that targeted one device, newest
first. Scoped by network membership (D12) rather than ownership, so anyone in
the network can read a guest device's history — a guest has no owner — and to the device's
current network, so alerts sent on a network it has since left are not shown.
Entries carry `deliveries` as above, so the device's own outcome is the entry
whose `device_id` is this device, not the alert's overall `status`.

Errors: `DEVICE_001` not found · `AUTH_004` device on another network.

---

## Networks

Invites are how anyone joins a network they do not administer. A code is
10 symbols shown as `ABCDE-FGHJK`, single-use, valid for 30 minutes, and stored
only as a keyed hash; at most 10 are open per network. The admin can list and
remove members, and a member can leave. Every endpoint here needs a user
token; a guest device token gets `AUTH_003`.

### GET /networks/current

The network the caller's device list shows (FEAT-009): the oldest one they
administer, else the newest one they were invited into — the same network as
`GET /devices/list`. Any admin or member may read it.

```json
{
  "wifi_id": "uuid",
  "name": "Upstairs",
  "ssid": "Home-WiFi",
  "bssids": ["00:1A:2B:3C:4D:5E", "00:1A:2B:3C:4D:5F"],
  "is_admin": true,
  "member_count": 2,
  "created_at": "2026-12-13T10:00:00.000000+00:00"
}
```

`name` is the admin's own name for the network, `null` until they give one
(clients show `ssid` then); `ssid` is the WiFi name the phones report, `null`
until one has; `bssids` is every radio of the network, sorted; `member_count`
counts invited members, not the admin. Errors: `NETWORK_002` the caller
neither administers nor belongs to a network (404).

### PATCH /networks/current

```json
{ "name": "Upstairs" }
```

Names the caller's network; admin only. `name` is trimmed and must then be 1 to
64 characters. The SSID is never changed — new radios of the network are still
recognised by it. Returns the same body as `GET`. Errors: `VAL_001` no `name`,
`VAL_002` empty or longer than 64 once trimmed (422, `field: "name"`) ·
`NETWORK_003` the caller is a member, not the admin (403) · `NETWORK_002` no
network (404).

### POST /networks/invites

Issues an invite to the caller's network (the same one `GET /devices/list`
shows). **201**:

```json
{ "invite_id": "uuid", "code": "ABCDE-FGHJK", "network_name": "Home-WiFi",
  "expires_at": "…", "created_at": "…" }
```

The code is returned only here. `network_name` is the network's label: the
admin's name for it, else its SSID. Errors: `INVITE_003` the caller administers no
network (404) · `INVITE_004` too many open invites (409).

### GET /networks/invites

The open invites on the caller's network, newest first, as
`{invite_id, expires_at, created_at}` — never the code. Empty when the caller
has no network.

### DELETE /networks/invites/{invite_id}

Revokes an open invite. Errors: `INVITE_005` no open invite with that ID on a
network the caller administers (404).

### POST /networks/join

```json
{ "code": "ABCDE-FGHJK" }
```

Redeems an invite as the signed-in user, who becomes a member. This is what
the web dashboard's Join does, since the web has no phone of its own. The
user's devices in networks registration made for them automatically move into
the joined network now (reading `UNKNOWN` until they heartbeat from one of its
BSSIDs), and each such network left with no devices and no members is deleted.
A network the user created with `new_network` is left alone. Membership then
persists: re-registration keeps the devices there, and any new phone the user
signs in to joins it. Returns `{wifi_id, network_name}`, `network_name` being
the network's label (the admin's name for it, else its SSID). Case, spaces and dashes
in the code are ignored. Errors: `INVITE_001` unknown, expired, revoked or used
(403, `field: "invite_code"`).

### GET /networks/members

The members of the caller's network (the one `GET /devices/list` shows), oldest
first. Empty when the caller administers none.

```json
[{ "user_id": "uuid", "email": "kid@example.com", "joined_at": "…", "device_count": 2 }]
```

### DELETE /networks/members/{user_id}

Removes a member from the caller's network, with all their devices on it. They
need a new invite to come back. The removed member's own dashboards receive
`device_removed` too (BE-027), though they are no longer in the network's
audience. Returns `{"devices_removed": 2}`. Errors:
`NETWORK_001` that user is not a member of the caller's network (404; also what
a member or another network's admin gets).

### GET /networks/memberships

The networks the caller was invited into, newest first, as
`{wifi_id, network_name, joined_at}`. `network_name` is each network's label:
its admin's name for it, else its SSID.

### DELETE /networks/memberships/{wifi_id}

Leaves a network the caller was invited into; their devices on it are removed.
The app then registers the phone again, which puts it in the user's next home
network or, if they have none, a new one of their own. Returns
`{"devices_removed": 1}`. Errors: `NETWORK_001` the caller is not a member of
that network (404; an admin cannot leave their own network).

---

## WebSocket

```
ws://localhost:8000/ws/status        (wss:// in production)
```

Send the access token as the first frame, within 5 seconds of connecting — the
handshake cannot carry an `Authorization` header. A socket that sends none in
time, or one whose session has ended, is closed with code 1008; at most 100
sockets may be waiting for their token at once, and past that a handshake is
refused (SEC-015). Fetch a fresh access token before each (re)connect.

A socket belongs to the session that opened it. It is closed with 1008 when that
session ends through the API (sign-out, sign-out everywhere, password change or
reset, account deletion), and a periodic check every 30 seconds closes any
whose session has ended otherwise or expired. One session holds at most 10
authenticated sockets (`WS_MAX_SOCKETS_PER_SESSION`, BE-030): an 11th is
accepted and the session's **oldest** socket is closed with **4001**
(`WS_SUPERSEDED`, an application close code) — the newest is the one someone
is looking at, and an old one may be a half-open connection of a phone that
left the WiFi.

| Close code | Meaning | Client action |
|---|---|---|
| 1008 | No token in time, a refused token, or the session ended | Fetch a fresh token, then reconnect (or sign out if refresh is refused) |
| 1013 | The client read too slowly and was dropped | Reconnect with backoff |
| 4001 | Superseded: a newer socket of the same session took this slot | **Do not reconnect.** A reconnect would evict the newest socket in turn, and two tabs of one session would close each other in a loop |

Every frame has the same shape:

```json
{ "type": "device_status", "device_id": "uuid", "status": "ONLINE", "battery": 85, "timestamp": "2026-08-30T14:30:45.123Z" }
```

| `type` | Sent when | Client action |
|---|---|---|
| `subscribed` | The token was accepted | Refetch the list (it may have changed since the last fetch) |
| `device_status` | A heartbeat, or the server's offline sweep noticing a device went quiet | Patch that device; refetch if it is not listed or is `UNKNOWN` |
| `device_added` | A registration, or a member joining with their phones | Refetch the list |
| `device_removed` | A removal, a member removed or leaving, a phone moving to another network or replaced by a new registration | Refetch the list |

`status` is the effective status; `null` fields mean "unchanged" (and
`device_id` is `null` when a frame is about no single device). Frames go to the
network's admin and every member (D12), resolved when the frame is sent. A
member removed by the admin, the owner of a removed device, and a member
leaving (on their other dashboards) also receive that `device_removed`,
although they are no longer in the audience (BE-027).

The socket drops routinely when a phone sleeps or changes network. Reconnect
with exponential backoff — on any close but 4001; this is normal operation, not
an error to show the user.

---

## Error codes

| Code | Meaning | Client action |
|---|---|---|
| `AUTH_001` | Invalid credentials | Show message (on the field when one is named) |
| `AUTH_002` | Access token or session expired | Refresh once and replay; if the refresh is refused, clear session, go to login |
| `AUTH_003` | Token invalid, or its session ended | Clear session, go to login — unless the error names a `field` (a stale reset link) |
| `AUTH_004` | Unauthorized (a valid session lacks permission) | Banner |
| `DEVICE_001` | Device not found | Banner |
| `DEVICE_002` | Device offline | Banner |
| `DEVICE_003` | Invalid device type | Banner |
| `DEVICE_004` | Device already registered | Banner |
| `DEVICE_005` | Not this network's admin | Banner |
| `ALERT_001` | Different WiFi networks | Banner |
| `ALERT_002` | No target devices | Banner |
| `ALERT_003` | Permission denied | Banner |
| `ALERT_004` | Push notification failed | Banner |
| `ALERT_005` | Guest cannot send alerts | Banner |
| `ALERT_006` | Notifications are off on the target device (per device in `POST /alerts/send`) | Show beside the device; not a failure |
| `ALERT_007` | Alert not found for this device (receipt) | None; the app ignores it |
| `ALERT_008` | Alert was not delivered to this device (receipt) | None; the app ignores it |
| `INVITE_001` | Invite code invalid, expired, revoked or used | Show under the code field |
| `INVITE_002` | Joining needs an invite code | Show under the code field |
| `INVITE_003` | No network to invite to | Banner |
| `INVITE_004` | Too many open invites | Banner |
| `INVITE_005` | Invite not found | Banner |
| `NETWORK_001` | Not a member of this network | Banner |
| `NETWORK_002` | The caller neither administers nor belongs to a network | Show the "no network yet" state |
| `NETWORK_003` | Only the network's admin can change it | Banner |
| `VAL_001` | Missing required field | Highlight field |
| `VAL_002` | Invalid field format | Highlight field |
| `VAL_003` | Invalid email format | Highlight field |
| `VAL_004` | Password too weak | Highlight field |
| `VAL_005` | Current terms not accepted | Highlight the terms checkbox |
| `VAL_006` | Email already registered | Highlight field |
| `RATE_001` | Too many attempts; see `Retry-After` | Banner |
| `DB_001` | Database error | Banner |
| `PUSH_001` | Push service unavailable | Banner |
| `SYS_001` | Internal error | Banner |

Codes are part of the public contract. They are never renumbered; new codes are
appended.

---

## Health

`GET /health` (and `HEAD /health`) returns `{"status": "ok"}`. No auth
required. Used by the load balancer, the Docker healthcheck and uptime
monitors. It is the one route outside the response envelope, so probes can
match a fixed body, and it does not name the environment (DEP-013). It is
liveness only: it does not touch the database.

`GET /health/ready` (and `HEAD`) is the readiness probe (DEP-013): it runs
`SELECT 1` and checks that the schema's Alembic revision is the newest
migration this build ships with. `200 {"status": "ready"}`, else
`503 {"status": "not_ready", "checks": {"database": "ok"|"failed", "schema": "ok"|"failed"}}`.
It answers within 3 seconds (`READINESS_TIMEOUT_SECONDS`): a database that has
not answered by then counts as `"database": "failed"`. It is limited to 120
requests a minute per address (`READINESS_IP_LIMIT`); past that it answers
`429 RATE_001` in the standard envelope with `Retry-After`.
No auth, outside the envelope like `/health`. Use it for the deploy smoke test
and monitoring; keep the container healthcheck on `/health`, so a database
outage does not make Docker restart a healthy API.
