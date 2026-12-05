"""WebSocket connection registry and status broadcasting."""

import uuid
from collections.abc import Collection
from datetime import datetime, timezone

from fastapi import WebSocket

from src.utils.constants import WsEvent
from src.utils.logger import get_logger

logger = get_logger("websocket_manager")

# Close code 1008, "policy violation": rejects an unauthenticated socket.
WS_POLICY_VIOLATION = 1008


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
    """

    def __init__(self) -> None:
        """Initialise an empty connection registry."""
        self._connections: dict[str, WebSocket] = {}
        # Account per connection, so one home's status never reaches another's dashboard.
        self._connection_users: dict[str, uuid.UUID] = {}

    async def register(self, client_id: str, websocket: WebSocket, user_id: uuid.UUID) -> None:
        """Add a connection the caller has authenticated, and confirm the subscription.

        The ``subscribed`` frame tells the client to refetch its list: anything
        that changed between its last fetch and now was sent to nobody.
        """
        self._connections[client_id] = websocket
        self._connection_users[client_id] = user_id
        logger.info(f"WebSocket {client_id} connected for user {user_id}")
        await self._deliver(client_id, device_frame(WsEvent.SUBSCRIBED))

    async def send(self, frame: dict[str, object], audience: Collection[uuid.UUID]) -> int:
        """Send one frame to every connection of these accounts.

        Returns:
            How many connections received it.
        """
        targets = [
            client_id
            for client_id, user_id in list(self._connection_users.items())
            if user_id in audience
        ]
        delivered = 0
        for client_id in targets:
            delivered += await self._deliver(client_id, frame)
        return delivered

    async def close_user(self, user_id: uuid.UUID) -> int:
        """Close every connection of an account, e.g. once it is deleted (PLAY-054).

        Returns:
            How many connections were closed.
        """
        targets = [
            client_id
            for client_id, owner in list(self._connection_users.items())
            if owner == user_id
        ]
        for client_id in targets:
            websocket = self._connections.get(client_id)
            await self.disconnect(client_id)
            if websocket is not None:
                try:
                    await websocket.close(code=WS_POLICY_VIOLATION)
                except Exception:  # pylint: disable=broad-exception-caught
                    logger.info(f"WebSocket {client_id} was already gone")
        return len(targets)

    async def disconnect(self, client_id: str) -> bool:
        """Drop a connection and remove it from the registry."""
        self._connections.pop(client_id, None)
        removed = self._connection_users.pop(client_id, None) is not None
        if removed:
            logger.info(f"WebSocket {client_id} disconnected")
        return removed

    async def _deliver(self, client_id: str, frame: dict[str, object]) -> int:
        """Send a frame to one connection; 1 if it arrived, 0 if the peer is gone."""
        websocket = self._connections.get(client_id)
        if websocket is None:
            return 0
        try:
            await websocket.send_json(frame)
            return 1
        except Exception:  # pylint: disable=broad-exception-caught
            # Peer is gone; reap it so dead sockets do not accumulate.
            logger.info(f"Dropping dead WebSocket {client_id}")
            await self.disconnect(client_id)
            return 0
