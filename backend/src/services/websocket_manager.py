"""WebSocket connection registry and status broadcasting.

Transport-neutral: it holds anything with ``send_json`` and ``close`` (the
``StatusSocket`` protocol), so this service imports nothing from FastAPI or
Starlette (QUAL-008); the route hands it the Starlette socket.
"""

import asyncio
import json
import uuid
from collections.abc import Awaitable, Callable, Collection
from datetime import datetime, timezone
from typing import Any, Protocol

from src.services.session_service import Principal
from src.utils.constants import (
    WS_MAX_PENDING_CONNECTIONS,
    WS_MAX_SOCKETS_PER_SESSION,
    WS_SEND_TIMEOUT_SECONDS,
    WS_SUPERSEDED,
    WsEvent,
)
from src.utils.logger import get_logger

logger = get_logger("websocket_manager")

# Close code 1008, "policy violation": rejects an unauthenticated socket.
WS_POLICY_VIOLATION = 1008
# Close code 1013, "try again later": drops a client too slow to read; it reconnects.
WS_TRY_AGAIN_LATER = 1013


class StatusSocket(Protocol):
    """What the registry needs of a socket: send a JSON frame, and close."""

    async def send_json(self, data: Any, /) -> None:
        """Send one frame."""

    async def close(self, code: int = ...) -> None:
        """Close with a WebSocket close code."""


class PubSubBus(Protocol):
    """Minimal async pub/sub interface for cross-worker WebSocket fan-out."""

    def publish(self, channel: str, message: str) -> Awaitable[Any]:
        """Publish a serialized control/frame message to ``channel``."""


WS_PUBSUB_CHANNEL = "bmd:ws"


def _encode_send(frame: dict[str, object], audience: Collection[uuid.UUID]) -> str:
    return json.dumps({"action": "send", "frame": frame, "audience": [str(u) for u in audience]})


def _encode_close_user(user_id: uuid.UUID, keep_session: uuid.UUID | None) -> str:
    return json.dumps(
        {
            "action": "close_user",
            "user_id": str(user_id),
            "keep_session": str(keep_session) if keep_session else None,
        }
    )


def _encode_close_sessions(session_ids: Collection[uuid.UUID]) -> str:
    return json.dumps(
        {"action": "close_sessions", "session_ids": [str(sid) for sid in session_ids]}
    )


def device_frame(
    event: WsEvent,
    device_id: uuid.UUID | None = None,
    status: str | None = None,
    battery_level: int | None = None,
) -> dict[str, object]:
    """Build one /ws/status frame.

    Args:
        event: What happened. Only ``device_status`` is applied in place;
            clients refetch their list on any other type.
        device_id: The device concerned, if one is.
        status: Its effective status, or None to leave the client's value alone.
        battery_level: Its battery, or None to leave the client's value alone.
    """
    return {
        "type": event.value,
        "device_id": str(device_id) if device_id is not None else None,
        "status": status,
        "battery": battery_level,
        "timestamp": datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
    }


class WebSocketManager:
    """Tracks live dashboard connections and pushes device changes to them.

    In process memory, so the API must run one worker until Redis pub/sub (Phase 2).
    Each connection is bound to the session that opened it and is closed when
    that session ends (SEC-015).
    """

    def __init__(self, bus: PubSubBus | None = None) -> None:
        """Initialise an empty connection registry."""
        self._connections: dict[str, StatusSocket] = {}
        self._principals: dict[str, Principal] = {}
        self._pending = 0
        self._bus = bus

    def set_bus(self, bus: PubSubBus | None) -> None:
        """Attach or clear the cross-worker pub/sub bus."""
        self._bus = bus

    def reserve_pending(self) -> bool:
        """Claim one of the unauthenticated slots; False when all are taken."""
        if self._pending >= WS_MAX_PENDING_CONNECTIONS:
            return False
        self._pending += 1
        return True

    def release_pending(self) -> None:
        """Give back a slot claimed by :meth:`reserve_pending`."""
        self._pending = max(0, self._pending - 1)

    async def register(self, client_id: str, websocket: StatusSocket, principal: Principal) -> None:
        """Add a connection the caller has authenticated, and confirm the subscription.

        A session holds at most WS_MAX_SOCKETS_PER_SESSION sockets (BE-030):
        past that its oldest are closed with WS_SUPERSEDED (4001), on which
        clients do not reconnect -- a reconnect would evict the newest in turn,
        and two tabs of one session would close each other in a loop. The
        newest is the one a person is looking at; an old one may be a
        half-open TCP connection of a phone that left the WiFi, which would
        otherwise hold its slot.

        The evicted entries leave the registry and the newcomer joins it with
        no ``await`` in between, so two registrations of one session racing
        each other each see the other's socket and the cap holds.

        The ``subscribed`` frame tells the client to refetch its list: anything
        that changed between its last fetch and now was sent to nobody.
        """
        evicted = self._evict_oldest(principal.session_id)
        self._connections[client_id] = websocket
        self._principals[client_id] = principal
        logger.info(f"WebSocket {client_id} connected for user {principal.user_id}")
        await asyncio.gather(*(self._close(cid, sock, WS_SUPERSEDED) for cid, sock in evicted))
        await self._deliver(client_id, device_frame(WsEvent.SUBSCRIBED))

    def _evict_oldest(self, session_id: uuid.UUID) -> list[tuple[str, StatusSocket]]:
        """Unregister this session's oldest sockets until one more fits under the cap.

        Synchronous on purpose (see :meth:`register`).

        Returns:
            The evicted connections, still open, for the caller to close.
        """
        held = [cid for cid, who in self._principals.items() if who.session_id == session_id]
        excess = held[: max(0, len(held) - WS_MAX_SOCKETS_PER_SESSION + 1)]
        if excess:
            logger.warning(f"Session {session_id} is at its socket cap; closing {len(excess)}")
        evicted: list[tuple[str, StatusSocket]] = []
        for client_id in excess:
            self._principals.pop(client_id, None)
            websocket = self._connections.pop(client_id, None)
            if websocket is not None:
                evicted.append((client_id, websocket))
        return evicted

    def session_ids(self) -> set[uuid.UUID]:
        """The sessions that hold at least one open connection."""
        return {principal.session_id for principal in self._principals.values()}

    async def send(self, frame: dict[str, object], audience: Collection[uuid.UUID]) -> int:
        """Send one frame to every connection of these accounts, all at once."""
        if self._bus is not None:
            await self._bus.publish(WS_PUBSUB_CHANNEL, _encode_send(frame, audience))
            return len(audience)
        return await self._send_local(frame, audience)

    async def _send_local(self, frame: dict[str, object], audience: Collection[uuid.UUID]) -> int:
        """Deliver ``frame`` to matching local connections."""
        targets = [
            client_id
            for client_id, principal in list(self._principals.items())
            if principal.user_id in audience
        ]
        results = await asyncio.gather(*(self._deliver(client_id, frame) for client_id in targets))
        return sum(results)

    async def handle_bus_message(self, raw: str) -> int:
        """Apply one pub/sub message received from Redis to local sockets."""
        data = json.loads(raw)
        action = data.get("action")
        if action == "send":
            return await self._send_local(
                data["frame"], [uuid.UUID(uid) for uid in data.get("audience", [])]
            )
        if action == "close_user":
            keep = data.get("keep_session")
            target_uid = uuid.UUID(data["user_id"])
            keep_sid = uuid.UUID(keep) if keep else None
            return await self._close_where(
                lambda who: who.user_id == target_uid and who.session_id != keep_sid
            )
        if action == "close_sessions":
            sids = {uuid.UUID(sid) for sid in data.get("session_ids", [])}
            return await self._close_where(lambda who: who.session_id in sids)
        return 0

    async def close_user(self, user_id: uuid.UUID, keep_session: uuid.UUID | None = None) -> int:
        """Close every connection of an account but ``keep_session``'s (PLAY-054, SEC-015)."""
        if self._bus is not None:
            await self._bus.publish(WS_PUBSUB_CHANNEL, _encode_close_user(user_id, keep_session))
            return 0
        return await self._close_where(
            lambda who: who.user_id == user_id and who.session_id != keep_session
        )

    async def close_sessions(self, session_ids: Collection[uuid.UUID]) -> int:
        """Close every connection opened by one of these sessions."""
        if self._bus is not None:
            await self._bus.publish(WS_PUBSUB_CHANNEL, _encode_close_sessions(session_ids))
            return 0
        return await self._close_where(lambda who: who.session_id in session_ids)

    async def _close_where(self, chosen: Callable[[Principal], bool]) -> int:
        """Close, with 1008, every connection whose principal is ``chosen``."""
        targets = [client_id for client_id, who in list(self._principals.items()) if chosen(who)]
        # Together, not in turn (BE-030): each close waits up to
        # WS_SEND_TIMEOUT_SECONDS on a peer that stopped reading, so n frozen
        # sockets cost one timeout, not n.
        await asyncio.gather(*(self._drop(client_id, WS_POLICY_VIOLATION) for client_id in targets))
        return len(targets)

    async def _drop(self, client_id: str, code: int) -> None:
        """Unregister a connection, then close it, waiting at most WS_SEND_TIMEOUT_SECONDS."""
        websocket = self._connections.get(client_id)
        await self.disconnect(client_id)
        if websocket is not None:
            await self._close(client_id, websocket, code)

    @staticmethod
    async def _close(client_id: str, websocket: StatusSocket, code: int) -> None:
        """Close an already-unregistered socket, waiting at most WS_SEND_TIMEOUT_SECONDS."""
        try:
            await asyncio.wait_for(websocket.close(code=code), WS_SEND_TIMEOUT_SECONDS)
        except Exception:  # pylint: disable=broad-exception-caught
            logger.info(f"WebSocket {client_id} was already gone")

    async def disconnect(self, client_id: str) -> bool:
        """Drop a connection and remove it from the registry."""
        self._connections.pop(client_id, None)
        removed = self._principals.pop(client_id, None) is not None
        if removed:
            logger.info(f"WebSocket {client_id} disconnected")
        return removed

    async def _deliver(self, client_id: str, frame: dict[str, object]) -> int:
        """Send a frame to one connection; 1 if it arrived, 0 if the peer is gone or too slow."""
        websocket = self._connections.get(client_id)
        if websocket is None:
            return 0
        try:
            await asyncio.wait_for(websocket.send_json(frame), WS_SEND_TIMEOUT_SECONDS)
            return 1
        except asyncio.TimeoutError:
            logger.warning(f"Dropping WebSocket {client_id}: no frame sent in time")
            await self._drop(client_id, WS_TRY_AGAIN_LATER)
            return 0
        except Exception:  # pylint: disable=broad-exception-caught
            # Peer is gone; reap it so dead sockets do not accumulate.
            logger.info(f"Dropping dead WebSocket {client_id}")
            await self.disconnect(client_id)
            return 0
