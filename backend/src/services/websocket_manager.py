"""WebSocket connection registry and status broadcasting."""

import asyncio
import uuid
from collections.abc import Callable, Collection
from datetime import datetime, timezone

from fastapi import WebSocket

from src.services.session_service import Principal
from src.utils.constants import WS_MAX_PENDING_CONNECTIONS, WS_SEND_TIMEOUT_SECONDS, WsEvent
from src.utils.logger import get_logger

logger = get_logger("websocket_manager")

# Close code 1008, "policy violation": rejects an unauthenticated socket.
WS_POLICY_VIOLATION = 1008
# Close code 1013, "try again later": drops a client too slow to read; it reconnects.
WS_TRY_AGAIN_LATER = 1013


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

    def __init__(self) -> None:
        """Initialise an empty connection registry."""
        self._connections: dict[str, WebSocket] = {}
        # Who per connection, so one home's status never reaches another's dashboard.
        self._principals: dict[str, Principal] = {}
        # Accepted sockets still waiting for their token.
        self._pending = 0

    def reserve_pending(self) -> bool:
        """Claim one of the unauthenticated slots; False when all are taken."""
        if self._pending >= WS_MAX_PENDING_CONNECTIONS:
            return False
        self._pending += 1
        return True

    def release_pending(self) -> None:
        """Give back a slot claimed by :meth:`reserve_pending`."""
        self._pending = max(0, self._pending - 1)

    async def register(self, client_id: str, websocket: WebSocket, principal: Principal) -> None:
        """Add a connection the caller has authenticated, and confirm the subscription.

        The ``subscribed`` frame tells the client to refetch its list: anything
        that changed between its last fetch and now was sent to nobody.
        """
        self._connections[client_id] = websocket
        self._principals[client_id] = principal
        logger.info(f"WebSocket {client_id} connected for user {principal.user_id}")
        await self._deliver(client_id, device_frame(WsEvent.SUBSCRIBED))

    def session_ids(self) -> set[uuid.UUID]:
        """The sessions that hold at least one open connection."""
        return {principal.session_id for principal in self._principals.values()}

    async def send(self, frame: dict[str, object], audience: Collection[uuid.UUID]) -> int:
        """Send one frame to every connection of these accounts, all at once.

        Each send is bounded by WS_SEND_TIMEOUT_SECONDS, so one slow client
        cannot stall the request that announced the change (M9).

        Returns:
            How many connections received it.
        """
        targets = [
            client_id
            for client_id, principal in list(self._principals.items())
            if principal.user_id in audience
        ]
        results = await asyncio.gather(*(self._deliver(client_id, frame) for client_id in targets))
        return sum(results)

    async def close_user(self, user_id: uuid.UUID, keep_session: uuid.UUID | None = None) -> int:
        """Close every connection of an account but ``keep_session``'s (PLAY-054, SEC-015).

        Returns:
            How many connections were closed.
        """
        return await self._close_where(
            lambda who: who.user_id == user_id and who.session_id != keep_session
        )

    async def close_sessions(self, session_ids: Collection[uuid.UUID]) -> int:
        """Close every connection opened by one of these sessions.

        Returns:
            How many connections were closed.
        """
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
        if websocket is None:
            return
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
