"""Network endpoints: /networks/* -- invites and members.

Joining a network you do not administer takes an invite from its admin; a
reported BSSID alone never does. The admin can list and remove members, and a
member can leave (decision D10).
"""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.middleware.auth_middleware import get_current_user_id
from src.middleware.rate_limit import limit_by_ip
from src.routes.websocket import announce
from src.schemas.network import (
    InviteCreatedResponse,
    InviteResponse,
    JoinNetworkRequest,
    JoinNetworkResponse,
    MemberResponse,
    MembershipResponse,
)
from src.services.invite_service import (
    InvalidInviteError,
    InviteNotFoundError,
    InviteService,
    NoNetworkToInviteError,
    TooManyInvitesError,
)
from src.services.membership_service import MembershipService, MemberNotFoundError
from src.services.network_service import current_network_id
from src.services.websocket_manager import device_frame
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    INVITE_REDEEM_IP_LIMIT,
    MSG_INVITE_CREATED,
    MSG_INVITE_REVOKED,
    MSG_INVITES_RETRIEVED,
    MSG_MEMBER_REMOVED,
    MSG_MEMBERS_RETRIEVED,
    MSG_MEMBERSHIPS_RETRIEVED,
    MSG_NETWORK_JOINED,
    MSG_NETWORK_LEFT,
    ErrorCode,
    WsEvent,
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
    return InviteService(db, MembershipService(db))


def _member_not_found() -> HTTPException:
    """404 for removing or leaving a membership that does not exist."""
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=single_error_response(ErrorCode.MEMBER_NOT_FOUND, status.HTTP_404_NOT_FOUND),
    )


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


@router.post("/join", dependencies=[Depends(limit_by_ip(INVITE_REDEEM_IP_LIMIT))])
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
    joined = JoinNetworkResponse(
        wifi_id=network.wifi_id, network_name=network.network_name
    ).model_dump(mode="json")
    # The joiner's phones moved in with them.
    await announce(db, [network.wifi_id], device_frame(WsEvent.DEVICE_ADDED))
    return success_response(joined, message=MSG_NETWORK_JOINED)


@router.get("/members")
async def list_members(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List the members of the caller's network; empty if they administer none."""
    members = await run_blocking(MembershipService(db).list_members, user_id)
    return success_response(
        [MemberResponse.model_validate(member).model_dump(mode="json") for member in members],
        message=MSG_MEMBERS_RETRIEVED,
    )


@router.delete("/members/{member_user_id}")
async def remove_member(
    member_user_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Remove a member and their devices from the caller's network; rejoining takes an invite."""
    try:
        removed = await run_blocking(MembershipService(db).remove_member, user_id, member_user_id)
    except MemberNotFoundError as exc:
        raise _member_not_found() from exc
    wifi_id = await run_blocking(current_network_id, db, user_id)
    await announce(db, [wifi_id], device_frame(WsEvent.DEVICE_REMOVED))
    return success_response({"devices_removed": removed}, message=MSG_MEMBER_REMOVED)


@router.get("/memberships")
async def list_memberships(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List the networks the caller was invited into, newest first."""
    memberships = await run_blocking(MembershipService(db).list_memberships, user_id)
    return success_response(
        [MembershipResponse.model_validate(item).model_dump(mode="json") for item in memberships],
        message=MSG_MEMBERSHIPS_RETRIEVED,
    )


@router.delete("/memberships/{wifi_id}")
async def leave_network(
    wifi_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Leave a network the caller was invited into; their devices there are removed."""
    try:
        removed = await run_blocking(MembershipService(db).leave, user_id, wifi_id)
    except MemberNotFoundError as exc:
        raise _member_not_found() from exc
    await announce(db, [wifi_id], device_frame(WsEvent.DEVICE_REMOVED))
    return success_response({"devices_removed": removed}, message=MSG_NETWORK_LEFT)
