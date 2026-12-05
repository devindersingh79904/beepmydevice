"""Network invite endpoints: /networks/*.

Joining a network you do not administer takes an invite from its admin; a
reported BSSID alone never does.
"""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.middleware.auth_middleware import get_current_user_id
from src.schemas.network import (
    InviteCreatedResponse,
    InviteResponse,
    JoinNetworkRequest,
    JoinNetworkResponse,
)
from src.services.invite_service import (
    InvalidInviteError,
    InviteNotFoundError,
    InviteService,
    NoNetworkToInviteError,
    TooManyInvitesError,
)
from src.services.network_service import NetworkService
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    MSG_INVITE_CREATED,
    MSG_INVITE_REVOKED,
    MSG_INVITES_RETRIEVED,
    MSG_NETWORK_JOINED,
    ErrorCode,
)
from src.utils.responses import single_error_response, success_response

router = APIRouter(prefix="/networks", tags=["Networks"])

INVITE_CODE_FIELD = "invite_code"


def invite_error(code: ErrorCode, status_code: int) -> HTTPException:
    """Build an invite failure; INVITE_001/002 name the code field for the form."""
    field = (
        INVITE_CODE_FIELD if code in {ErrorCode.INVITE_INVALID, ErrorCode.INVITE_REQUIRED} else None
    )
    return HTTPException(
        status_code=status_code,
        detail=single_error_response(code, status_code, field=field),
    )


def _service(db: Session) -> InviteService:
    """Wire an InviteService to this request's session."""
    return InviteService(db, NetworkService(db))


@router.post("/invites", status_code=status.HTTP_201_CREATED)
async def create_invite(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Issue a single-use invite to the caller's network. The code is shown only here."""
    try:
        invite, code, network = await run_blocking(_service(db).create_invite, user_id)
    except NoNetworkToInviteError as exc:
        raise invite_error(ErrorCode.NO_NETWORK_TO_INVITE, status.HTTP_404_NOT_FOUND) from exc
    except TooManyInvitesError as exc:
        raise invite_error(ErrorCode.TOO_MANY_INVITES, status.HTTP_409_CONFLICT) from exc

    content = InviteCreatedResponse(
        invite_id=invite.invite_id,
        expires_at=invite.expires_at,
        created_at=invite.created_at,
        code=code,
        network_name=network.network_name,
    )
    return success_response(
        content.model_dump(mode="json"),
        message=MSG_INVITE_CREATED,
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/invites")
async def list_invites(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List the open invites on the caller's network, without their codes."""
    try:
        invites = await run_blocking(_service(db).list_invites, user_id)
    except NoNetworkToInviteError:
        invites = []
    return success_response(
        [InviteResponse.model_validate(invite).model_dump(mode="json") for invite in invites],
        message=MSG_INVITES_RETRIEVED,
    )


@router.delete("/invites/{invite_id}")
async def revoke_invite(
    invite_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Revoke an open invite so its code admits nobody."""
    try:
        await run_blocking(_service(db).revoke_invite, user_id, invite_id)
    except InviteNotFoundError as exc:
        raise invite_error(ErrorCode.INVITE_NOT_FOUND, status.HTTP_404_NOT_FOUND) from exc
    return success_response({}, message=MSG_INVITE_REVOKED)


@router.post("/join")
async def join_network(
    payload: JoinNetworkRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Redeem an invite as a signed-in user; their devices then join that network."""
    try:
        network = await run_blocking(_service(db).join_as_user, user_id, payload.code)
    except InvalidInviteError as exc:
        raise invite_error(ErrorCode.INVITE_INVALID, status.HTTP_403_FORBIDDEN) from exc
    return success_response(
        JoinNetworkResponse(wifi_id=network.wifi_id, network_name=network.network_name).model_dump(
            mode="json"
        ),
        message=MSG_NETWORK_JOINED,
    )
