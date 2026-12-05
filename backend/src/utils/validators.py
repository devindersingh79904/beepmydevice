"""Input helpers shared by the Pydantic schemas and the services."""

import re

from src.utils.constants import PLACEHOLDER_MACS, PLACEHOLDER_SSIDS

MAC_ADDRESS_PATTERN = re.compile(r"^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$")


def normalize_mac_address(mac_address: str) -> str:
    """Normalise a MAC to uppercase colon-separated form for storage/comparison."""
    return mac_address.replace("-", ":").upper()


def blank_to_none(value: str | None) -> str | None:
    """An empty or whitespace-only identifier means "none" (DB-003)."""
    if value is None or not value.strip():
        return None
    return value


def is_placeholder_mac(mac_address: str) -> bool:
    """True for a BSSID the platform reports in place of the real one."""
    return normalize_mac_address(mac_address) in PLACEHOLDER_MACS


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
