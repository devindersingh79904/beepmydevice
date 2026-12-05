"""Real-time status endpoint (/ws/*), and the pushes that feed it (BE-012).

Every change to which devices a network lists is pushed to everyone who may
see that network, its admin and its members (D12): a registration, a removal,
a move to another network, a heartbeat, and a device going quiet. The audience
is read from the database at the moment of sending, so a removed member or a
deleted account hears nothing more.
"""

import asyncio
import uuid
from collections.abc import Iterable

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from src.database import SessionScope, get_session_scope, session_scope
from src.models.device import Device
from src.services.auth_service import AuthService
from src.services.device_service import DeviceService, effective_status
from src.services.network_service import network_audience
from src.services.websocket_manager import WS_POLICY_VIOLATION, WebSocketManager, device_frame
from src.utils.concurrency import run_blocking
from src.utils.constants import OFFLINE_SWEEP_INTERVAL_SECONDS, WS_AUTH_TIMEOUT_SECONDS, WsEvent
from src.utils.logger import get_logger, log_exception

logger = get_logger("websocket_routes")

router = APIRouter(tags=["WebSocket"])

# One registry per process, shared by every connection.
manager = WebSocketManager()


def _account_for(scope: SessionScope, auth_token: str) -> uuid.UUID | None:
    """The account a token belongs to, if it is valid and the account still exists."""
    with scope() as db:
        try:
            return AuthService(db).verify_token(auth_token)
        except PermissionError:
            return None


async def _receive_token(websocket: WebSocket, client_id: str) -> str | None:
    """The first frame, which must be the JWT; None if it never came."""
    try:
        return await asyncio.wait_for(websocket.receive_text(), timeout=WS_AUTH_TIMEOUT_SECONDS)
    except WebSocketDisconnect:
        return None
    except asyncio.TimeoutError:
        logger.warning(f"WebSocket {client_id} sent no token in time; closing")
        await websocket.close(code=WS_POLICY_VIOLATION)
        return None


@router.websocket("/ws/status")
async def status_socket(
    websocket: WebSocket, scope: SessionScope = Depends(get_session_scope)
) -> None:
    """Stream device changes to a dashboard.

    The JWT arrives as the first message, since the handshake cannot carry an
    Authorization header; it must arrive within WS_AUTH_TIMEOUT_SECONDS. A token
    of a deleted account is refused like any other invalid one (PLAY-054).
    """
    await websocket.accept()
    client_id = str(uuid.uuid4())

    auth_token = await _receive_token(websocket, client_id)
    if auth_token is None:
        return
    user_id = await run_blocking(_account_for, scope, auth_token)
    if user_id is None:
        logger.warning(f"Rejected unauthenticated WebSocket {client_id}")
        await websocket.close(code=WS_POLICY_VIOLATION)
        return

    await manager.register(client_id, websocket, user_id)
    try:
        while True:
            # Read only to notice the disconnect; frames are ignored.
            await websocket.receive_text()
    except WebSocketDisconnect:
        logger.info(f"WebSocket {client_id} closed by client")
    finally:
        await manager.disconnect(client_id)


async def announce(
    db: Session, wifi_ids: Iterable[uuid.UUID | None], frame: dict[str, object]
) -> int:
    """Commit, then tell everyone who may see these networks.

    Committed first, so a dashboard that refetches on the frame reads the change.
    The commit expires loaded rows: read what the response needs beforehand.

    Returns:
        How many connections received the frame.
    """
    ids = [wifi_id for wifi_id in wifi_ids if wifi_id is not None]
    if not ids:
        return 0
    await run_blocking(db.commit)
    audience = await run_blocking(network_audience, db, ids)
    return await manager.send(frame, audience)


async def announce_status(db: Session, device: Device) -> int:
    """Push one device's effective status and battery to its network."""
    frame = device_frame(
        WsEvent.DEVICE_STATUS, device.device_id, effective_status(device), device.battery_level
    )
    return await announce(db, [device.wifi_id], frame)


async def push_offline_transitions(scope: SessionScope) -> int:
    """Mark quiet devices OFFLINE and push each transition to its network.

    Returns:
        How many devices went offline.
    """

    def sweep() -> list[tuple[dict[str, object], set[uuid.UUID]]]:
        with scope() as db:
            return [
                (
                    device_frame(
                        WsEvent.DEVICE_STATUS,
                        device.device_id,
                        effective_status(device),
                        device.battery_level,
                    ),
                    network_audience(db, [device.wifi_id]),
                )
                for device in DeviceService(db).sweep_offline()
            ]

    pushes = await run_blocking(sweep)
    for frame, audience in pushes:
        await manager.send(frame, audience)
    return len(pushes)


async def run_offline_sweep() -> None:
    """Every OFFLINE_SWEEP_INTERVAL_SECONDS, push the devices that went quiet, until cancelled."""
    while True:
        await asyncio.sleep(OFFLINE_SWEEP_INTERVAL_SECONDS)
        try:
            await push_offline_transitions(session_scope)
        except Exception:  # pylint: disable=broad-exception-caught
            # One failed pass (a database restart) must not end the sweep.
            log_exception(logger, "Offline sweep failed")
