"""Real-time status endpoint (/ws/*), and the pushes that feed it (BE-012).

Every change to which devices a network lists is pushed to everyone who may
see that network, its admin and its members (D12): a registration, a removal,
a move to another network, a heartbeat, and a device going quiet. The audience
is read from the database at the moment of sending, so a removed member or a
deleted account hears nothing more.

A socket belongs to the session whose access token opened it (SEC-015): it is
closed at once when the API ends that session, and every
PERIODIC_TASK_INTERVAL_SECONDS any socket whose session has ended or expired
is closed too. At most WS_MAX_PENDING_CONNECTIONS sockets may wait for their
token at a time, each for WS_AUTH_TIMEOUT_SECONDS.
"""

import asyncio
import uuid
from collections.abc import Awaitable, Callable, Collection, Iterable

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from src.database import SessionScope, get_session_scope, session_scope
from src.models.device import Device
from src.services.alert_history import AlertHistoryService
from src.services.alert_ledger import DeliveryLedger
from src.services.device_service import effective_status
from src.services.factories import auth_service, device_service
from src.services.network_service import network_audience
from src.services.session_service import Principal, SessionService
from src.services.websocket_manager import WS_POLICY_VIOLATION, WebSocketManager, device_frame
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    ALERT_LOG_PRUNE_INTERVAL_SECONDS,
    PERIODIC_TASK_INTERVAL_SECONDS,
    WS_AUTH_TIMEOUT_SECONDS,
    WsEvent,
)
from src.utils.logger import get_logger, log_exception
from src.utils.rate_limit import IntervalGate

logger = get_logger("websocket_routes")

router = APIRouter(tags=["WebSocket"])

# One registry per process, shared by every connection.
manager = WebSocketManager()

# The alert-history prune runs on the periodic loop, but at most this often.
alert_prune_gate = IntervalGate(ALERT_LOG_PRUNE_INTERVAL_SECONDS)


def _principal_for(scope: SessionScope, auth_token: str) -> Principal | None:
    """Who a token speaks for, if it is valid and its session still open."""
    with scope() as db:
        try:
            return auth_service(db).verify_session(auth_token)
        except PermissionError:
            return None


async def _authenticate(
    websocket: WebSocket, scope: SessionScope, client_id: str
) -> Principal | None:
    """Accept the socket and read its token, within the cap on waiting sockets."""
    if not manager.reserve_pending():
        logger.warning(f"Refused WebSocket {client_id}: too many awaiting authentication")
        await websocket.close(code=WS_POLICY_VIOLATION)
        return None
    try:
        await websocket.accept()
        auth_token = await _receive_token(websocket, client_id)
        if auth_token is None:
            return None
        principal = await run_blocking(_principal_for, scope, auth_token)
    finally:
        manager.release_pending()
    if principal is None:
        logger.warning(f"Rejected unauthenticated WebSocket {client_id}")
        await websocket.close(code=WS_POLICY_VIOLATION)
    return principal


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

    The access token arrives as the first message, since the handshake cannot
    carry an Authorization header; it must arrive within WS_AUTH_TIMEOUT_SECONDS.
    A token whose session has ended, by sign-out or the account's deletion, is
    refused like any other invalid one (PLAY-054).
    """
    client_id = str(uuid.uuid4())
    principal = await _authenticate(websocket, scope, client_id)
    if principal is None:
        return

    await manager.register(client_id, websocket, principal)
    try:
        while True:
            # Read only to notice the disconnect; frames are ignored.
            await websocket.receive_text()
    except WebSocketDisconnect:
        logger.info(f"WebSocket {client_id} closed by client")
    finally:
        await manager.disconnect(client_id)


async def announce(
    db: Session,
    wifi_ids: Iterable[uuid.UUID | None],
    frame: dict[str, object],
    also: Collection[uuid.UUID] = (),
) -> int:
    """Commit, then tell everyone who may see these networks.

    Committed first, so a dashboard that refetches on the frame reads the change.
    The commit expires loaded rows: read what the response needs beforehand.

    Args:
        also: Accounts to tell as well, though no longer in the audience: a
            member the change itself removed (BE-027).

    Returns:
        How many connections received the frame.
    """
    ids = [wifi_id for wifi_id in wifi_ids if wifi_id is not None]
    if not ids:
        return 0
    await run_blocking(db.commit)
    audience = await run_blocking(network_audience, db, ids)
    return await manager.send(frame, audience | set(also))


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
                for device in device_service(db).sweep_offline()
            ]

    pushes = await run_blocking(sweep)
    for frame, audience in pushes:
        await manager.send(frame, audience)
    return len(pushes)


async def close_ended_sessions(scope: SessionScope) -> int:
    """Close every socket whose session has ended or expired since it connected.

    Returns:
        How many connections were closed.
    """
    held = manager.session_ids()
    if not held:
        return 0

    def still_open() -> set[uuid.UUID]:
        with scope() as db:
            return SessionService(db).open_session_ids(held)

    return await manager.close_sessions(held - await run_blocking(still_open))


async def prune_alert_history(scope: SessionScope, gate: IntervalGate | None = None) -> int:
    """Delete alert history past ALERT_LOG_RETENTION_DAYS (R-011), at most once
    per ALERT_LOG_PRUNE_INTERVAL_SECONDS after a successful run; a call before
    then touches nothing, and a failed run is retried on the next call.

    Args:
        scope: Opens the database session.
        gate: The interval gate; the process-wide ``alert_prune_gate`` by default.

    Returns:
        How many rows were deleted; 0 when the gate held it back.
    """
    gate = gate if gate is not None else alert_prune_gate
    if not gate.due():
        return 0

    def prune() -> int:
        with scope() as db:
            return AlertHistoryService(db).prune_expired_logs()

    # A failed prune raises before done(), so the next tick tries again.
    pruned = await run_blocking(prune)
    gate.done()
    return pruned


async def fail_stale_deliveries(scope: SessionScope) -> int:
    """Fail the deliveries a lost send left PENDING past its alert's stale cutoff.

    The cutoff is per alert (``_stale_before``; at least
    ALERT_DELIVERY_STALE_SECONDS) and grows with the alert's target count.

    A send commits its PENDING rows before the push and records the outcomes
    after; a process that dies in between leaves them PENDING for good. Read
    through a partial index, so running it every tick costs next to nothing.

    Returns:
        How many deliveries were failed.
    """

    def sweep() -> int:
        with scope() as db:
            return DeliveryLedger(db).fail_stale_deliveries()

    return await run_blocking(sweep)


# Each run every PERIODIC_TASK_INTERVAL_SECONDS by run_periodic_tasks.
PERIODIC_TASKS: tuple[Callable[[SessionScope], Awaitable[int]], ...] = (
    push_offline_transitions,
    close_ended_sessions,
    prune_alert_history,
    fail_stale_deliveries,
)


async def run_periodic_tasks() -> None:
    """Every PERIODIC_TASK_INTERVAL_SECONDS, until cancelled: push the devices
    that went quiet, close sockets whose session ended (SEC-015), prune
    expired alert history (R-011, itself at most once per
    ALERT_LOG_PRUNE_INTERVAL_SECONDS), and fail deliveries a lost send left
    PENDING."""
    while True:
        await asyncio.sleep(PERIODIC_TASK_INTERVAL_SECONDS)
        for task in PERIODIC_TASKS:
            try:
                await task(session_scope)
            except Exception:  # pylint: disable=broad-exception-caught
                # One failed pass (a database restart) must not end the loop.
                log_exception(logger, f"Periodic {task.__name__} failed")
