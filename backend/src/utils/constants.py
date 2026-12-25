"""Application-wide constants; per-deployment settings live in ``src.config``."""

from enum import Enum
from typing import Final, NamedTuple

# ---------------------------------------------------------------------------
# Pagination
# ---------------------------------------------------------------------------
DEFAULT_PAGE_SIZE: Final[int] = 20
MAX_PAGE_SIZE: Final[int] = 100
MIN_PAGE_NUMBER: Final[int] = 1
DESCENDING_SORT_PREFIX: Final[str] = "-"

# ---------------------------------------------------------------------------
# Column widths (QUAL-013): each used by the model and by the schema that
# bounds the same field, so the two cannot drift. Changing one needs a migration.
# ---------------------------------------------------------------------------
DEVICE_NAME_MAX_LENGTH: Final[int] = 255
OS_VERSION_MAX_LENGTH: Final[int] = 50
INSTALL_ID_MAX_LENGTH: Final[int] = 255
# Stored enum values (device type and status, alert status).
ENUM_COLUMN_LENGTH: Final[int] = 50
# BSSID columns; wider than "AA:BB:CC:DD:EE:FF" for historical reasons.
MAC_COLUMN_LENGTH: Final[int] = 255
SSID_MAX_LENGTH: Final[int] = 255
EMAIL_MAX_LENGTH: Final[int] = 255
PASSWORD_HASH_MAX_LENGTH: Final[int] = 255
# The longest textual IPv6 address.
IP_ADDRESS_MAX_LENGTH: Final[int] = 45
DISCOVERY_SOURCE_LENGTH: Final[int] = 20

# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------
BCRYPT_ROUNDS: Final[int] = 12
MIN_PASSWORD_LENGTH: Final[int] = 8
MAX_PASSWORD_LENGTH: Final[int] = 128
AUTH_SCHEME: Final[str] = "Bearer"
MSG_ACCOUNT_DELETED: Final[str] = "Account deleted"
MSG_PASSWORD_INCORRECT: Final[str] = "Password is incorrect"
MSG_CURRENT_PASSWORD_INCORRECT: Final[str] = "Current password is incorrect"
MSG_REGISTERED: Final[str] = "Registration successful"
MSG_LOGGED_IN: Final[str] = "Login successful"
MSG_SESSION_REFRESHED: Final[str] = "Session refreshed"
MSG_LOGGED_OUT_EVERYWHERE: Final[str] = "Signed out on every device"
MSG_PASSWORD_CHANGED: Final[str] = "Password changed"
MSG_PASSWORD_RESET: Final[str] = "Password reset"
MSG_RESET_LINK_SENT: Final[str] = "If that address has an account, a reset link is on its way"
MSG_RESET_LINK_INVALID: Final[str] = "This reset link is not valid"
MSG_RESET_LINK_EXPIRED: Final[str] = "This reset link has expired"
MSG_EMAIL_TAKEN: Final[str] = "That email address is already registered"
MSG_PREFERENCES_RETRIEVED: Final[str] = "Preferences retrieved"
MSG_PREFERENCES_UPDATED: Final[str] = "Preferences updated"
MSG_PROFILE_RETRIEVED: Final[str] = "Profile retrieved"
MSG_PROFILE_UPDATED: Final[str] = "Profile updated"
# Longest shutdown waits for reset emails still being sent (SEC-007); within
# the container's stop grace period (backend/docker/docker-compose.yml).
DETACHED_WORK_DRAIN_SECONDS: Final[int] = 10
# Longest /health/ready waits for the database before answering not ready, so
# a hung connection cannot hold the probe -- or a pile of probes -- open.
READINESS_TIMEOUT_SECONDS: Final[float] = 3.0

# ---------------------------------------------------------------------------
# Sessions (SEC-004, FEAT-003, D5). A sign-in opens one row in auth_sessions.
# The access token is a short-lived JWT naming that row; every request checks
# the row still exists, so deleting it revokes at once and survives restarts.
# The refresh token "<session_id>.<secret>" rotates on every use; presenting a
# superseded secret ends the session (reuse detection), except the one just
# superseded, within REFRESH_REUSE_GRACE_SECONDS.
# ---------------------------------------------------------------------------
ACCESS_TOKEN_EXPIRE_MINUTES: Final[int] = 15
# Idle lifetime of a session: each refresh pushes it out again. D5 cut 30 to 7.
REFRESH_TOKEN_EXPIRE_DAYS: Final[int] = 7
# A refresh token presented again this soon after its rotation is a retry whose
# response was lost (a timeout on a flaky mobile network): it is answered with
# the pair that rotation issued, not treated as theft (FEAT-003). Longer than a
# client timeout plus a retry, short against an access token's lifetime.
REFRESH_REUSE_GRACE_SECONDS: Final[int] = 60
# Label of the subkey derived once from SECRET_KEY for the refresh-secret
# derivations below, so SECRET_KEY itself keys only JWT signatures.
REFRESH_KDF_LABEL: Final[bytes] = b"bmd-refresh-kdf"
# Domain separation for the values derived from a refresh secret.
REFRESH_SECRET_PURPOSE: Final[bytes] = b"bmd-refresh-rotation:"
ACCESS_TOKEN_ID_PURPOSE: Final[bytes] = b"bmd-access-jti:"
REFRESH_TOKEN_BYTES: Final[int] = 32
REFRESH_TOKEN_SEPARATOR: Final[str] = "."
# A UUID, the separator and a 43-character secret, with room to spare.
REFRESH_TOKEN_MAX_LENGTH: Final[int] = 128
USER_TOKEN_TYPE: Final[str] = "user"
# The type claim of a guest's device token, which only its heartbeat accepts.
DEVICE_TOKEN_TYPE: Final[str] = "device"
# SHA-256 hex, the stored form of reset and refresh secrets.
TOKEN_HASH_LENGTH: Final[int] = 64

# ---------------------------------------------------------------------------
# Terms of Service and Privacy Policy (D11). Must match "version" in
# web/legal/documents.json, the single source of the legal text;
# tests/test_terms.py fails if the two drift.
# ---------------------------------------------------------------------------
TERMS_VERSION: Final[str] = "2026-12-25"
TERMS_VERSION_MAX_LENGTH: Final[int] = 32
DISPLAY_NAME_MAX_LENGTH: Final[int] = 80
MSG_TERMS_ACCEPTED: Final[str] = "Terms accepted"
MSG_LOGGED_OUT: Final[str] = "Logged out"

# ---------------------------------------------------------------------------
# Guest devices: a device-scoped token authorises only the guest's own heartbeat.
# ---------------------------------------------------------------------------
GUEST_TOKEN_EXPIRE_DAYS: Final[int] = 30
PASSWORD_RESET_EXPIRE_MINUTES: Final[int] = 60
PASSWORD_RESET_TOKEN_BYTES: Final[int] = 32
# The 43-character secret with room to spare; anything longer is not a token.
PASSWORD_RESET_TOKEN_MAX_LENGTH: Final[int] = 128
GUEST_DEVICE_NAME_FALLBACK: Final[str] = "Unknown device"

# Success messages of the /devices endpoints (QUAL-003).
MSG_DEVICE_REGISTERED: Final[str] = "Device registered"
MSG_DEVICES_RETRIEVED: Final[str] = "Devices retrieved"
MSG_NO_DEVICES: Final[str] = "No devices found"
MSG_DEVICE_RETRIEVED: Final[str] = "Device retrieved"
MSG_DEVICE_REMOVED: Final[str] = "Device removed"
MSG_HEARTBEAT_RECORDED: Final[str] = "Heartbeat recorded"
MSG_SCAN_RECORDED: Final[str] = "Scan recorded"
MSG_DISCOVERED_RETRIEVED: Final[str] = "Discovered devices retrieved"
MSG_NO_DISCOVERED: Final[str] = "No devices discovered"
MSG_DISCOVERED_IGNORED: Final[str] = "Discovered device ignored"
# Refusals the device and discovery services raise, which reach the client.
MSG_NOT_SCAN_NETWORK_ADMIN: Final[str] = "You do not administer this WiFi network"
MSG_NO_SUCH_DISCOVERED: Final[str] = "No such discovered device"

# ---------------------------------------------------------------------------
# Device heartbeat: offline after roughly three missed heartbeats.
# ---------------------------------------------------------------------------
HEARTBEAT_INTERVAL_SECONDS: Final[int] = 30
HEARTBEAT_GRACE_MULTIPLIER: Final[int] = 3
OFFLINE_THRESHOLD_SECONDS: Final[int] = HEARTBEAT_INTERVAL_SECONDS * HEARTBEAT_GRACE_MULTIPLIER
MIN_BATTERY_LEVEL: Final[int] = 0

# ---------------------------------------------------------------------------
# Device identity (B2): one row per install. Registrations of one install or
# push token are serialised on a transaction advisory lock keyed by these.
# ---------------------------------------------------------------------------
DEVICE_LOCK_INSTALL_PREFIX: Final[str] = "device-install:"
DEVICE_LOCK_PUSH_PREFIX: Final[str] = "device-push:"
# Seed of hashtextextended(), which turns a lock key into a bigint.
DEVICE_LOCK_HASH_SEED: Final[int] = 0
# A same-name, same-platform row of the account is taken for this phone's old
# install only after this long without a heartbeat (BE-026). Days, never minutes:
# a phone that is merely asleep or put down must stay listed and alertable.
DEVICE_RETIRE_AFTER_DAYS: Final[int] = 30
MAX_BATTERY_LEVEL: Final[int] = 100

# ---------------------------------------------------------------------------
# WiFi identity: placeholders a platform reports when it hides the real value.
# Accepting one would put every such phone in one shared network.
# ---------------------------------------------------------------------------
PLACEHOLDER_MACS: Final[frozenset[str]] = frozenset(
    {"00:00:00:00:00:00", "02:00:00:00:00:00", "FF:FF:FF:FF:FF:FF"}
)
PLACEHOLDER_SSIDS: Final[frozenset[str]] = frozenset({"<unknown ssid>"})

# Bound on the BSSIDs one network may hold (bands plus mesh nodes); a member's
# phone can add one by roaming, so the number must not be open-ended.
MAX_BSSIDS_PER_NETWORK: Final[int] = 16

# ---------------------------------------------------------------------------
# Network invites: joining a network you do not administer needs one.
# Shared with the frontends (INVITE_CODE_LENGTH, the alphabet).
# ---------------------------------------------------------------------------
INVITE_EXPIRE_MINUTES: Final[int] = 30
MAX_ACTIVE_INVITES_PER_NETWORK: Final[int] = 10
# 10 symbols from 30 is about 49 bits: out of reach online within the lifetime.
INVITE_CODE_LENGTH: Final[int] = 10
INVITE_CODE_GROUP_SIZE: Final[int] = 5
# No 0/O, 1/I/L or U, so a code read aloud or off a screen survives the trip.
INVITE_CODE_ALPHABET: Final[str] = "ABCDEFGHJKMNPQRSTVWXYZ23456789"
INVITE_CODE_SEPARATOR: Final[str] = "-"
# Typed codes may carry spaces and dashes; anything longer is not a code.
INVITE_CODE_INPUT_MAX_LENGTH: Final[int] = 32
# Success messages of the /networks endpoints.
MSG_INVITE_CREATED: Final[str] = "Invite created"
MSG_INVITES_RETRIEVED: Final[str] = "Invites retrieved"
MSG_INVITE_REVOKED: Final[str] = "Invite revoked"
MSG_NETWORK_JOINED: Final[str] = "Joined network"
MSG_MEMBERS_RETRIEVED: Final[str] = "Members retrieved"
MSG_MEMBER_REMOVED: Final[str] = "Member removed"
MSG_MEMBERSHIPS_RETRIEVED: Final[str] = "Memberships retrieved"
MSG_NETWORK_LEFT: Final[str] = "Left network"
# Service-side refusals (D12): membership, not ownership, is the alert boundary.
MSG_NOT_NETWORK_MEMBER: Final[str] = "You are not a member of this WiFi network"
MSG_NO_NETWORK: Final[str] = "You do not belong to a WiFi network yet"
MSG_NOT_NETWORK_ADMIN_DEVICE: Final[str] = "Only the network admin may manage this device"
# The network record (FEAT-009): GET and PATCH /networks/current.
MSG_NETWORK_RETRIEVED: Final[str] = "Network retrieved"
MSG_NETWORK_RENAMED: Final[str] = "Network renamed"
# The name the admin gives the network, after trimming. Shared with both apps.
NETWORK_NAME_MIN_LENGTH: Final[int] = 1
NETWORK_NAME_MAX_LENGTH: Final[int] = 64


# ---------------------------------------------------------------------------
# Rate limits (SEC-002): at most ``limit`` requests per ``window_seconds`` per
# key. Held in process memory (src.utils.rate_limit), which is correct only
# while the API runs a single worker -- the same constraint as the WebSocket
# registry, lifted by Redis in Phase 2. Per-IP limits rely on the client
# address uvicorn reports; behind a proxy FORWARDED_ALLOW_IPS must name it
# (SEC-019; backend/Dockerfile, docs/DEPLOYMENT.md).
# ---------------------------------------------------------------------------
class RateLimit(NamedTuple):
    """One limit: its name keys the counters, so two limits never share one."""

    name: str
    limit: int
    window_seconds: int


SECONDS_PER_MINUTE: Final[int] = 60
SECONDS_PER_HOUR: Final[int] = 3600
LOGIN_IP_LIMIT: Final[RateLimit] = RateLimit("login-ip", 30, SECONDS_PER_MINUTE)
# Failed sign-ins per account *and* address: password guessing backs off, while
# nobody elsewhere can lock the owner out by failing on purpose.
LOGIN_FAILURE_LIMIT: Final[RateLimit] = RateLimit("login-fail", 5, 15 * SECONDS_PER_MINUTE)
REGISTER_IP_LIMIT: Final[RateLimit] = RateLimit("register-ip", 20, SECONDS_PER_HOUR)
REFRESH_IP_LIMIT: Final[RateLimit] = RateLimit("refresh-ip", 60, SECONDS_PER_MINUTE)
FORGOT_PASSWORD_IP_LIMIT: Final[RateLimit] = RateLimit("forgot-ip", 10, 15 * SECONDS_PER_MINUTE)
# Per address, known or not, so it bounds mail-bombing without telling which exist.
FORGOT_PASSWORD_EMAIL_LIMIT: Final[RateLimit] = RateLimit("forgot-email", 3, SECONDS_PER_HOUR)
RESET_PASSWORD_IP_LIMIT: Final[RateLimit] = RateLimit("reset-ip", 10, 15 * SECONDS_PER_MINUTE)
INVITE_REDEEM_IP_LIMIT: Final[RateLimit] = RateLimit("invite-ip", 10, 15 * SECONDS_PER_MINUTE)
DEVICE_REGISTER_IP_LIMIT: Final[RateLimit] = RateLimit("device-ip", 60, SECONDS_PER_HOUR)
GUEST_REGISTER_IP_LIMIT: Final[RateLimit] = RateLimit("guest-ip", 10, SECONDS_PER_HOUR)
# Per address: a scan runs when the user opens or refreshes the discovery list.
SCAN_IP_LIMIT: Final[RateLimit] = RateLimit("scan-ip", 30, 15 * SECONDS_PER_MINUTE)
# Per device, after authentication: a phone sends two a minute.
HEARTBEAT_DEVICE_LIMIT: Final[RateLimit] = RateLimit("heartbeat", 10, SECONDS_PER_MINUTE)
# Per address, before authentication: a phone sends one receipt per alert it
# rings for, and a household shares one address.
ALERT_RECEIPT_IP_LIMIT: Final[RateLimit] = RateLimit("receipt-ip", 60, SECONDS_PER_MINUTE)
# Per address, unauthenticated: /health/ready queries the database, so it is
# bounded, but generously -- a load balancer or monitor probes every few seconds.
READINESS_IP_LIMIT: Final[RateLimit] = RateLimit("ready-ip", 120, SECONDS_PER_MINUTE)
# Most keys one limit tracks at once (SEC-020). Expired keys leave in order as
# they fall silent; past this, the least recently counted live key is evicted.
# Twelve limits at this cap hold a few tens of MB at worst.
RATE_LIMIT_MAX_KEYS_PER_LIMIT: Final[int] = 50_000
RETRY_AFTER_HEADER: Final[str] = "Retry-After"
# Per-address limits key an IPv6 client on its network of this prefix (SEC-020):
# a home or a server is handed a whole /64, so one attacker holds 2^64 addresses.
IPV6_RATE_LIMIT_PREFIX: Final[int] = 64

# ---------------------------------------------------------------------------
# Push notifications
# ---------------------------------------------------------------------------
PUSH_MAX_RETRIES: Final[int] = 3
PUSH_RETRY_BACKOFF_SECONDS: Final[int] = 2
PUSH_TIMEOUT_SECONDS: Final[int] = 10
PUSH_MAX_CONCURRENT_SENDS: Final[int] = 10
# Longest one target can take (R-016): every attempt times out, plus the
# backoff between attempts (2 s, then 4 s): 3 x 10 + 6 = 36 s. A send is
# ceil(targets / PUSH_MAX_CONCURRENT_SENDS) such waves at worst. The request
# holds no database transaction meanwhile (routes/alerts.py commits first).
PUSH_TARGET_WORST_CASE_SECONDS: Final[int] = PUSH_MAX_RETRIES * PUSH_TIMEOUT_SECONDS + sum(
    PUSH_RETRY_BACKOFF_SECONDS * attempt for attempt in range(1, PUSH_MAX_RETRIES)
)
# The width of devices.push_token.
PUSH_TOKEN_MAX_LENGTH: Final[int] = 500
# How long FCM/APNs keep trying to deliver an alert to a phone that is off or
# out of signal. PUSH_TIMEOUT_SECONDS bounds our request; this bounds the
# provider's queue. Long enough to reach a phone that reconnects within a few
# minutes, short enough that a stale alert does not ring once nobody is looking.
ALERT_PUSH_TTL_SECONDS: Final[int] = 300
ALERT_NOTIFICATION_TITLE: Final[str] = "BeepMyDevice"
# Most devices one POST /alerts/send may name: one full page of the device list.
# An empty list (the whole network) is how a client reaches more.
MAX_ALERT_TARGETS: Final[int] = MAX_PAGE_SIZE
# Longest a send to MAX_ALERT_TARGETS can push for: ceil(100 / 10) waves of
# PUSH_TARGET_WORST_CASE_SECONDS each, 360 s.
ALERT_SEND_WORST_CASE_SECONDS: Final[int] = (
    -(-MAX_ALERT_TARGETS // PUSH_MAX_CONCURRENT_SENDS) * PUSH_TARGET_WORST_CASE_SECONDS
)
# A delivery still PENDING this long after its alert was written belongs to a
# send whose process died between the commit and recording the outcomes; the
# periodic pass marks it FAILED (PUSH_001). The cutoff is per alert, because a
# whole-network send has no target cap: ALERT_DELIVERY_STALE_FACTOR times that
# alert's own worst case, ceil(targets / PUSH_MAX_CONCURRENT_SENDS) waves of
# PUSH_TARGET_WORST_CASE_SECONDS, so a send still in flight is never overtaken
# however large. Never less than ALERT_DELIVERY_STALE_SECONDS (twice the worst
# case of MAX_ALERT_TARGETS, 720 s), well past ALERT_PUSH_TTL_SECONDS, after
# which the push could not ring anyway.
ALERT_DELIVERY_STALE_FACTOR: Final[int] = 2
ALERT_DELIVERY_STALE_SECONDS: Final[int] = (
    ALERT_DELIVERY_STALE_FACTOR * ALERT_SEND_WORST_CASE_SECONDS
)
ALERT_DELIVERY_STALE_SECONDS_PER_WAVE: Final[int] = (
    ALERT_DELIVERY_STALE_FACTOR * PUSH_TARGET_WORST_CASE_SECONDS
)
ALERT_NOTIFICATION_BODY: Final[str] = "Someone is looking for this device!"

# The Android push is data-only: the app posts the ringing notification itself in
# every app state and picks the channel from these style flags (AlertChannels.kt),
# so no channel id, sound or vibration pattern travels in the payload. Key names
# are a wire contract with frontend/src/services/alarm.ts: append, never rename.
ALERT_DATA_TYPE: Final[str] = "alert"
# Appended to the alert payload (FEAT-004): which alert this push is and which
# device it was sent to, so the app can acknowledge it with
# POST /alerts/{alert_id}/received. Mirrored in frontend/src/utils/constants.ts.
ALERT_DATA_ALERT_ID: Final[str] = "alert_id"
ALERT_DATA_DEVICE_ID: Final[str] = "device_id"
MSG_ALERT_RECEIVED: Final[str] = "Alert receipt recorded"
MSG_ALERT_SENT: Final[str] = "Alert sent"
MSG_ALERT_NOT_DELIVERED: Final[str] = "Alert could not be delivered"
MSG_ALERT_HISTORY_RETRIEVED: Final[str] = "Alert history retrieved"
MSG_DEVICE_ALERT_HISTORY_RETRIEVED: Final[str] = "Device alert history retrieved"
# Refusals AlertService raises, which reach the client as the error message.
MSG_ALERT_ACROSS_NETWORKS: Final[str] = "All target devices must be on the same WiFi network"
MSG_NOTHING_REACHABLE: Final[str] = "No devices on this network are currently reachable"
MSG_UNKNOWN_TARGETS: Final[str] = "Unknown device(s): {devices}"
MSG_UNALERTABLE_TARGETS: Final[str] = "Device(s) cannot be alerted: {devices}"

# alert_logs rows older than this are deleted by the periodic pass (R-011).
# The privacy policy states this number ("Alert history: 90 days",
# web/legal/documents.json): change both together, and bump TERMS_VERSION.
ALERT_LOG_RETENTION_DAYS: Final[int] = 90
# At most this often: the pass rides the PERIODIC_TASK_INTERVAL_SECONDS loop,
# and a 90-day window gains nothing from a DELETE every 30 seconds.
ALERT_LOG_PRUNE_INTERVAL_SECONDS: Final[int] = SECONDS_PER_HOUR

# ---------------------------------------------------------------------------
# App versions (PLAY-045). POST /devices/register returns the oldest app
# version the API still serves as ``min_app_version``; an older app prompts the
# user to update. Raise it (MIN_APP_VERSION in the environment, or this
# default) together with a breaking API change, never ahead of the store.
# ---------------------------------------------------------------------------
DEFAULT_MIN_APP_VERSION: Final[str] = "1.0.0"
# MAJOR.MINOR.PATCH, digits only, no leading zeros (semver 2.0.0 core).
SEMVER_CORE_PATTERN: Final[str] = r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"

# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------
# Bound on the wait for the auth frame, so a silent client cannot hold a socket open.
WS_AUTH_TIMEOUT_SECONDS: Final[int] = 5
# Sockets accepted but not yet authenticated, process-wide; past it a handshake is refused.
WS_MAX_PENDING_CONNECTIONS: Final[int] = 100
# Authenticated sockets one session may hold (BE-030): a dashboard tab or an
# app each holds one, so this is generous; past it the session's oldest closes.
WS_MAX_SOCKETS_PER_SESSION: Final[int] = 10
# Application close code (4000-4999 is reserved for applications, RFC 6455
# 7.4.2) for a socket evicted because its own session opened a newer one past
# WS_MAX_SOCKETS_PER_SESSION (BE-030). A client must not reconnect on it: the
# reconnect would evict the newest socket in turn, and two tabs of one session
# would take turns closing each other forever. Mirrored in
# web/src/utils/constants.ts and frontend/src/utils/constants.ts.
WS_SUPERSEDED: Final[int] = 4001
# Bound on one frame to one socket. Sends to a network's dashboards run together
# inside the request that announced the change (a heartbeat, a registration),
# so a client that has not read for this long is closed, not waited for (M9).
WS_SEND_TIMEOUT_SECONDS: Final[int] = 2
# How often the periodic pass looks for devices whose heartbeat went quiet
# (BE-012) and for sockets whose session has ended (SEC-015).
PERIODIC_TASK_INTERVAL_SECONDS: Final[int] = HEARTBEAT_INTERVAL_SECONDS

# ---------------------------------------------------------------------------
# HTTP headers
# ---------------------------------------------------------------------------
CORRELATION_ID_HEADER: Final[str] = "X-Correlation-ID"
AUTHORIZATION_HEADER: Final[str] = "Authorization"

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
SLOW_REQUEST_THRESHOLD_MS: Final[int] = 1000
LOG_FORMAT: Final[str] = (
    "[%(asctime)s] [%(levelname)s] [%(correlation_id)s] [%(service)s] %(message)s"
)
LOG_DATE_FORMAT: Final[str] = "%Y-%m-%dT%H:%M:%S"
NO_CORRELATION_ID: Final[str] = "no-correlation-id"
# Only when LOG_FILE_PATH is set (stdout is the default sink): the file rotates
# at this size and keeps this many old files, so it cannot fill a disk (DEP-008).
LOG_FILE_MAX_BYTES: Final[int] = 10 * 1024 * 1024
LOG_FILE_BACKUP_COUNT: Final[int] = 5
# After a rotation fails (another process holds the file, R-013), how long the
# file keeps growing before the next try.
LOG_ROLLOVER_RETRY_SECONDS: Final[int] = 60

# ---------------------------------------------------------------------------
# Production boot checks (src.config): what ENVIRONMENT=production refuses.
# ---------------------------------------------------------------------------
# 256 bits, the HS256 key size; shorter keys make the JWT signature brute-forceable.
MIN_SECRET_KEY_BYTES: Final[int] = 32
# Debug lines carry request detail (BSSIDs, device names) that production must not keep.
DEBUG_LOG_LEVEL: Final[str] = "DEBUG"
CORS_WILDCARD: Final[str] = "*"
# A production API must not trust a browser origin on the developer's machine.
CORS_FORBIDDEN_HOSTS: Final[frozenset[str]] = frozenset({"localhost", "127.0.0.1", "0.0.0.0"})


# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------
class Environment(str, Enum):
    """Where the API runs. Anything else refuses to start (PLAY-051), so a typo
    such as "prod" cannot skip the production checks or publish /docs."""

    DEVELOPMENT = "development"
    TEST = "test"
    PRODUCTION = "production"


class DeviceType(str, Enum):
    """Platform a registered device runs on."""

    IOS = "ios"
    ANDROID = "android"
    WINDOWS = "windows"
    MACOS = "macos"


class DeviceStatus(str, Enum):
    """Current reachability of a device.

    ``UNKNOWN``: heartbeat from a different WiFi; the device is out of the alert group.
    """

    ONLINE = "ONLINE"
    OFFLINE = "OFFLINE"
    UNKNOWN = "UNKNOWN"


class WsEvent(str, Enum):
    """The ``type`` of a /ws/status frame. Mirrored in both apps' constants.

    ``device_status`` patches one listed device in place; every other type
    tells a dashboard to refetch its list.
    """

    SUBSCRIBED = "subscribed"
    DEVICE_STATUS = "device_status"
    DEVICE_ADDED = "device_added"
    DEVICE_REMOVED = "device_removed"


class AlertStatus(str, Enum):
    """Overall state of an alert, worked out from its deliveries (FEAT-004).

    ``SENT``: a provider accepted the push for at least one target (some may
    have failed; the deliveries say which). ``RECEIVED``: at least one target
    acknowledged it. ``FAILED``: no target was reached, including when every
    target had notifications turned off. Mirrored in both apps' types.
    """

    SENT = "SENT"
    RECEIVED = "RECEIVED"
    FAILED = "FAILED"


class DeliveryStatus(str, Enum):
    """One target's state within an alert (FEAT-004, FEAT-005, BE-015).

    ``PENDING``: written before the push and not yet answered by the provider;
    still PENDING past its alert's stale cutoff (ALERT_DELIVERY_STALE_SECONDS at
    least, more for a large alert), the periodic pass fails it.
    ``SENT``: the provider accepted it. ``RECEIVED``: the device acknowledged
    it. ``FAILED``: the provider could not deliver it. ``SUPPRESSED``: the
    owner turned notifications off, so nothing was sent; not a failure.
    Only PENDING and SENT may become RECEIVED.
    """

    PENDING = "PENDING"
    SENT = "SENT"
    RECEIVED = "RECEIVED"
    FAILED = "FAILED"
    SUPPRESSED = "SUPPRESSED"


class ErrorCode(str, Enum):
    """Error vocabulary; a public contract the clients branch on -- append, never renumber."""

    # Authentication
    INVALID_CREDENTIALS = "AUTH_001"
    TOKEN_EXPIRED = "AUTH_002"
    TOKEN_INVALID = "AUTH_003"
    UNAUTHORIZED = "AUTH_004"

    # Device
    DEVICE_NOT_FOUND = "DEVICE_001"
    DEVICE_OFFLINE = "DEVICE_002"
    INVALID_DEVICE_TYPE = "DEVICE_003"
    DEVICE_ALREADY_REGISTERED = "DEVICE_004"
    UNKNOWN_SCAN_NETWORK = "DEVICE_005"

    # Network invites
    INVITE_INVALID = "INVITE_001"
    INVITE_REQUIRED = "INVITE_002"
    NO_NETWORK_TO_INVITE = "INVITE_003"
    TOO_MANY_INVITES = "INVITE_004"
    INVITE_NOT_FOUND = "INVITE_005"

    # Network membership and record
    MEMBER_NOT_FOUND = "NETWORK_001"
    NO_NETWORK = "NETWORK_002"
    NOT_NETWORK_ADMIN = "NETWORK_003"

    # Alert
    DIFFERENT_WIFI_NETWORKS = "ALERT_001"
    NO_TARGET_DEVICES = "ALERT_002"
    PERMISSION_DENIED = "ALERT_003"
    PUSH_NOTIFICATION_FAILED = "ALERT_004"
    GUEST_CANNOT_SEND = "ALERT_005"
    NOTIFICATIONS_OFF = "ALERT_006"
    ALERT_NOT_FOUND = "ALERT_007"
    ALERT_NOT_DELIVERED = "ALERT_008"

    # Validation
    MISSING_REQUIRED_FIELD = "VAL_001"
    INVALID_FIELD_FORMAT = "VAL_002"
    INVALID_EMAIL_FORMAT = "VAL_003"
    PASSWORD_TOO_WEAK = "VAL_004"
    TERMS_NOT_ACCEPTED = "VAL_005"
    EMAIL_ALREADY_REGISTERED = "VAL_006"

    # Abuse
    TOO_MANY_REQUESTS = "RATE_001"

    # Infrastructure
    DATABASE_ERROR = "DB_001"
    PUSH_SERVICE_UNAVAILABLE = "PUSH_001"
    INTERNAL_ERROR = "SYS_001"


ERROR_MESSAGES: Final[dict[ErrorCode, str]] = {
    ErrorCode.INVALID_CREDENTIALS: "Invalid email or password",
    ErrorCode.TOKEN_EXPIRED: "Your session has expired, please log in again",
    ErrorCode.TOKEN_INVALID: "Invalid authentication token",
    ErrorCode.UNAUTHORIZED: "You are not authorized to perform this action",
    ErrorCode.DEVICE_NOT_FOUND: "Device not found",
    ErrorCode.DEVICE_OFFLINE: "Device is currently offline",
    ErrorCode.INVALID_DEVICE_TYPE: "Unsupported device type",
    ErrorCode.DEVICE_ALREADY_REGISTERED: "This device is already registered",
    ErrorCode.UNKNOWN_SCAN_NETWORK: "You do not administer this WiFi network",
    ErrorCode.INVITE_INVALID: "This invite code is not valid. It may have expired or been used.",
    ErrorCode.INVITE_REQUIRED: ("Joining this network needs an invite code from its owner."),
    ErrorCode.NO_NETWORK_TO_INVITE: "You do not administer a WiFi network yet",
    ErrorCode.TOO_MANY_INVITES: "Too many open invites. Revoke one or wait for it to expire.",
    ErrorCode.INVITE_NOT_FOUND: "Invite not found",
    ErrorCode.MEMBER_NOT_FOUND: "Not a member of this network",
    ErrorCode.NO_NETWORK: MSG_NO_NETWORK,
    ErrorCode.NOT_NETWORK_ADMIN: "Only the network's admin can change it",
    ErrorCode.DIFFERENT_WIFI_NETWORKS: "All devices must be on the same WiFi network",
    ErrorCode.NO_TARGET_DEVICES: "No devices available to alert",
    ErrorCode.PERMISSION_DENIED: "You do not have permission to alert this device",
    ErrorCode.PUSH_NOTIFICATION_FAILED: "Could not deliver the alert",
    ErrorCode.GUEST_CANNOT_SEND: (
        "Guest devices can receive alerts but cannot send them. "
        "Sign in with an account that belongs to this network to send alerts."
    ),
    ErrorCode.NOTIFICATIONS_OFF: "Notifications are turned off on this device",
    ErrorCode.ALERT_NOT_FOUND: "Alert not found",
    ErrorCode.ALERT_NOT_DELIVERED: "This alert was not delivered to this device",
    ErrorCode.MISSING_REQUIRED_FIELD: "This field is required",
    ErrorCode.INVALID_FIELD_FORMAT: "This field has an invalid format",
    ErrorCode.INVALID_EMAIL_FORMAT: "Please enter a valid email address",
    ErrorCode.PASSWORD_TOO_WEAK: (f"Password must be at least {MIN_PASSWORD_LENGTH} characters"),
    ErrorCode.TERMS_NOT_ACCEPTED: (
        "Accept the current Terms of Service and Privacy Policy to continue"
    ),
    ErrorCode.EMAIL_ALREADY_REGISTERED: MSG_EMAIL_TAKEN,
    ErrorCode.TOO_MANY_REQUESTS: "Too many attempts. Wait a moment and try again.",
    ErrorCode.DATABASE_ERROR: "A database error occurred",
    ErrorCode.PUSH_SERVICE_UNAVAILABLE: "Push notification service is unavailable",
    ErrorCode.INTERNAL_ERROR: "An unexpected error occurred",
}


# ---------------------------------------------------------------------------
# WiFi discovery
# ---------------------------------------------------------------------------
# Upper bound on a client-written scan body; more than a /24 is not a home network.
MAX_DISCOVERED_PER_SCAN: Final[int] = 512

# Observations older than this are dropped when a scan arrives and when the list is read.
DISCOVERY_RETENTION_HOURS: Final[int] = 24


class DiscoverySource(str, Enum):
    """How a device was seen: MDNS names are self-reported; SWEEP means only that it answered."""

    MDNS = "MDNS"
    SWEEP = "SWEEP"
