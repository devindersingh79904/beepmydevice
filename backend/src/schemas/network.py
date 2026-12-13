"""Request and response contracts for the /networks endpoints: the record, invites, members."""

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from src.utils.constants import (
    INVITE_CODE_INPUT_MAX_LENGTH,
    NETWORK_NAME_MAX_LENGTH,
    NETWORK_NAME_MIN_LENGTH,
)


class InviteResponse(BaseModel):
    """An open invite as listed to its admin. The code itself is never shown again."""

    model_config = {"from_attributes": True}

    invite_id: uuid.UUID
    expires_at: datetime
    created_at: datetime


class InviteCreatedResponse(InviteResponse):
    """Result of POST /networks/invites: the only response that carries the code."""

    code: str
    # The network's label: the admin's name for it, else its SSID (WiFiNetwork.label).
    network_name: str | None


class JoinNetworkRequest(BaseModel):
    """Body of POST /networks/join."""

    code: str = Field(min_length=1, max_length=INVITE_CODE_INPUT_MAX_LENGTH)


class JoinNetworkResponse(BaseModel):
    """Result of POST /networks/join: the network the caller is now a member of."""

    wifi_id: uuid.UUID
    # The network's label: the admin's name for it, else its SSID (WiFiNetwork.label).
    network_name: str | None


class MemberResponse(BaseModel):
    """A member of the admin's network, as GET /networks/members lists them."""

    model_config = {"from_attributes": True}

    user_id: uuid.UUID
    email: str
    joined_at: datetime
    # Their devices on this network; removing the member removes these too.
    device_count: int


class MembershipResponse(BaseModel):
    """A network the caller was invited into, as GET /networks/memberships lists them."""

    model_config = {"from_attributes": True}

    wifi_id: uuid.UUID
    # The network's label: the admin's name for it, else its SSID (WiFiNetwork.label).
    network_name: str | None
    joined_at: datetime


class RenameNetworkRequest(BaseModel):
    """Body of PATCH /networks/current: the admin's name for the network, trimmed."""

    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=NETWORK_NAME_MIN_LENGTH,
            max_length=NETWORK_NAME_MAX_LENGTH,
        ),
    ]


class NetworkResponse(BaseModel):
    """Result of GET and PATCH /networks/current (FEAT-009).

    ``name`` is the admin's name for the network, null until given; ``ssid``
    is the WiFi name the phones report. ``member_count`` excludes the admin.
    """

    model_config = {"from_attributes": True}

    wifi_id: uuid.UUID
    name: str | None
    ssid: str | None
    bssids: list[str]
    is_admin: bool
    member_count: int
    created_at: datetime
