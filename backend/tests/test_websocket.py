"""/ws/status: who may subscribe, and which changes reach whom (BE-012, PLAY-054, D12).

A test only waits for a frame it knows is coming: the test client's receive
has no timeout. That a frame did *not* arrive is shown by the next one being
something else.
"""

import asyncio
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from starlette.testclient import WebSocketTestSession
from starlette.websockets import WebSocketDisconnect

from src.models.device import Device
from src.routes.websocket import push_offline_transitions
from src.services import websocket_manager
from src.services.session_service import Principal
from src.services.websocket_manager import (
    WS_POLICY_VIOLATION,
    WS_TRY_AGAIN_LATER,
    WebSocketManager,
    device_frame,
)
from src.utils.constants import OFFLINE_THRESHOLD_SECONDS, DeviceStatus, WsEvent
from tests.conftest import (
    VALID_MAC,
    create_invite,
    register_device,
    register_guest,
    register_user,
    shared_scope,
)

STATUS_PATH = "/ws/status"
PASSWORD = "CorrectHorse9"


def _token(headers: dict[str, str]) -> str:
    """The bare JWT from Authorization headers."""
    return headers["Authorization"].removeprefix("Bearer ")


def _subscribe(socket: WebSocketTestSession, headers: dict[str, str]) -> None:
    """Authenticate a socket and wait until it is registered."""
    socket.send_text(_token(headers))
    assert socket.receive_json()["type"] == WsEvent.SUBSCRIBED.value


def _next(socket: WebSocketTestSession) -> dict[str, Any]:
    """The next frame."""
    frame: dict[str, Any] = socket.receive_json()
    return frame


def _join(client: TestClient, admin: dict[str, str]) -> dict[str, str]:
    """A new account that redeemed the admin's invite (a member, D12)."""
    member = register_user(client)
    response = client.post(
        "/networks/join", json={"code": create_invite(client, admin)}, headers=member
    )
    assert response.status_code == 200, response.text
    return member


def _heartbeat(client: TestClient, headers: dict[str, str], device_id: str) -> None:
    response = client.put(
        f"/devices/{device_id}/heartbeat",
        json={"battery_level": 77, "wifi_mac": VALID_MAC},
        headers=headers,
    )
    assert response.status_code == 200, response.text


class TestSubscribe:
    """Who may open the socket."""

    def test_a_valid_token_is_subscribed(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, auth_headers)

    def test_a_malformed_token_is_refused(self, client: TestClient) -> None:
        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text("not-a-jwt")
            with pytest.raises(WebSocketDisconnect) as closed:
                socket.receive_json()
        assert closed.value.code == WS_POLICY_VIOLATION

    def test_a_deleted_accounts_token_is_refused(self, client: TestClient) -> None:
        """PLAY-054: the token is well-signed and unexpired, but nobody owns it."""
        doomed = register_user(client)
        other_session = dict(doomed)
        response = client.request(
            "DELETE", "/auth/account", json={"password": PASSWORD}, headers=doomed
        )
        assert response.status_code == 200, response.text

        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(_token(other_session))
            with pytest.raises(WebSocketDisconnect) as closed:
                socket.receive_json()
        assert closed.value.code == WS_POLICY_VIOLATION

    def test_deleting_the_account_closes_its_open_sockets(self, client: TestClient) -> None:
        doomed = register_user(client)
        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, doomed)

            client.request("DELETE", "/auth/account", json={"password": PASSWORD}, headers=doomed)

            with pytest.raises(WebSocketDisconnect) as closed:
                socket.receive_json()
        assert closed.value.code == WS_POLICY_VIOLATION


class TestAudience:
    """Every admin and member of the network hears its changes; nobody else (D12)."""

    def test_a_member_receives_the_admins_heartbeats(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)
        member = _join(client, auth_headers)

        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, member)
            _heartbeat(client, auth_headers, device["device_id"])

            frame = _next(socket)

        assert frame["type"] == WsEvent.DEVICE_STATUS.value
        assert frame["device_id"] == device["device_id"]
        assert frame["status"] == DeviceStatus.ONLINE.value
        assert frame["battery"] == 77

    def test_a_registration_reaches_the_admin_and_every_member(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        member = _join(client, auth_headers)

        with (
            client.websocket_connect(STATUS_PATH) as admin_socket,
            client.websocket_connect(STATUS_PATH) as member_socket,
        ):
            _subscribe(admin_socket, auth_headers)
            _subscribe(member_socket, member)
            guest = register_guest(client, auth_headers, device_name="Visitor")

            for socket in (admin_socket, member_socket):
                frame = _next(socket)
                assert frame["type"] == WsEvent.DEVICE_ADDED.value
                assert frame["device_id"] == guest["device_id"]

    def test_another_network_hears_nothing(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)
        stranger = register_user(client)

        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, stranger)
            _heartbeat(client, auth_headers, device["device_id"])
            own = register_device(client, stranger, wifi_mac="AA:BB:CC:DD:EE:01")

            frame = _next(socket)

        # Its own registration is the first thing it hears, not the heartbeat.
        assert frame["type"] == WsEvent.DEVICE_ADDED.value
        assert frame["device_id"] == own["device_id"]


class TestListChanges:
    """Removal, a move to another network and going quiet are pushed (BE-012)."""

    def test_a_removal_is_pushed(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, auth_headers)
            response = client.delete(f"/devices/{guest['device_id']}", headers=auth_headers)
            assert response.status_code == 200, response.text

            frame = _next(socket)

        assert frame["type"] == WsEvent.DEVICE_REMOVED.value
        assert frame["device_id"] == guest["device_id"]

    def test_a_phone_leaving_for_another_network_is_pushed_to_the_old_one(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """A guest phone signs in to its own account: the host's list loses the guest row."""
        register_device(client, auth_headers)
        register_guest(client, auth_headers, install_id="visitor-phone")
        visitor = register_user(client)

        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, auth_headers)
            register_device(client, visitor, install_id="visitor-phone")

            frame = _next(socket)

        assert frame["type"] == WsEvent.DEVICE_REMOVED.value

    def test_a_device_going_quiet_is_pushed_once(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        row = db.get(Device, uuid.UUID(device["device_id"]))
        assert row is not None
        row.last_heartbeat = datetime.now(timezone.utc) - timedelta(
            seconds=OFFLINE_THRESHOLD_SECONDS + 1
        )
        db.flush()

        with client.websocket_connect(STATUS_PATH) as socket:
            _subscribe(socket, auth_headers)
            swept = client.portal.call(push_offline_transitions, shared_scope(db))
            frame = _next(socket)
            again = client.portal.call(push_offline_transitions, shared_scope(db))

        assert (swept, again) == (1, 0)
        assert frame["type"] == WsEvent.DEVICE_STATUS.value
        assert frame["device_id"] == device["device_id"]
        assert frame["status"] == DeviceStatus.OFFLINE.value

    def test_a_heartbeat_after_going_quiet_is_online_again(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        row = db.get(Device, uuid.UUID(device["device_id"]))
        assert row is not None
        row.status = DeviceStatus.OFFLINE.value
        db.flush()

        _heartbeat(client, auth_headers, device["device_id"])

        listed = client.get("/devices/list", headers=auth_headers).json()["data"]["content"]
        assert [d["status"] for d in listed] == [DeviceStatus.ONLINE.value]


class _FakeSocket:
    """Stands in for a dashboard socket whose sends take ``delay`` seconds."""

    def __init__(self) -> None:
        self.delay = 0.0
        self.frames: list[dict[str, object]] = []
        self.closed_with: int | None = None

    async def send_json(self, frame: dict[str, object]) -> None:
        await asyncio.sleep(self.delay)
        self.frames.append(frame)

    async def close(self, code: int) -> None:
        self.closed_with = code


class TestSlowClient:
    """Reviewer M9: one slow dashboard must not stall the request that announces a change."""

    SLOW_SECONDS = 5.0

    def test_a_slow_socket_is_dropped_and_the_others_still_hear(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(websocket_manager, "WS_SEND_TIMEOUT_SECONDS", 0.05)
        user = uuid.uuid4()
        manager = WebSocketManager()
        slow, fast = _FakeSocket(), _FakeSocket()

        async def scenario() -> tuple[int, float]:
            # Slow first: a sequential send would wait it out before the fast one.
            for name, socket in (("slow", slow), ("fast", fast)):
                await manager.register(name, socket, Principal(user, uuid.uuid4()))  # type: ignore[arg-type]
            slow.delay = self.SLOW_SECONDS
            started = time.monotonic()
            delivered = await manager.send(device_frame(WsEvent.DEVICE_REMOVED), {user})
            return delivered, time.monotonic() - started

        delivered, elapsed = asyncio.run(scenario())

        assert delivered == 1
        assert elapsed < self.SLOW_SECONDS / 2
        assert [frame["type"] for frame in fast.frames][-1] == WsEvent.DEVICE_REMOVED.value
        assert slow.closed_with == WS_TRY_AGAIN_LATER
        assert len(manager.session_ids()) == 1
