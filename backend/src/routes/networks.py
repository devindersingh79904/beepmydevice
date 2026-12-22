"""Network endpoints: /networks/* -- the network record, invites and members.

Anyone who belongs to a network reads its record; only its admin renames it
(FEAT-009). Joining a network you do not administer takes an invite from its admin; a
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
from src.utils.errors import api_error
from src.routes.websocket import announce
from src.schemas.network import (
    InviteCreatedResponse,
    InviteResponse,
    JoinNetworkRequest,
    JoinNetworkResponse,
    MemberResponse,
    MembershipResponse,
    NetworkResponse,
    RenameNetworkRequest,
)
from src.services.factories import invite_service
from src.services.invite_service import (
    InvalidInviteError,
    InviteNotFoundError,
    NoNetworkToInviteError,
    TooManyInvitesError,
)
from src.services.membership_service import MembershipService, MemberNotFoundError
from src.services.network_record import (
    InvalidNetworkNameError,
    NetworkRecord,
    NetworkRecordService,
    NoNetworkError,
    NotNetworkAdminError,
)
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
    MSG_NETWORK_RENAMED,
    MSG_NETWORK_RETRIEVED,
    ErrorCode,
    WsEvent,
)
from src.utils.responses import success_response

router = APIRouter(prefix="/networks", tags=["Networks"])

INVITE_CODE_FIELD = "invite_code"
NAME_FIELD = "name"


def invite_error(code: ErrorCode, status_code: int) -> HTTPException:
    """Build an invite failure; INVITE_001/002 name the code field for the form."""
    field = (
        INVITE_CODE_FIELD if code in {ErrorCode.INVITE_INVALID, ErrorCode.INVITE_REQUIRED} else None
    )
    return api_error(code, status_code, field=field)


def _member_not_found() -> HTTPException:
    """404 for removing or leaving a membership that does not exist."""
    return api_error(ErrorCode.MEMBER_NOT_FOUND, status.HTTP_404_NOT_FOUND)


def _network_body(record: NetworkRecord) -> dict[str, Any]:
    """Render the network record for the API."""
    return NetworkResponse.model_validate(record).model_dump(mode="json")


@router.get("/current")
async def get_current_network(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """The network the caller's device list shows: name, SSID, BSSIDs, membership."""
    try:
        record = await run_blocking(NetworkRecordService(db).current, user_id)
    except NoNetworkError as exc:
        raise api_error(ErrorCode.NO_NETWORK, status.HTTP_404_NOT_FOUND) from exc
    return success_response(_network_body(record), message=MSG_NETWORK_RETRIEVED)


@router.patch("/current")
async def rename_current_network(
    payload: RenameNetworkRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Name the caller's network; its admin only. The SSID is left as the phones report it."""
    try:
        record = await run_blocking(NetworkRecordService(db).rename, user_id, payload.name)
    except NoNetworkError as exc:
        raise api_error(ErrorCode.NO_NETWORK, status.HTTP_404_NOT_FOUND) from exc
    except NotNetworkAdminError as exc:
        raise api_error(ErrorCode.NOT_NETWORK_ADMIN, status.HTTP_403_FORBIDDEN) from exc
    except InvalidNetworkNameError as exc:
        raise api_error(
            ErrorCode.INVALID_FIELD_FORMAT, status.HTTP_422_UNPROCESSABLE_CONTENT, field=NAME_FIELD
        ) from exc
    return success_response(_network_body(record), message=MSG_NETWORK_RENAMED)


@router.post("/invites", status_code=status.HTTP_201_CREATED)
async def create_invite(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Issue a single-use invite to the caller's network. The code is shown only here."""
    try:
        invite, code, network = await run_blocking(invite_service(db).create_invite, user_id)
    except NoNetworkToInviteError as exc:
        raise invite_error(ErrorCode.NO_NETWORK_TO_INVITE, status.HTTP_404_NOT_FOUND) from exc
    except TooManyInvitesError as exc:
        raise invite_error(ErrorCode.TOO_MANY_INVITES, status.HTTP_409_CONFLICT) from exc

    content = InviteCreatedResponse(
        invite_id=invite.invite_id,
        expires_at=invite.expires_at,
        created_at=invite.created_at,
        code=code,
        network_name=network.label,
    )
    return success_response(
        content.model_dump(mode="json"),
        message=MSG_INVITE_CREATED,
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/invites")
async def list_invites(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """List the open invites on the caller's network, without their codes."""
    try:
        invites = await run_blocking(invite_service(db).list_invites, user_id)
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Revoke an open invite so its code admits nobody."""
    try:
        await run_blocking(invite_service(db).revoke_invite, user_id, invite_id)
    except InviteNotFoundError as exc:
        raise invite_error(ErrorCode.INVITE_NOT_FOUND, status.HTTP_404_NOT_FOUND) from exc
    return success_response({}, message=MSG_INVITE_REVOKED)


@router.post("/join", dependencies=[Depends(limit_by_ip(INVITE_REDEEM_IP_LIMIT))])
async def join_network(
    payload: JoinNetworkRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Redeem an invite as a signed-in user; their devices then join that network."""
    try:
        network = await run_blocking(invite_service(db).join_as_user, user_id, payload.code)
    except InvalidInviteError as exc:
        raise invite_error(ErrorCode.INVITE_INVALID, status.HTTP_403_FORBIDDEN) from exc
    joined = JoinNetworkResponse(wifi_id=network.wifi_id, network_name=network.label).model_dump(
        mode="json"
    )
    # The joiner's phones moved in with them.
    await announce(db, [network.wifi_id], device_frame(WsEvent.DEVICE_ADDED))
    return success_response(joined, message=MSG_NETWORK_JOINED)


@router.get("/members")
async def list_members(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Remove a member and their devices from the caller's network; rejoining takes an invite.

    The removed member hears ``device_removed`` too (BE-027): they are no
    longer in the network's audience, but their dashboard still lists it.
    """
    try:
        removed = await run_blocking(MembershipService(db).remove_member, user_id, member_user_id)
    except MemberNotFoundError as exc:
        raise _member_not_found() from exc
    wifi_id = await run_blocking(current_network_id, db, user_id)
    await announce(db, [wifi_id], device_frame(WsEvent.DEVICE_REMOVED), also={member_user_id})
    return success_response({"devices_removed": removed}, message=MSG_MEMBER_REMOVED)


@router.get("/memberships")
async def list_memberships(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Leave a network the caller was invited into; their devices there are removed."""
    try:
        removed = await run_blocking(MembershipService(db).leave, user_id, wifi_id)
    except MemberNotFoundError as exc:
        raise _member_not_found() from exc
    # The leaver's other dashboards drop the network too.
    await announce(db, [wifi_id], device_frame(WsEvent.DEVICE_REMOVED), also={user_id})
    return success_response({"devices_removed": removed}, message=MSG_NETWORK_LEFT)
