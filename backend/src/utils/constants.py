"""Application-wide constants; per-deployment settings live in ``src.config``."""

from enum import Enum
from typing import Final

# ---------------------------------------------------------------------------
# Pagination
# ---------------------------------------------------------------------------
DEFAULT_PAGE_SIZE: Final[int] = 20
MAX_PAGE_SIZE: Final[int] = 100
MIN_PAGE_NUMBER: Final[int] = 1
DESCENDING_SORT_PREFIX: Final[str] = "-"

# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------
JWT_EXPIRATION_DAYS: Final[int] = 30
BCRYPT_ROUNDS: Final[int] = 12
MIN_PASSWORD_LENGTH: Final[int] = 8
MAX_PASSWORD_LENGTH: Final[int] = 128
AUTH_SCHEME: Final[str] = "Bearer"

# ---------------------------------------------------------------------------
# Guest devices: a device-scoped token authorises only the guest's own heartbeat.
# ---------------------------------------------------------------------------
GUEST_TOKEN_EXPIRE_DAYS: Final[int] = 30
PASSWORD_RESET_EXPIRE_MINUTES: Final[int] = 60
PASSWORD_RESET_TOKEN_BYTES: Final[int] = 32
GUEST_DEVICE_NAME_FALLBACK: Final[str] = "Unknown device"

# ---------------------------------------------------------------------------
# Device heartbeat: offline after roughly three missed heartbeats.
# ---------------------------------------------------------------------------
HEARTBEAT_INTERVAL_SECONDS: Final[int] = 30
HEARTBEAT_GRACE_MULTIPLIER: Final[int] = 3
OFFLINE_THRESHOLD_SECONDS: Final[int] = HEARTBEAT_INTERVAL_SECONDS * HEARTBEAT_GRACE_MULTIPLIER
MIN_BATTERY_LEVEL: Final[int] = 0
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

# ---------------------------------------------------------------------------
# Push notifications
# ---------------------------------------------------------------------------
PUSH_MAX_RETRIES: Final[int] = 3
PUSH_RETRY_BACKOFF_SECONDS: Final[int] = 2
PUSH_TIMEOUT_SECONDS: Final[int] = 10
PUSH_MAX_CONCURRENT_SENDS: Final[int] = 10
ALERT_NOTIFICATION_TITLE: Final[str] = "BeepMyDevice"
ALERT_NOTIFICATION_BODY: Final[str] = "Someone is looking for this device!"

# Must match the channel ids created in MainApplication.kt; an undeclared id falls back
# to a silent channel. A wire contract: append, never rename.
ANDROID_CHANNEL_ALERT: Final[str] = "beepmydevice.alerts.v1"
ANDROID_CHANNEL_ALERT_SILENT_OVERRIDE: Final[str] = "beepmydevice.alerts.critical.v1"

# Base name of res/raw/alert.wav: no path, no extension.
ALERT_SOUND_RESOURCE: Final[str] = "alert"

# Wait/buzz in ms. Must match AlertChannels.kt and ALERT_VIBRATION_PATTERN in the app.
ALERT_VIBRATION_PATTERN_MS: Final[list[int]] = [0, 500, 200, 500, 200, 500]

# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------
# Bound on the wait for the auth frame, so a silent client cannot hold a socket open.
WS_AUTH_TIMEOUT_SECONDS: Final[int] = 10

# ---------------------------------------------------------------------------
# HTTP headers
# ---------------------------------------------------------------------------
CORRELATION_ID_HEADER: Final[str] = "X-Correlation-ID"
AUTHORIZATION_HEADER: Final[str] = "Authorization"

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
SLOW_REQUEST_THRESHOLD_MS: Final[int] = 1000
LOG_FORMAT: Final[
    str
] = "[%(asctime)s] [%(levelname)s] [%(correlation_id)s] [%(service)s] %(message)s"
LOG_DATE_FORMAT: Final[str] = "%Y-%m-%dT%H:%M:%S"
NO_CORRELATION_ID: Final[str] = "no-correlation-id"


# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------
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


class AlertStatus(str, Enum):
    """Delivery state of an alert."""

    SENT = "SENT"
    RECEIVED = "RECEIVED"
    FAILED = "FAILED"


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

    # Network membership
    MEMBER_NOT_FOUND = "NETWORK_001"

    # Alert
    DIFFERENT_WIFI_NETWORKS = "ALERT_001"
    NO_TARGET_DEVICES = "ALERT_002"
    PERMISSION_DENIED = "ALERT_003"
    PUSH_NOTIFICATION_FAILED = "ALERT_004"
    GUEST_CANNOT_SEND = "ALERT_005"

    # Validation
    MISSING_REQUIRED_FIELD = "VAL_001"
    INVALID_FIELD_FORMAT = "VAL_002"
    INVALID_EMAIL_FORMAT = "VAL_003"
    PASSWORD_TOO_WEAK = "VAL_004"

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
    ErrorCode.DIFFERENT_WIFI_NETWORKS: "All devices must be on the same WiFi network",
    ErrorCode.NO_TARGET_DEVICES: "No devices available to alert",
    ErrorCode.PERMISSION_DENIED: "You do not have permission to alert this device",
    ErrorCode.PUSH_NOTIFICATION_FAILED: "Could not deliver the alert",
    ErrorCode.GUEST_CANNOT_SEND: (
        "Guest devices can receive alerts but cannot send them. "
        "Sign in as the network owner to send alerts."
    ),
    ErrorCode.MISSING_REQUIRED_FIELD: "This field is required",
    ErrorCode.INVALID_FIELD_FORMAT: "This field has an invalid format",
    ErrorCode.INVALID_EMAIL_FORMAT: "Please enter a valid email address",
    ErrorCode.PASSWORD_TOO_WEAK: (f"Password must be at least {MIN_PASSWORD_LENGTH} characters"),
    ErrorCode.DATABASE_ERROR: "A database error occurred",
    ErrorCode.PUSH_SERVICE_UNAVAILABLE: "Push notification service is unavailable",
    ErrorCode.INTERNAL_ERROR: "An unexpected error occurred",
}


# ---------------------------------------------------------------------------
# WiFi discovery
# ---------------------------------------------------------------------------
# Upper bound on a client-written scan body; more than a /24 is not a home network.
MAX_DISCOVERED_PER_SCAN: Final[int] = 512

# Observations older than this are dropped when a scan arrives.
DISCOVERY_RETENTION_HOURS: Final[int] = 24


class DiscoverySource(str, Enum):
    """How a device was seen: MDNS names are self-reported; SWEEP means only that it answered."""

    MDNS = "MDNS"
    SWEEP = "SWEEP"
