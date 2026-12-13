"""Tests for /networks/* (invites, membership) and the network resolution rules of D1."""

import threading
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest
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
from src.services.membership_service import MemberNotFoundError, MembershipService
from src.services.network_record import InvalidNetworkNameError, NetworkRecordService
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
            new_network=True,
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


def _user_id(headers: dict[str, str]) -> str:
    """The user ID these headers authenticate as."""
    token = headers["Authorization"].removeprefix("Bearer ")
    subject: str = jwt.decode(token, options={"verify_signature": False})["sub"]
    return subject


def _networks_of(db: Session, headers: dict[str, str]) -> int:
    """How many networks the caller administers."""
    user_id = uuid.UUID(_user_id(headers))
    return int(
        db.execute(
            select(func.count()).select_from(WiFiNetwork).where(WiFiNetwork.user_id == user_id)
        ).scalar_one()
    )


def _status_of(client: TestClient, headers: dict[str, str], name: str) -> str:
    """The listed status of the device with this name on the caller's list."""
    listed = _content(client.get("/devices/list", headers=headers))
    return next(d["status"] for d in listed if d["device_name"] == name)  # type: ignore[union-attr]


class TestMembershipResolution:
    """D10: a phone stays in the network it belongs to (BE-023, BE-024)."""

    def test_a_member_who_signed_in_first_stays_joined_after_relaunch(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-024: sign in, then redeem, then relaunch: still in the admin's network."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, device_name="Member phone", install_id="m")

        register_device(
            client,
            member,
            device_name="Member phone",
            install_id="m",
            invite_code=create_invite(client, auth_headers),
        )
        register_device(client, member, device_name="Member phone", install_id="m")

        assert _names(client, auth_headers) == {"Admin phone", "Member phone"}
        assert _networks_of(db, member) == 0

    def test_joining_on_the_web_moves_the_phone_in(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-024 via POST /networks/join: the phone moves now and stays on re-register."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, device_name="Member phone", install_id="m")

        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )
        joined = _names(client, auth_headers)
        register_device(client, member, device_name="Member phone", install_id="m")

        assert joined == {"Admin phone", "Member phone"}
        assert _names(client, auth_headers) == joined
        assert _networks_of(db, member) == 0

    def test_joining_keeps_an_automatic_network_that_still_has_guests(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, device_name="Member phone", install_id="m")
        register_guest(client, member, device_name="Their guest")

        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        assert _names(client, auth_headers) == {"Admin phone", "Member phone"}
        assert _names(client, member) == {"Their guest"}
        assert _networks_of(db, member) == 1

    def test_joining_keeps_a_network_the_user_chose(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(
            client,
            member,
            device_name="Cabin tablet",
            install_id="t",
            wifi_mac=OTHER_MAC,
            network_name="Cabin",
            new_network=True,
        )

        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        assert _names(client, member) == {"Cabin tablet"}
        assert _networks_of(db, member) == 1

    def test_a_member_at_a_cafe_stays_in_the_network_but_is_not_listed(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-023 with D2: away from home the phone keeps its network, off the list until back."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        phone = register_device(
            client,
            member,
            device_name="Member phone",
            install_id="m",
            invite_code=create_invite(client, auth_headers),
        )
        home = db.get(Device, uuid.UUID(phone["device_id"])).wifi_id

        away = register_device(
            client,
            member,
            device_name="Member phone",
            install_id="m",
            wifi_mac=OTHER_MAC,
            network_name="Cafe",
        )
        listed_away = _names(client, auth_headers)
        register_device(client, member, device_name="Member phone", install_id="m")

        assert away["status"] == DeviceStatus.UNKNOWN.value
        assert db.get(Device, uuid.UUID(phone["device_id"])).wifi_id == home
        assert listed_away == {"Admin phone"}
        assert _status_of(client, auth_headers, "Member phone") == DeviceStatus.ONLINE.value
        assert _networks_of(db, member) == 0

    def test_the_admins_phone_at_a_cafe_stays_home_and_returns_to_the_list(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-023 as reproduced: one café register must not cost the admin their network."""
        phone = register_device(client, auth_headers, device_name="Admin phone", install_id="a")

        register_device(
            client,
            auth_headers,
            device_name="Admin phone",
            install_id="a",
            wifi_mac=OTHER_MAC,
            network_name="Cafe",
        )
        listed_away = _names(client, auth_headers)
        client.put(
            f"/devices/{phone['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        assert listed_away == set()
        assert _status_of(client, auth_headers, "Admin phone") == DeviceStatus.ONLINE.value
        assert _networks_of(db, auth_headers) == 1

    def test_a_members_new_phone_joins_their_network_from_anywhere(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """A user who belongs to a network never gets an automatic one of their own."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        tablet = register_device(
            client, member, device_name="Tablet", wifi_mac=OTHER_MAC, network_name="Cafe"
        )

        admin_network = db.get(Device, uuid.UUID(_admin_phone_id(client, auth_headers))).wifi_id
        assert tablet["status"] == DeviceStatus.UNKNOWN.value
        assert db.get(Device, uuid.UUID(tablet["device_id"])).wifi_id == admin_network
        assert _networks_of(db, member) == 0


def _admin_phone_id(client: TestClient, headers: dict[str, str]) -> str:
    """The ID of the device named "Admin phone" on the caller's list."""
    listed = _content(client.get("/devices/list", headers=headers))
    return next(d["device_id"] for d in listed if d["device_name"] == "Admin phone")  # type: ignore[union-attr]


def _admin_with_member(client: TestClient, admin: dict[str, str]) -> dict[str, str]:
    """Set up an admin's network with one member who has one phone; return the member."""
    register_device(client, admin, device_name="Admin phone")
    member = register_user(client)
    register_device(
        client,
        member,
        device_name="Member phone",
        install_id="m",
        invite_code=create_invite(client, admin),
    )
    return member


class TestMembers:
    """FEAT-002: the admin lists and removes members; a member can leave."""

    def test_the_admin_lists_members_with_their_device_counts(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        response = client.get("/networks/members", headers=auth_headers)

        content = _content(response)
        assert response.status_code == 200
        assert [(m["user_id"], m["device_count"]) for m in content] == [  # type: ignore[union-attr]
            (_user_id(member), 1)
        ]
        assert content[0]["email"].endswith("@example.com")  # type: ignore[index]

    def test_a_member_sees_no_members_of_a_network_they_do_not_run(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        assert _content(client.get("/networks/members", headers=member)) == []

    def test_removing_a_member_takes_their_devices_and_membership(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        response = client.delete(f"/networks/members/{_user_id(member)}", headers=auth_headers)
        register_device(client, member, device_name="Member phone", install_id="m")

        assert response.status_code == 200
        assert _content(response) == {"devices_removed": 1}
        assert _names(client, auth_headers) == {"Admin phone"}
        assert db.execute(select(func.count()).select_from(NetworkMember)).scalar_one() == 0

    def test_a_member_with_no_device_can_be_removed(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        member = register_user(client)
        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        response = client.delete(f"/networks/members/{_user_id(member)}", headers=auth_headers)

        assert _content(response) == {"devices_removed": 0}
        assert _content(client.get("/networks/members", headers=auth_headers)) == []

    def test_a_member_cannot_remove_anyone(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        response = client.delete(f"/networks/members/{_user_id(auth_headers)}", headers=member)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.MEMBER_NOT_FOUND.value]

    def test_another_admin_cannot_remove_this_networks_member(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        member = _admin_with_member(client, auth_headers)
        stranger = register_user(client)
        register_device(client, stranger, wifi_mac=OTHER_MAC, network_name="Elsewhere")
        stranger_id, member_id = uuid.UUID(_user_id(stranger)), uuid.UUID(_user_id(member))

        # Checked through the service first: an error response rolls the test
        # session back, which would hide whether anything was removed.
        with pytest.raises(MemberNotFoundError):
            MembershipService(db).remove_member(stranger_id, member_id)
        assert "Member phone" in _names(client, auth_headers)
        response = client.delete(f"/networks/members/{member_id}", headers=stranger)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.MEMBER_NOT_FOUND.value]

    def test_a_member_lists_the_networks_they_joined(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        content = _content(client.get("/networks/memberships", headers=member))

        assert [m["network_name"] for m in content] == ["Home-WiFi"]  # type: ignore[union-attr]
        assert _content(client.get("/networks/memberships", headers=auth_headers)) == []

    def test_a_member_leaves_and_their_phone_goes_with_them(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        member = _admin_with_member(client, auth_headers)
        wifi_id = _content(client.get("/networks/memberships", headers=member))[0]["wifi_id"]  # type: ignore[index]

        response = client.delete(f"/networks/memberships/{wifi_id}", headers=member)
        again = register_device(client, member, device_name="Member phone", install_id="m")

        assert response.status_code == 200
        assert _content(response) == {"devices_removed": 1}
        assert _names(client, auth_headers) == {"Admin phone"}
        # Belonging nowhere now, the phone gets a network of its own again.
        assert again["status"] == DeviceStatus.ONLINE.value
        assert _networks_of(db, member) == 1

    def test_leaving_a_network_one_does_not_belong_to_is_404(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)
        own = db.execute(select(WiFiNetwork.wifi_id)).scalar_one()

        response = client.delete(f"/networks/memberships/{own}", headers=auth_headers)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.MEMBER_NOT_FOUND.value]


class TestNetworkRecord:
    """FEAT-009: GET and PATCH /networks/current."""

    def test_the_admin_reads_the_network_record(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _admin_with_member(client, auth_headers)
        # A second band of the same SSID joins the network as another BSSID.
        register_device(client, auth_headers, wifi_mac=OTHER_MAC, install_id="band-2")

        response = client.get("/networks/current", headers=auth_headers)

        assert response.status_code == 200, response.text
        record = _content(response)
        assert set(record) == {  # type: ignore[arg-type]
            "wifi_id",
            "name",
            "ssid",
            "bssids",
            "is_admin",
            "member_count",
            "created_at",
        }
        assert record["name"] is None  # type: ignore[index]
        assert record["ssid"] == "Home-WiFi"  # type: ignore[index]
        assert record["bssids"] == sorted([VALID_MAC, OTHER_MAC])  # type: ignore[index]
        assert record["is_admin"] is True  # type: ignore[index]
        assert record["member_count"] == 1  # type: ignore[index]
        uuid.UUID(record["wifi_id"])  # type: ignore[index]
        datetime.fromisoformat(record["created_at"])  # type: ignore[index]

    def test_a_member_reads_the_network_they_joined(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)
        admin_view = _content(client.get("/networks/current", headers=auth_headers))

        response = client.get("/networks/current", headers=member)

        assert response.status_code == 200, response.text
        record = _content(response)
        assert record["wifi_id"] == admin_view["wifi_id"]  # type: ignore[index]
        assert record["is_admin"] is False  # type: ignore[index]

    def test_no_network_is_a_404_with_network_002(self, client: TestClient) -> None:
        loner = register_user(client)

        response = client.get("/networks/current", headers=loner)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.NO_NETWORK.value]

    def test_the_admin_renames_it_trimmed_and_the_ssid_stays(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)

        response = client.patch(
            "/networks/current", json={"name": "  Upstairs  "}, headers=auth_headers
        )

        assert response.status_code == 200, response.text
        record = _content(response)
        assert record["name"] == "Upstairs"  # type: ignore[index]
        assert record["ssid"] == "Home-WiFi"  # type: ignore[index]
        network = db.get(WiFiNetwork, uuid.UUID(record["wifi_id"]))  # type: ignore[index]
        assert network is not None and network.network_name == "Home-WiFi"
        reread = _content(client.get("/networks/current", headers=auth_headers))
        assert reread == record

    def test_a_renamed_network_still_adopts_its_other_band(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Adoption matches on the SSID, which a rename must not touch."""
        register_device(client, auth_headers)
        client.patch("/networks/current", json={"name": "Upstairs"}, headers=auth_headers)

        register_device(client, auth_headers, wifi_mac=OTHER_MAC, install_id="band-2")

        record = _content(client.get("/networks/current", headers=auth_headers))
        assert OTHER_MAC in record["bssids"]  # type: ignore[index]

    def test_a_member_may_not_rename_it(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)

        response = client.patch("/networks/current", json={"name": "Mine"}, headers=member)

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.NOT_NETWORK_ADMIN.value]
        admin_view = _content(client.get("/networks/current", headers=auth_headers))
        assert admin_view["name"] is None  # type: ignore[index]

    def test_renaming_without_a_network_is_a_404(self, client: TestClient) -> None:
        loner = register_user(client)

        response = client.patch("/networks/current", json={"name": "Home"}, headers=loner)

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.NO_NETWORK.value]

    @pytest.mark.parametrize(
        ("body", "code"),
        [
            ({"name": "   "}, ErrorCode.INVALID_FIELD_FORMAT),
            ({"name": ""}, ErrorCode.INVALID_FIELD_FORMAT),
            ({"name": "x" * 65}, ErrorCode.INVALID_FIELD_FORMAT),
            ({}, ErrorCode.MISSING_REQUIRED_FIELD),
        ],
    )
    def test_a_bad_name_is_a_validation_error(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        body: dict[str, str],
        code: ErrorCode,
    ) -> None:
        register_device(client, auth_headers)

        response = client.patch("/networks/current", json=body, headers=auth_headers)

        assert response.status_code == 422
        assert _codes(response) == [code.value]
        assert response.json()["errors"][0]["field"] == "name"

    def test_sixty_four_characters_are_accepted(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        response = client.patch("/networks/current", json={"name": "x" * 64}, headers=auth_headers)

        assert response.status_code == 200, response.text

    def test_the_service_refuses_a_bad_name_too(self, db: Session) -> None:
        """The domain rule holds without the HTTP schema in front of it."""
        with pytest.raises(InvalidNetworkNameError):
            NetworkRecordService(db).rename(uuid.uuid4(), " ")

    def test_both_need_a_signed_in_user(self, client: TestClient) -> None:
        assert client.get("/networks/current").status_code == 401
        assert client.patch("/networks/current", json={"name": "x"}).status_code == 401


def _rename(client: TestClient, headers: dict[str, str], name: str = "Upstairs") -> None:
    """Have the admin name their network."""
    response = client.patch("/networks/current", json={"name": name}, headers=headers)
    assert response.status_code == 200, response.text


class TestNetworkLabel:
    """The admin's name for the network shows wherever a network is named to a person."""

    def test_the_label_is_the_display_name_else_the_ssid(self) -> None:
        network = WiFiNetwork(network_name="Home-WiFi", display_name=None)
        assert network.label == "Home-WiFi"
        network.display_name = "Upstairs"
        assert network.label == "Upstairs"
        assert WiFiNetwork(network_name=None, display_name=None).label is None

    def test_the_label_in_sql_falls_back_to_the_ssid(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)

        assert db.execute(select(WiFiNetwork.label)).scalar_one() == "Home-WiFi"
        _rename(client, auth_headers)
        db.expire_all()
        assert db.execute(select(WiFiNetwork.label)).scalar_one() == "Upstairs"

    def test_an_invite_names_the_renamed_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        _rename(client, auth_headers)

        response = client.post("/networks/invites", headers=auth_headers)

        assert _content(response)["network_name"] == "Upstairs"  # type: ignore[index]

    def test_registering_names_the_renamed_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        _rename(client, auth_headers)

        owned = register_device(client, auth_headers, install_id="second")
        guest = register_guest(client, auth_headers)

        assert owned["network_name"] == "Upstairs"
        assert guest["network_name"] == "Upstairs"

    def test_joining_names_the_renamed_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        _rename(client, auth_headers)
        member = register_user(client)

        response = client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        assert _content(response)["network_name"] == "Upstairs"  # type: ignore[index]

    def test_memberships_name_the_renamed_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        member = _admin_with_member(client, auth_headers)
        _rename(client, auth_headers)

        content = _content(client.get("/networks/memberships", headers=member))

        assert [m["network_name"] for m in content] == ["Upstairs"]  # type: ignore[union-attr]

    def test_the_record_keeps_the_ssid_apart(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """``ssid`` is documented as the SSID, so a rename never reaches it."""
        register_device(client, auth_headers)
        _rename(client, auth_headers)

        record = _content(client.get("/networks/current", headers=auth_headers))

        assert (record["name"], record["ssid"]) == ("Upstairs", "Home-WiFi")  # type: ignore[index]
