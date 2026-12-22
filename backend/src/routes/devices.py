"""Device endpoints: /devices/*."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from src.config import settings
from src.database import get_db
from src.middleware.auth_middleware import (
    Registrant,
    get_current_user_id,
    get_registrant,
    require_device_access,
)
from src.middleware.rate_limit import client_ip, enforce, limit_by_ip
from src.models.device import Device
from src.routes.auth import terms_not_accepted
from src.utils.errors import api_error
from src.routes.networks import invite_error
from src.routes.websocket import announce, announce_status
from src.schemas.device import (
    DeviceRegisterRequest,
    DeviceRegisterResponse,
    DeviceResponse,
    HeartbeatRequest,
)
from src.schemas.discovery import DiscoveredDeviceResponse, ScanSubmission
from src.services.auth_service import TermsNotAcceptedError
from src.services.device_details import DeviceDetails
from src.services.device_registration import Registration
from src.services.device_service import effective_status
from src.services.discovery_service import DiscoveryService, UnknownScanNetworkError
from src.services.factories import device_registrar, device_service
from src.services.invite_service import InvalidInviteError, InviteRequiredError
from src.services.network_service import current_network_id
from src.services.websocket_manager import device_frame
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    DEFAULT_PAGE_SIZE,
    DEVICE_REGISTER_IP_LIMIT,
    GUEST_REGISTER_IP_LIMIT,
    HEARTBEAT_DEVICE_LIMIT,
    INVITE_REDEEM_IP_LIMIT,
    MAX_PAGE_SIZE,
    MIN_PAGE_NUMBER,
    MSG_DEVICE_REGISTERED,
    MSG_DEVICE_REMOVED,
    MSG_DEVICE_RETRIEVED,
    MSG_DEVICES_RETRIEVED,
    MSG_DISCOVERED_IGNORED,
    MSG_DISCOVERED_RETRIEVED,
    MSG_HEARTBEAT_RECORDED,
    MSG_NO_DEVICES,
    MSG_NO_DISCOVERED,
    MSG_SCAN_RECORDED,
    SCAN_IP_LIMIT,
    DeviceStatus,
    ErrorCode,
    WsEvent,
)
from src.utils.logger import get_logger
from src.utils.responses import build_pagination, success_response

logger = get_logger("device_routes")

router = APIRouter(prefix="/devices", tags=["Devices"])


def _serialize(device: Device) -> dict[str, Any]:
    """Render a device for the API with its derived status and no push token."""
    payload = DeviceResponse.model_validate(device).model_dump(mode="json")
    payload["status"] = effective_status(device)
    return payload


def _unknown_network(message: str) -> HTTPException:
    """403 for both "no such network" and "not yours", so MACs cannot be probed."""
    return api_error(ErrorCode.UNKNOWN_SCAN_NETWORK, status.HTTP_403_FORBIDDEN, message=message)


def _not_found() -> HTTPException:
    """404 for a device that does not exist."""
    return api_error(ErrorCode.DEVICE_NOT_FOUND, status.HTTP_404_NOT_FOUND, field="device_id")


def _forbidden() -> HTTPException:
    """403 for a device on a network the caller may not see or manage."""
    return api_error(ErrorCode.UNAUTHORIZED, status.HTTP_403_FORBIDDEN)


def _limit_registration(
    request: Request, payload: DeviceRegisterRequest, registrant: Registrant
) -> None:
    """Tighter limits for a new guest and for redeeming an invite code (SEC-002).

    Raises:
        HTTPException: 429 RATE_001 once the caller's address used either up.
    """
    if registrant.user_id is None and registrant.guest_device_id is None:
        enforce(GUEST_REGISTER_IP_LIMIT, client_ip(request))
    if payload.invite_code:
        enforce(INVITE_REDEEM_IP_LIMIT, client_ip(request))


async def _register(
    db: Session, payload: DeviceRegisterRequest, registrant: Registrant
) -> Registration:
    """Run the registration, mapping its refusals to VAL_005 and INVITE_001/002."""
    details = DeviceDetails(**payload.model_dump(mode="json"))
    try:
        return await run_blocking(
            device_registrar(db).register_device,
            registrant.user_id,
            details,
            registrant.guest_device_id,
        )
    except TermsNotAcceptedError as exc:
        raise terms_not_accepted() from exc
    except InviteRequiredError as exc:
        raise invite_error(ErrorCode.INVITE_REQUIRED, status.HTTP_403_FORBIDDEN) from exc
    except InvalidInviteError as exc:
        raise invite_error(ErrorCode.INVITE_INVALID, status.HTTP_403_FORBIDDEN) from exc


def _registered_body(registration: Registration, user_id: uuid.UUID | None) -> dict[str, Any]:
    """The register response; read before announcing, whose commit expires the row."""
    device = registration.device
    return DeviceRegisterResponse(
        device_id=device.device_id,
        is_guest=user_id is None,
        device_token=registration.device_token,
        network_name=device.wifi_network.label,
        status=DeviceStatus(device.status),
        min_app_version=settings.MIN_APP_VERSION,
        is_network_admin=user_id is not None and device.wifi_network.user_id == user_id,
    ).model_dump(mode="json")


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(limit_by_ip(DEVICE_REGISTER_IP_LIMIT))],
)
async def register_device(
    request: Request,
    payload: DeviceRegisterRequest,
    registrant: Registrant = Depends(get_registrant),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Register the calling device on its WiFi network.

    Without a user token it is a guest: it must accept the current terms, needs
    an invite code (or its own device token) and receives a heartbeat-only
    device token.
    """
    _limit_registration(request, payload, registrant)
    registration = await _register(db, payload, registrant)
    device = registration.device
    registered = _registered_body(registration, registrant.user_id)
    added = device_frame(WsEvent.DEVICE_ADDED, device.device_id)
    await announce(db, registration.vacated, device_frame(WsEvent.DEVICE_REMOVED))
    await announce(db, [device.wifi_id], added)
    return success_response(
        registered, message=MSG_DEVICE_REGISTERED, status_code=status.HTTP_201_CREATED
    )


@router.get("/list")
async def list_devices(
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """List the devices that belong to the caller's network now, guests included.

    The network the caller administers, else the one they were invited into
    (D12). Devices that left it (UNKNOWN) are not listed (D2).
    """
    service = device_service(db)
    try:
        wifi_id = await run_blocking(service.get_dashboard_wifi_id, user_id)
    except LookupError:
        empty = build_pagination(0, page, limit)
        return success_response([], message=MSG_NO_DEVICES, pagination=empty)

    devices, total = await run_blocking(service.get_devices, user_id, wifi_id, page, limit)
    return success_response(
        [_serialize(device) for device in devices],
        message=MSG_DEVICES_RETRIEVED,
        pagination=build_pagination(total, page, limit),
    )


# Declared before /{device_id}, which would otherwise swallow "/devices/discovered".


@router.post("/scan", dependencies=[Depends(limit_by_ip(SCAN_IP_LIMIT))])
async def submit_scan(
    payload: ScanSubmission,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Record what a phone saw on its WiFi; the server cannot scan the home itself."""
    service = DiscoveryService(db)
    try:
        recorded = await run_blocking(
            service.record_scan, user_id, payload.wifi_mac, payload.devices
        )
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response({"recorded": recorded}, message=MSG_SCAN_RECORDED)


@router.get("/discovered")
async def list_discovered(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """List what has been seen, but not registered, on the caller's network."""
    wifi_id = await run_blocking(current_network_id, db, user_id)
    if wifi_id is None:
        return success_response([], message=MSG_NO_DISCOVERED)

    service = DiscoveryService(db)
    try:
        rows = await run_blocking(service.list_discovered, user_id, wifi_id)
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response(
        [DiscoveredDeviceResponse.model_validate(row).model_dump(mode="json") for row in rows],
        message=MSG_DISCOVERED_RETRIEVED,
    )


@router.delete("/discovered/{discovered_id}")
async def ignore_discovered(
    discovered_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Drop one observation. It reappears if a later scan sees it again."""
    service = DiscoveryService(db)
    try:
        await run_blocking(service.ignore, user_id, discovered_id)
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response({}, message=MSG_DISCOVERED_IGNORED)


@router.get("/{device_id}")
async def get_device(
    device_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Return one device's details to anyone who belongs to its network (D12)."""
    try:
        device = await run_blocking(device_service(db).get_visible_device, user_id, device_id)
    except LookupError as exc:
        raise _not_found() from exc
    except PermissionError as exc:
        logger.warning(f"User {user_id} read device {device_id} on another network")
        raise _forbidden() from exc

    return success_response(_serialize(device), message=MSG_DEVICE_RETRIEVED)


@router.put("/{device_id}/heartbeat")
async def heartbeat(
    device_id: uuid.UUID,
    payload: HeartbeatRequest,
    _: None = Depends(require_device_access),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Record a heartbeat and push the status to everyone on the device's network.

    Accepts the owner's user token or this device's own device token. Counted
    per device once authorised (HEARTBEAT_DEVICE_LIMIT), so nobody else can
    use up a phone's allowance.
    """
    enforce(HEARTBEAT_DEVICE_LIMIT, str(device_id))
    service = device_service(db)
    try:
        await run_blocking(
            service.update_heartbeat, device_id, payload.battery_level, payload.wifi_mac
        )
        device = await run_blocking(service.get_device, device_id)
    except LookupError as exc:
        raise _not_found() from exc

    serialized = _serialize(device)
    await announce_status(db, device)
    return success_response(serialized, message=MSG_HEARTBEAT_RECORDED)


@router.delete("/{device_id}")
async def remove_device(
    device_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Unregister a device. The network admin may remove any device on it, guests included.

    Removing an invited member's device revokes their membership; rejoining
    takes a new invite. The device's owner hears ``device_removed`` too
    (BE-027), since a removed member is no longer in the network's audience.
    """
    service = device_service(db)
    try:
        device = await run_blocking(service.get_administered_device, user_id, device_id)
        wifi_id, owner = device.wifi_id, device.user_id
        await run_blocking(service.remove_device, device_id)
    except LookupError as exc:
        raise _not_found() from exc
    except PermissionError as exc:
        raise _forbidden() from exc

    also = {owner} if owner is not None else set()
    await announce(db, [wifi_id], device_frame(WsEvent.DEVICE_REMOVED, device_id), also=also)
    return success_response({}, message=MSG_DEVICE_REMOVED)
