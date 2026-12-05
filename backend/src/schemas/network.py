"""Request and response contracts for network invite endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from src.utils.constants import INVITE_CODE_INPUT_MAX_LENGTH


class InviteResponse(BaseModel):
    """An open invite as listed to its admin. The code itself is never shown again."""

    model_config = {"from_attributes": True}

    invite_id: uuid.UUID
    expires_at: datetime
    created_at: datetime


class InviteCreatedResponse(InviteResponse):
    """Result of POST /networks/invites: the only response that carries the code."""

    code: str
    network_name: str | None


class JoinNetworkRequest(BaseModel):
    """Body of POST /networks/join."""

    code: str = Field(min_length=1, max_length=INVITE_CODE_INPUT_MAX_LENGTH)


class JoinNetworkResponse(BaseModel):
    """Result of POST /networks/join: the network the caller is now a member of."""

    wifi_id: uuid.UUID
    network_name: str | None
