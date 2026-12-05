"""Device endpoints: /devices/*."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.middleware.auth_middleware import (
    Registrant,
    get_current_user_id,
    get_registrant,
    require_device_access,
)
from src.models.device import Device
from src.routes.websocket import manager
from src.schemas.device import (
    DeviceRegisterRequest,
    DeviceRegisterResponse,
    DeviceResponse,
    HeartbeatRequest,
)
from src.schemas.discovery import DiscoveredDeviceResponse, ScanSubmission
from src.routes.networks import invite_error
from src.services.device_service import DeviceService, effective_status
from src.services.discovery_service import DiscoveryService, UnknownScanNetworkError
from src.services.invite_service import InvalidInviteError, InviteRequiredError
from src.services.network_service import current_network_id
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    MIN_PAGE_NUMBER,
    DeviceStatus,
    ErrorCode,
)
from src.utils.logger import get_logger
from src.utils.responses import build_pagination, single_error_response, success_response

logger = get_logger("device_routes")

router = APIRouter(prefix="/devices", tags=["Devices"])


def _serialize(device: Device) -> dict[str, Any]:
    """Render a device for the API with its derived status and no push token."""
    payload = DeviceResponse.model_validate(device).model_dump(mode="json")
    payload["status"] = effective_status(device)
    return payload


def _unknown_network(message: str) -> HTTPException:
    """403 for both "no such network" and "not yours", so MACs cannot be probed."""
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=single_error_response(
            ErrorCode.UNKNOWN_SCAN_NETWORK,
            status.HTTP_403_FORBIDDEN,
            message=message,
        ),
    )


def _not_found() -> HTTPException:
    """404 for a device that does not exist."""
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=single_error_response(
            ErrorCode.DEVICE_NOT_FOUND, status.HTTP_404_NOT_FOUND, field="device_id"
        ),
    )


def _forbidden() -> HTTPException:
    """403 for a device on a network the caller does not administer."""
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=single_error_response(ErrorCode.UNAUTHORIZED, status.HTTP_403_FORBIDDEN),
    )


def _require_network_admin(device: Device, user_id: uuid.UUID) -> None:
    """Raise unless this user administers the device's network (guests have no owner)."""
    if device.wifi_network.user_id != user_id:
        logger.warning(f"User {user_id} touched device {device.device_id} on another network")
        raise _forbidden()


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register_device(
    payload: DeviceRegisterRequest,
    registrant: Registrant = Depends(get_registrant),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Register the calling device on its WiFi network.

    Without a user token it is a guest: it needs an invite code (or its own
    device token) and receives a heartbeat-only device token.
    """
    service = DeviceService(db)
    try:
        device, device_token = await run_blocking(
            service.register_device,
            registrant.user_id,
            payload.model_dump(mode="json"),
            registrant.guest_device_id,
        )
    except InviteRequiredError as exc:
        raise invite_error(ErrorCode.INVITE_REQUIRED, status.HTTP_403_FORBIDDEN) from exc
    except InvalidInviteError as exc:
        raise invite_error(ErrorCode.INVITE_INVALID, status.HTTP_403_FORBIDDEN) from exc

    return success_response(
        DeviceRegisterResponse(
            device_id=device.device_id,
            is_guest=registrant.user_id is None,
            device_token=device_token,
            network_name=device.wifi_network.network_name,
            status=DeviceStatus(device.status),
        ).model_dump(mode="json"),
        message="Device registered",
        status_code=status.HTTP_201_CREATED,
    )


@router.get("/list")
async def list_devices(
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List every device, guests included, on the network the caller administers."""
    service = DeviceService(db)
    try:
        wifi_id = await run_blocking(service.get_current_wifi_id, user_id)
    except LookupError:
        return success_response(
            [],
            message="No devices found",
            pagination=build_pagination(0, page, limit),
        )

    devices, total = await run_blocking(service.get_devices, user_id, wifi_id, page, limit)
    return success_response(
        [_serialize(device) for device in devices],
        message="Devices retrieved",
        pagination=build_pagination(total, page, limit),
    )


# Declared before /{device_id}, which would otherwise swallow "/devices/discovered".


@router.post("/scan")
async def submit_scan(
    payload: ScanSubmission,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record what a phone saw on its WiFi; the server cannot scan the home itself."""
    service = DiscoveryService(db)
    try:
        recorded = await run_blocking(
            service.record_scan, user_id, payload.wifi_mac, payload.devices
        )
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response({"recorded": recorded}, message="Scan recorded")


@router.get("/discovered")
async def list_discovered(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List what has been seen, but not registered, on the caller's network."""
    wifi_id = await run_blocking(current_network_id, db, user_id)
    if wifi_id is None:
        return success_response([], message="No devices discovered")

    service = DiscoveryService(db)
    try:
        rows = await run_blocking(service.list_discovered, user_id, wifi_id)
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response(
        [DiscoveredDeviceResponse.model_validate(row).model_dump(mode="json") for row in rows],
        message="Discovered devices retrieved",
    )


@router.delete("/discovered/{discovered_id}")
async def ignore_discovered(
    discovered_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Drop one observation. It reappears if a later scan sees it again."""
    service = DiscoveryService(db)
    try:
        await run_blocking(service.ignore, user_id, discovered_id)
    except UnknownScanNetworkError as exc:
        raise _unknown_network(str(exc)) from exc

    return success_response({}, message="Discovered device ignored")


@router.get("/{device_id}")
async def get_device(
    device_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return one device details."""
    service = DeviceService(db)
    try:
        device = await run_blocking(service.get_device, device_id)
    except LookupError as exc:
        raise _not_found() from exc

    _require_network_admin(device, user_id)
    return success_response(_serialize(device), message="Device retrieved")


@router.put("/{device_id}/heartbeat")
async def heartbeat(
    device_id: uuid.UUID,
    payload: HeartbeatRequest,
    _: None = Depends(require_device_access),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record a heartbeat and broadcast the status to the network's admin.

    Accepts the owner's user token or this device's own device token.
    """
    service = DeviceService(db)
    try:
        await run_blocking(
            service.update_heartbeat, device_id, payload.battery_level, payload.wifi_mac
        )
        device = await run_blocking(service.get_device, device_id)
    except LookupError as exc:
        raise _not_found() from exc

    await manager.broadcast_device_update(
        device_id,
        device.status,
        device.battery_level,
        audience=device.wifi_network.user_id,
    )

    return success_response(_serialize(device), message="Heartbeat recorded")


@router.delete("/{device_id}")
async def remove_device(
    device_id: uuid.UUID,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Unregister a device. The network admin may remove any device on it, guests included.

    Removing an invited member's device revokes their membership; rejoining
    takes a new invite.
    """
    service = DeviceService(db)
    try:
        device = await run_blocking(service.get_device, device_id)
        _require_network_admin(device, user_id)
        await run_blocking(service.remove_device, device_id)
    except LookupError as exc:
        raise _not_found() from exc

    return success_response({}, message="Device removed")
