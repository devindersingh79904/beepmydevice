"""Request and response contracts for WiFi discovery endpoints."""

import ipaddress
import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from src.utils.constants import (
    DEVICE_NAME_MAX_LENGTH,
    ENUM_COLUMN_LENGTH,
    IP_ADDRESS_MAX_LENGTH,
    MAX_DISCOVERED_PER_SCAN,
    DiscoverySource,
)
from src.utils.validators import validate_bssid


class DiscoveredDeviceInput(BaseModel):
    """One observation from a client's scan: an unverified claim, never used for authorization."""

    ip_address: str = Field(max_length=IP_ADDRESS_MAX_LENGTH)
    device_name: str | None = Field(default=None, max_length=DEVICE_NAME_MAX_LENGTH)
    device_type: str | None = Field(default=None, max_length=ENUM_COLUMN_LENGTH)
    discovered_via: DiscoverySource

    @field_validator("ip_address")
    @classmethod
    def _validate_ip(cls, value: str) -> str:
        """Reject anything that is not an IP address; it is shown to the admin and keys the row."""
        try:
            ipaddress.ip_address(value)
        except ValueError as exc:
            raise ValueError("must be an IP address") from exc
        return value


class ScanSubmission(BaseModel):
    """Body of POST /devices/scan, sent by a phone on the network; the server cannot scan it."""

    wifi_mac: str
    devices: list[DiscoveredDeviceInput] = Field(max_length=MAX_DISCOVERED_PER_SCAN)

    # Same rule as registration: a placeholder must not even look up a network.
    _check_mac = field_validator("wifi_mac")(validate_bssid)


class DiscoveredDeviceResponse(BaseModel):
    """One row of GET /devices/discovered."""

    model_config = {"from_attributes": True}

    discovered_id: uuid.UUID
    ip_address: str
    device_name: str | None
    device_type: str | None
    discovered_via: str
    first_seen: datetime
    last_seen: datetime
