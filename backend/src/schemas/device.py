"""Request and response contracts for device endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from src.utils.constants import (
    INVITE_CODE_INPUT_MAX_LENGTH,
    MAX_BATTERY_LEVEL,
    MIN_BATTERY_LEVEL,
    PUSH_TOKEN_MAX_LENGTH,
    DeviceStatus,
    DeviceType,
)
from src.utils.validators import blank_to_none, validate_bssid, validate_push_token


class DeviceRegisterRequest(BaseModel):
    """Body of POST /devices/register; owned vs guest is decided by the token, not the body."""

    device_name: str = Field(max_length=255)
    device_type: DeviceType
    device_os_version: str | None = Field(default=None, max_length=50)
    # Empty when push permission was denied; stored as NULL, never '' (DB-003).
    push_token: str | None = Field(default=None, max_length=PUSH_TOKEN_MAX_LENGTH)
    wifi_mac: str
    network_name: str | None = Field(default=None, max_length=255)
    # Stable across reinstalls and token rotations, which the push token is not.
    install_id: str | None = Field(default=None, max_length=255)
    # Required of a guest without a device token; lets anyone join another's network.
    invite_code: str | None = Field(default=None, max_length=INVITE_CODE_INPUT_MAX_LENGTH)
    # "Use this WiFi as my network": make (or keep) a network of the caller's own
    # on this BSSID and move the device into it. Signed-in users only; a guest's
    # is ignored, since a guest owns nothing.
    new_network: bool = False
    # Required of a guest, who has no account to have accepted the terms on (D11);
    # ignored when signed in. Optional here so missing and stale both answer VAL_005.
    terms_version: str | None = None

    _check_mac = field_validator("wifi_mac")(validate_bssid)
    _blank_install_id = field_validator("install_id")(blank_to_none)
    _check_push_token = field_validator("push_token")(validate_push_token)


class HeartbeatRequest(BaseModel):
    """Body of PUT /devices/{device_id}/heartbeat; wifi_mac detects a device that left."""

    battery_level: int | None = Field(default=None, ge=MIN_BATTERY_LEVEL, le=MAX_BATTERY_LEVEL)
    wifi_mac: str

    _check_mac = field_validator("wifi_mac")(validate_bssid)


class DeviceResponse(BaseModel):
    """Public view of a device. Never includes the push token."""

    model_config = {"from_attributes": True}

    device_id: uuid.UUID
    device_name: str | None
    device_type: DeviceType
    device_os_version: str | None
    battery_level: int | None
    status: DeviceStatus
    last_heartbeat: datetime | None
    created_at: datetime
    is_guest: bool


class DeviceRegisterResponse(BaseModel):
    """Result of POST /devices/register.

    ``device_token`` is set only for a guest and authorises that device's heartbeat alone.
    """

    device_id: uuid.UUID
    is_guest: bool
    device_token: str | None = None
    # The network joined, so the app can say where it now rings.
    network_name: str | None = None
    status: DeviceStatus
    # The oldest app version the API still serves, MAJOR.MINOR.PATCH (PLAY-045);
    # an app older than this asks its user to update.
    min_app_version: str
    # Whether the caller administers the network this device is now on, so the
    # app offers Scan only where POST /devices/scan would accept it (FE-014).
    # Always false for a guest.
    is_network_admin: bool = False
