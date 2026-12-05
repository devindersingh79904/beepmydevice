"""DELETE /auth/account: an account and everything hanging off it go in one transaction."""

import uuid
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.models.discovered_device import DiscoveredDevice
from src.models.network_bssid import NetworkBssid
from src.models.network_invite import NetworkInvite
from src.models.network_member import NetworkMember
from src.models.user import User
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import AuthService
from src.utils.constants import MSG_PASSWORD_INCORRECT, ErrorCode
from tests.conftest import (
    OTHER_MAC,
    VALID_MAC,
    PushRecorder,
    create_invite,
    device_payload,
    register_device,
    register_user,
)

PASSWORD = "CorrectHorse9"


def _delete(client: TestClient, headers: dict[str, str], password: str = PASSWORD) -> Any:
    """Call DELETE /auth/account."""
    return client.request("DELETE", "/auth/account", json={"password": password}, headers=headers)


def _user_id(headers: dict[str, str]) -> uuid.UUID:
    """The user ID these headers authenticate as."""
    token = headers["Authorization"].removeprefix("Bearer ")
    return uuid.UUID(jwt.decode(token, options={"verify_signature": False})["sub"])


def _count(db: Session, model: Any, *conditions: Any) -> int:
    """How many rows of a model match every condition."""
    statement = select(func.count()).select_from(model).where(*conditions)
    return int(db.execute(statement).scalar_one())


def _populate(client: TestClient, owner: dict[str, str], other_admin: dict[str, str]) -> None:
    """Give the owner a network with a guest, a member, an invite, a scan and an alert,
    plus a phone of theirs on another admin's network."""
    register_device(client, owner, device_name="Owner phone", new_network=True)
    register_device(client, None, invite_code=create_invite(client, owner), device_name="Guest")
    member = register_user(client)
    register_device(
        client, member, device_name="Member phone", invite_code=create_invite(client, owner)
    )
    create_invite(client, owner)
    client.post(
        "/devices/scan",
        json={
            "wifi_mac": VALID_MAC,
            "devices": [{"ip_address": "192.168.1.9", "discovered_via": "MDNS"}],
        },
        headers=owner,
    )
    assert client.post("/alerts/send", json={"device_ids": []}, headers=owner).status_code == 200

    register_device(client, other_admin, device_name="Other phone", wifi_mac=OTHER_MAC)
    register_device(
        client,
        owner,
        device_name="Owner tablet",
        install_id="owner-tablet",
        wifi_mac=OTHER_MAC,
        invite_code=create_invite(client, other_admin),
    )


class TestDeleteAccount:
    """DELETE /auth/account."""

    def test_rejects_a_wrong_password_with_auth_001(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = _delete(client, auth_headers, password="NotIt12345")

        assert response.status_code == 401
        errors = response.json()["errors"]
        assert [(e["code"], e["field"], e["message"]) for e in errors] == [
            (ErrorCode.INVALID_CREDENTIALS.value, "password", MSG_PASSWORD_INCORRECT)
        ]

    def test_a_wrong_password_deletes_nothing(
        self, client: TestClient, db: Session, auth_headers: dict[str, str]
    ) -> None:
        """Service level, since a refused request rolls back the test's own setup."""
        register_device(client, auth_headers)
        user_id = _user_id(auth_headers)

        with pytest.raises(PermissionError):
            AuthService(db).delete_account(user_id, "NotIt12345")

        assert db.get(User, user_id) is not None
        assert _count(db, Device, Device.user_id == user_id) == 1

    def test_requires_a_user_token(self, client: TestClient) -> None:
        assert _delete(client, {}).status_code == 401

    def test_deletes_the_account_and_all_its_data(
        self, client: TestClient, db: Session, mock_push: PushRecorder
    ) -> None:
        owner, other_admin = register_user(client), register_user(client)
        _populate(client, owner, other_admin)
        owner_id = _user_id(owner)
        wifi_ids = list(
            db.execute(select(WiFiNetwork.wifi_id).where(WiFiNetwork.user_id == owner_id)).scalars()
        )
        assert mock_push.all_tokens and wifi_ids

        response = _delete(client, owner)

        assert response.status_code == 200
        assert response.json()["success"] is True
        on_owned = WiFiNetwork.wifi_id.in_(wifi_ids)
        assert _count(db, User, User.user_id == owner_id) == 0
        assert _count(db, WiFiNetwork, on_owned) == 0
        assert (
            _count(db, Device, or_(Device.wifi_id.in_(wifi_ids), Device.user_id == owner_id)) == 0
        )
        assert (
            _count(
                db,
                NetworkMember,
                or_(NetworkMember.wifi_id.in_(wifi_ids), NetworkMember.user_id == owner_id),
            )
            == 0
        )
        assert (
            _count(
                db,
                NetworkInvite,
                or_(NetworkInvite.wifi_id.in_(wifi_ids), NetworkInvite.created_by == owner_id),
            )
            == 0
        )
        assert _count(db, NetworkBssid, NetworkBssid.user_id == owner_id) == 0
        assert _count(db, DiscoveredDevice, DiscoveredDevice.wifi_id.in_(wifi_ids)) == 0
        assert (
            _count(
                db,
                AlertLog,
                or_(AlertLog.wifi_id.in_(wifi_ids), AlertLog.sender_user_id == owner_id),
            )
            == 0
        )

    def test_leaves_other_accounts_alone(
        self, client: TestClient, db: Session, mock_push: PushRecorder
    ) -> None:
        owner, other_admin = register_user(client), register_user(client)
        _populate(client, owner, other_admin)

        _delete(client, owner)

        names = client.get("/devices/list", headers=other_admin).json()["data"]["content"]
        assert [device["device_name"] for device in names] == ["Other phone"]

    def test_the_presented_token_stops_working(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _delete(client, auth_headers)

        after = client.get("/devices/list", headers=auth_headers)
        assert after.status_code == 401

    def test_every_other_session_of_the_account_ends_with_auth_003(
        self, client: TestClient
    ) -> None:
        """PLAY-050: a second session (e.g. the web dashboard) must not outlive the account."""
        email = f"user-{uuid.uuid4().hex[:12]}@example.com"
        phone = register_user(client, email)
        login = client.post("/auth/login", json={"email": email, "password": PASSWORD})
        other_session = {"Authorization": f"Bearer {login.json()['data']['content']['token']}"}

        _delete(client, phone)

        for response in (
            client.get("/devices/list", headers=other_session),
            client.post("/devices/register", json=device_payload(), headers=other_session),
            client.post("/alerts/send", json={"device_ids": []}, headers=other_session),
        ):
            assert response.status_code == 401
            assert [e["code"] for e in response.json()["errors"]] == [ErrorCode.TOKEN_INVALID.value]
