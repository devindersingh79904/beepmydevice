"""Input helpers shared by the Pydantic schemas and the services."""

import re

from src.utils.constants import PLACEHOLDER_MACS, PLACEHOLDER_SSIDS

# Always used with fullmatch: "$" also matches before a trailing newline, so
# .match let "02:00:00:00:00:00\n" through as a network MAC (R-002).
MAC_ADDRESS_PATTERN = re.compile(r"([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}")

# A push token is opaque, but FCM tokens use only letters, digits, '_', ':' and
# '-', and APNs tokens are hex. Nothing else is accepted: a '/', '.' or '%'
# could steer the request path of the APNs call it ends up in (SEC-016).
PUSH_TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_:-]+")
APNS_TOKEN_PATTERN = re.compile(r"[0-9A-Fa-f]+")


def normalize_mac_address(mac_address: str) -> str:
    """Normalise a MAC to uppercase colon-separated form for storage/comparison."""
    return mac_address.replace("-", ":").upper()


def normalize_email(email: str) -> str:
    """The form an address is stored, looked up and rate-limited in (QUAL-014)."""
    return email.strip().lower()


def blank_to_none(value: str | None) -> str | None:
    """An empty or whitespace-only identifier means "none" (DB-003)."""
    if value is None or not value.strip():
        return None
    return value


def validate_push_token(value: str | None) -> str | None:
    """Blank means none (DB-003); anything else must be a well-formed token."""
    token = blank_to_none(value)
    if token is not None and not PUSH_TOKEN_PATTERN.fullmatch(token):
        raise ValueError("must be a push token: letters, digits, '_', ':' or '-' only")
    return token


def is_placeholder_mac(mac_address: str) -> bool:
    """True for a BSSID the platform reports in place of the real one."""
    return normalize_mac_address(mac_address) in PLACEHOLDER_MACS


def validate_bssid(value: str) -> str:
    """Reject a malformed or placeholder BSSID; it is the trust boundary.

    The whole value must be the MAC: surrounding whitespace or a newline is
    rejected, not stripped, since a platform never reports one. Case and
    separator are free; services normalise before storing or comparing.
    """
    if not MAC_ADDRESS_PATTERN.fullmatch(value):
        raise ValueError("must be a MAC address, e.g. 00:1A:2B:3C:4D:5E")
    if is_placeholder_mac(value):
        raise ValueError("is a placeholder, not a real BSSID; location access is needed")
    return value


def normalize_ssid(ssid: str | None) -> str | None:
    """Return a comparable SSID, or None when there is no real one."""
    if ssid is None:
        return None
    cleaned = ssid.strip()
    if len(cleaned) > 1 and cleaned.startswith('"') and cleaned.endswith('"'):
        cleaned = cleaned[1:-1]
    if not cleaned or cleaned in PLACEHOLDER_SSIDS:
        return None
    return cleaned
