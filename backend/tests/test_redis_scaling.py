"""Tests for multi-worker Redis pub/sub and rate-limit backend hooks (BMD-5)."""

import uuid
from typing import Any

import pytest

from src.services.session_service import Principal
from src.services.websocket_manager import WS_PUBSUB_CHANNEL, WebSocketManager
from src.utils.constants import RateLimit
from src.utils.rate_limit import RateLimiter


class _FakeBus:
    def __init__(self) -> None:
        self.published: list[tuple[str, str]] = []

    async def publish(self, channel: str, message: str) -> int:
        self.published.append((channel, message))
        return 1


class _FakeSocket:
    def __init__(self) -> None:
        self.frames: list[Any] = []
        self.closed_codes: list[int] = []

    async def send_json(self, data: Any, /) -> None:
        self.frames.append(data)

    async def close(self, code: int = 1000) -> None:
        self.closed_codes.append(code)


class _FakeRateBackend:
    def __init__(self) -> None:
        self.hits: list[tuple[str, str, int, int]] = []
        self.cleared: list[tuple[str, str]] = []

    def hit(self, rule_name: str, key: str, limit: int, window_seconds: int) -> int:
        self.hits.append((rule_name, key, limit, window_seconds))
        return 0 if len(self.hits) <= limit else 5

    def clear(self, rule_name: str, key: str) -> None:
        self.cleared.append((rule_name, key))


@pytest.mark.asyncio
async def test_websocket_manager_publishes_and_applies_bus_messages() -> None:
    bus = _FakeBus()
    manager = WebSocketManager(bus=bus)
    user_id = uuid.uuid4()
    session_id = uuid.uuid4()
    sock = _FakeSocket()
    await manager.register("c1", sock, Principal(user_id=user_id, session_id=session_id))

    await manager.send({"type": "device_status"}, [user_id])
    assert len(bus.published) == 1
    channel, raw = bus.published[0]
    assert channel == WS_PUBSUB_CHANNEL

    delivered = await manager.handle_bus_message(raw)
    assert delivered == 1
    assert sock.frames[-1] == {"type": "device_status"}

    await manager.close_sessions([session_id])
    _, close_raw = bus.published[1]
    closed = await manager.handle_bus_message(close_raw)
    assert closed == 1
    assert sock.closed_codes == [1008]


def test_rate_limiter_delegates_to_backend_and_falls_back_in_memory() -> None:
    rule = RateLimit(name="test_rule", limit=1, window_seconds=60)
    backend = _FakeRateBackend()
    shared = RateLimiter(backend=backend)
    assert shared.hit(rule, "1.2.3.4") == 0
    assert shared.hit(rule, "1.2.3.4") == 5
    shared.clear(rule, "1.2.3.4")
    assert backend.cleared == [("test_rule", "1.2.3.4")]

    local = RateLimiter()
    assert local.hit(rule, "1.2.3.4") == 0
    assert local.hit(rule, "1.2.3.4") > 0
