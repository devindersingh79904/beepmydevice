"""Tests for /networks/* (invites, membership) and the network resolution rules of D1."""

import threading
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from src.models.device import Device
from src.models.network_bssid import NetworkBssid
from src.models.network_invite import NetworkInvite
from src.models.network_member import NetworkMember
from src.models.user import User
from src.models.wifi_network import WiFiNetwork
from src.services.invite_service import normalize_invite_code
from src.services.network_service import NetworkService
from src.utils.constants import (
    INVITE_CODE_LENGTH,
    MAX_ACTIVE_INVITES_PER_NETWORK,
    MAX_BSSIDS_PER_NETWORK,
    DeviceStatus,
    ErrorCode,
)
from tests.conftest import (
    OTHER_MAC,
    VALID_MAC,
    create_invite,
    device_payload,
    register_device,
    register_guest,
    register_user,
)


def _codes(response: object) -> list[str]:
    """Return the error codes in a response body."""
    return [error["code"] for error in response.json()["errors"]]  # type: ignore[attr-defined]


def _content(response: object) -> object:
    """Return data.content from a response body."""
    return response.json()["data"]["content"]  # type: ignore[attr-defined]


def _names(client: TestClient, headers: dict[str, str]) -> set[str]:
    """Names on the caller's device list."""
    return {d["device_name"] for d in _content(client.get("/devices/list", headers=headers))}


class TestInviteEndpoints:
    """POST/GET/DELETE /networks/invites and POST /networks/join."""

    def test_admin_creates_an_invite_with_a_code(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        response = client.post("/networks/invites", headers=auth_headers)

        assert response.status_code == 201
        content = _content(response)
        assert len(normalize_invite_code(content["code"])) == INVITE_CODE_LENGTH
        assert content["network_name"] == "Home-WiFi"
        expires = datetime.fromisoformat(content["expires_at"])
        assert expires > datetime.now(timezone.utc)

    def test_the_code_is_stored_only_as_a_hash(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)

        stored = db.execute(select(NetworkInvite.code_hash)).scalars().all()

        assert len(stored) == 1
        assert normalize_invite_code(code) not in stored[0]
        assert code not in stored[0]

    def test_a_user_without_a_network_cannot_invite(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post("/networks/invites", headers=auth_headers)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.NO_NETWORK_TO_INVITE.value]

    def test_the_list_shows_open_invites_without_codes(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)

        response = client.get("/networks/invites", headers=auth_headers)

        assert len(_content(response)) == 1
        assert code not in response.text

    def test_open_invites_are_capped(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        for _ in range(MAX_ACTIVE_INVITES_PER_NETWORK):
            create_invite(client, auth_headers)

        response = client.post("/networks/invites", headers=auth_headers)

        assert response.status_code == 409
        assert _codes(response) == [ErrorCode.TOO_MANY_INVITES.value]

    def test_a_revoked_invite_admits_nobody(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        created = _content(client.post("/networks/invites", headers=auth_headers))

        revoked = client.delete(f"/networks/invites/{created['invite_id']}", headers=auth_headers)
        response = client.post(
            "/devices/register", json=device_payload(invite_code=created["code"])
        )

        assert revoked.status_code == 200
        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_INVALID.value]
        assert _content(client.get("/networks/invites", headers=auth_headers)) == []

    def test_cannot_revoke_another_admins_invite(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        created = _content(client.post("/networks/invites", headers=auth_headers))
        stranger = register_user(client)
        register_device(client, stranger, wifi_mac=OTHER_MAC)

        response = client.delete(f"/networks/invites/{created['invite_id']}", headers=stranger)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.INVITE_NOT_FOUND.value]

    def test_an_invite_is_single_use(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)
        register_device(client, None, invite_code=code, device_name="First")

        response = client.post(
            "/devices/register", json=device_payload(invite_code=code, device_name="Second")
        )

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_INVALID.value]

    def test_an_expired_invite_admits_nobody(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)
        invite = db.execute(select(NetworkInvite)).scalar_one()
        invite.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.flush()

        response = client.post("/devices/register", json=device_payload(invite_code=code))

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_INVALID.value]

    def test_a_code_is_accepted_however_it_is_typed(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)

        guest = register_device(client, None, invite_code=f"  {code.lower().replace('-', ' ')} ")

        assert guest["is_guest"] is True

    def test_a_signed_in_user_joins_with_a_code(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)

        response = client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )
        register_device(client, member, device_name="Member phone")

        assert response.status_code == 200
        assert _content(response)["network_name"] == "Home-WiFi"
        assert _names(client, auth_headers) == {"Admin phone", "Member phone"}
        assert db.execute(select(func.count()).select_from(NetworkMember)).scalar_one() == 1

    def test_join_rejects_a_bad_code(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post("/networks/join", json={"code": "AAAAA-AAAAA"}, headers=auth_headers)

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_INVALID.value]

    def test_a_guest_device_token_cannot_create_invites(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers)

        response = client.post(
            "/networks/invites", headers={"Authorization": f"Bearer {guest['device_token']}"}
        )

        assert response.status_code == 401


class TestGuestInvites:
    """A guest with no account joins only by invite."""

    def test_the_register_response_names_the_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        guest = register_guest(client, auth_headers)

        assert guest["network_name"] == "Home-WiFi"
        assert guest["status"] == DeviceStatus.ONLINE.value

    def test_an_invited_guest_elsewhere_joins_but_reads_unknown(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """The invite admits the phone; it is not on the network until it is home."""
        register_device(client, auth_headers)

        guest = register_guest(client, auth_headers, wifi_mac=OTHER_MAC, network_name="Cafe")

        assert guest["status"] == DeviceStatus.UNKNOWN.value

    def test_a_removed_guest_cannot_rejoin_with_its_old_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """SEC-003: removal sticks; only a new invite brings the guest back."""
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, install_id="guest-install")
        client.delete(f"/devices/{guest['device_id']}", headers=auth_headers)

        response = client.post(
            "/devices/register",
            json=device_payload(install_id="guest-install"),
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_REQUIRED.value]

    def test_a_removed_guest_returns_with_a_new_invite(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")
        client.delete(f"/devices/{guest['device_id']}", headers=auth_headers)

        register_guest(client, auth_headers, device_name="Visitor")

        assert "Visitor" in _names(client, auth_headers)


class TestMemberRemoval:
    """An admin removes an invited member; the member cannot come back uninvited."""

    def test_removing_a_members_device_revokes_the_membership(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        phone = register_device(
            client,
            member,
            device_name="Member phone",
            install_id="member-install",
            invite_code=create_invite(client, auth_headers),
        )

        client.delete(f"/devices/{phone['device_id']}", headers=auth_headers)
        register_device(client, member, device_name="Member phone", install_id="member-install")

        assert db.execute(select(func.count()).select_from(NetworkMember)).scalar_one() == 0
        assert _names(client, auth_headers) == {"Admin phone"}

    def test_a_removed_member_rejoins_only_with_a_new_invite(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        phone = register_device(
            client,
            member,
            device_name="Member phone",
            invite_code=create_invite(client, auth_headers),
        )
        client.delete(f"/devices/{phone['device_id']}", headers=auth_headers)

        register_device(
            client,
            member,
            device_name="Member phone",
            invite_code=create_invite(client, auth_headers),
        )

        assert _names(client, auth_headers) == {"Admin phone", "Member phone"}


class TestNetworkResolution:
    """BSSID resolution is scoped to the caller: BE-008, DB-007, DB-008."""

    def test_the_dashboard_network_does_not_follow_heartbeats(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """BE-008: with two owned networks, the list stays on the first."""
        home = register_device(client, auth_headers, device_name="Home phone", install_id="a")
        register_device(
            client,
            auth_headers,
            device_name="Office phone",
            install_id="b",
            wifi_mac=OTHER_MAC,
            network_name="Office",
        )
        client.put(
            f"/devices/{home['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        first = _names(client, auth_headers)
        client.put(
            f"/devices/{home['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        assert first == {"Home phone"}
        assert _names(client, auth_headers) == first

    def test_one_admin_never_holds_a_bssid_twice(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """DB-007: a BSSID is one network's, per admin, across first MACs and aliases."""
        register_device(client, auth_headers, install_id="a")
        register_device(client, auth_headers, install_id="a", wifi_mac=OTHER_MAC)
        register_device(client, auth_headers, install_id="b", wifi_mac=OTHER_MAC)

        rows = db.execute(select(NetworkBssid).where(NetworkBssid.mac_address == OTHER_MAC)).all()

        assert len(rows) == 1
        assert db.execute(select(func.count()).select_from(WiFiNetwork)).scalar_one() == 1

    def test_aliases_per_network_are_capped(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, install_id="a")
        for index in range(MAX_BSSIDS_PER_NETWORK + 1):
            mac = f"AA:BB:CC:00:00:{index:02X}"
            register_device(client, auth_headers, install_id="a", wifi_mac=mac)

        counts = db.execute(
            select(func.count()).select_from(NetworkBssid).group_by(NetworkBssid.wifi_id)
        ).scalars()

        assert max(counts) == MAX_BSSIDS_PER_NETWORK

    def test_creating_the_same_network_twice_returns_the_first(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """DB-008: the losing insert is a no-op and a re-select, never an IntegrityError."""
        register_device(client, auth_headers)
        user_id = db.execute(select(WiFiNetwork.user_id)).scalar_one()
        service = NetworkService(db)

        first = service.create_network(user_id, VALID_MAC, "Home-WiFi")
        second = service.create_network(user_id, VALID_MAC, "Home-WiFi")

        assert first.wifi_id == second.wifi_id
        assert db.execute(select(func.count()).select_from(WiFiNetwork)).scalar_one() == 1

    def test_concurrent_first_registrations_make_one_network(self, test_engine: Engine) -> None:
        """DB-008: two sessions racing on an unseen BSSID; both succeed, one network results."""
        factory = sessionmaker(bind=test_engine, autoflush=False)
        user_id = uuid.uuid4()
        with factory() as setup:
            setup.add(
                User(user_id=user_id, email=f"race-{user_id.hex}@example.com", password_hash="x")
            )
            setup.commit()

        barrier = threading.Barrier(2)
        results: list[uuid.UUID] = []
        errors: list[BaseException] = []

        def race() -> None:
            try:
                with factory() as session:
                    barrier.wait()
                    network = NetworkService(session).create_network(user_id, VALID_MAC, "Home")
                    session.commit()
                    results.append(network.wifi_id)
            except BaseException as exc:  # pylint: disable=broad-exception-caught
                errors.append(exc)

        threads = [threading.Thread(target=race) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        try:
            assert errors == []
            assert len(results) == 2 and results[0] == results[1]
        finally:
            with factory() as cleanup:
                cleanup.execute(delete(User).where(User.user_id == user_id))
                cleanup.commit()

    def test_a_device_row_is_never_moved_by_a_foreign_heartbeat(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        before = db.get(Device, uuid.UUID(device["device_id"])).wifi_id
        friend = register_user(client)
        register_device(client, friend, wifi_mac=OTHER_MAC)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )

        assert _content(response)["status"] == DeviceStatus.UNKNOWN.value
        db.expire_all()
        assert db.get(Device, uuid.UUID(device["device_id"])).wifi_id == before
