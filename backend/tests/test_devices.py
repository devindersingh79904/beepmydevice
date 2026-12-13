"""Tests for /devices/* endpoints and DeviceService."""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from src.config import settings
from src.models.device import Device
from src.models.network_bssid import NetworkBssid
from src.models.wifi_network import WiFiNetwork
from src.utils.constants import (
    DEFAULT_MIN_APP_VERSION,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    OFFLINE_THRESHOLD_SECONDS,
    DeviceStatus,
    ErrorCode,
    WsEvent,
)
from tests.conftest import (
    OTHER_MAC,
    VALID_MAC,
    create_invite,
    device_payload,
    receive_frame,
    register_device,
    register_guest,
    register_user,
)


def _bssid_networks(db: Session, mac: str) -> set[uuid.UUID]:
    """Every network holding this BSSID, as first MAC or alias."""
    return set(
        db.execute(select(NetworkBssid.wifi_id).where(NetworkBssid.mac_address == mac)).scalars()
    )


def _rows_of_install(db: Session, install_id: str) -> int:
    """How many device rows hold this install id."""
    return int(
        db.execute(
            select(func.count()).select_from(Device).where(Device.install_id == install_id)
        ).scalar_one()
    )


def _codes(response: object) -> list[str]:
    """Return the error codes in a response body."""
    return [error["code"] for error in response.json()["errors"]]  # type: ignore[attr-defined]


def _content(response: object) -> object:
    """Return data.content from a response body."""
    return response.json()["data"]["content"]  # type: ignore[attr-defined]


class TestDeviceRegistration:
    """POST /devices/register."""

    def test_reinstall_updates_the_same_row(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """A reinstall keeps one row, even though the push token changed."""
        first = register_device(client, auth_headers, install_id="android-id-1")
        second = register_device(
            client,
            auth_headers,
            install_id="android-id-1",
            push_token="a-freshly-issued-token",
        )

        assert second["device_id"] == first["device_id"]

    def test_a_different_install_is_a_different_device(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        first = register_device(client, auth_headers, install_id="android-id-1")
        second = register_device(client, auth_headers, install_id="android-id-2")

        assert second["device_id"] != first["device_id"]

    def test_devices_without_a_push_token_do_not_collide(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Declining notifications must not merge every such phone into one row."""
        first = register_device(client, auth_headers, push_token="", install_id="android-id-1")
        second = register_device(client, auth_headers, push_token="", install_id="android-id-2")

        assert second["device_id"] != first["device_id"]

    def test_older_client_without_install_id_still_reregisters(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        first = register_device(client, auth_headers, push_token="stable-token")
        second = register_device(client, auth_headers, push_token="stable-token")

        assert second["device_id"] == first["device_id"]

    def test_roaming_to_the_other_band_keeps_one_network(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        first = register_device(client, auth_headers, install_id="android-id-1")
        second = register_device(
            client, auth_headers, install_id="android-id-1", wifi_mac=OTHER_MAC
        )

        assert second["device_id"] == first["device_id"]
        wifi_id = db.get(Device, uuid.UUID(first["device_id"])).wifi_id
        assert _bssid_networks(db, OTHER_MAC) == {wifi_id}
        assert _bssid_networks(db, VALID_MAC) == {wifi_id}
        assert db.execute(select(func.count()).select_from(WiFiNetwork)).scalar_one() == 1

    def test_a_different_ssid_leaves_the_device_home_as_unknown(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-023 (D10): not adopted as an alias, and no network is made for it."""
        first = register_device(client, auth_headers, install_id="android-id-1")
        home = db.get(Device, uuid.UUID(first["device_id"])).wifi_id
        away = register_device(
            client,
            auth_headers,
            install_id="android-id-1",
            wifi_mac=OTHER_MAC,
            network_name="Office",
        )

        assert away["status"] == DeviceStatus.UNKNOWN.value
        assert _bssid_networks(db, OTHER_MAC) == set()
        assert db.get(Device, uuid.UUID(first["device_id"])).wifi_id == home

    def test_new_network_moves_the_device_to_a_network_of_its_own(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """D10: "Use this WiFi as my network" is the only way to a further network."""
        first = register_device(client, auth_headers, install_id="android-id-1")
        home = db.get(Device, uuid.UUID(first["device_id"])).wifi_id
        moved = register_device(
            client,
            auth_headers,
            install_id="android-id-1",
            wifi_mac=OTHER_MAC,
            network_name="Office",
            new_network=True,
        )

        network = db.execute(
            select(WiFiNetwork).where(WiFiNetwork.mac_address == OTHER_MAC)
        ).scalar_one()
        assert moved["status"] == DeviceStatus.ONLINE.value
        assert network.wifi_id != home and network.auto_created is False
        assert db.get(Device, uuid.UUID(first["device_id"])).wifi_id == network.wifi_id

    def test_a_missing_ssid_is_never_adopted(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        first = register_device(client, auth_headers, install_id="android-id-1", network_name=None)
        home = db.get(Device, uuid.UUID(first["device_id"])).wifi_id
        register_device(
            client,
            auth_headers,
            install_id="android-id-1",
            wifi_mac=OTHER_MAC,
            network_name=None,
        )

        assert home not in _bssid_networks(db, OTHER_MAC)

    def test_another_phone_on_the_other_band_joins_the_same_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, install_id="android-id-1")
        register_device(client, auth_headers, install_id="android-id-1", wifi_mac=OTHER_MAC)
        register_guest(client, auth_headers, wifi_mac=VALID_MAC, device_name="Visitor")
        register_guest(client, auth_headers, wifi_mac=OTHER_MAC, device_name="Upstairs")

        response = client.get("/devices/list", headers=auth_headers)

        assert len(_content(response)) == 3

    def test_a_heartbeat_from_the_other_band_is_online(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers, install_id="android-id-1")
        register_device(client, auth_headers, install_id="android-id-1", wifi_mac=OTHER_MAC)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        assert _content(response)["status"] == DeviceStatus.ONLINE.value

    def test_a_guest_keeps_its_row_on_the_other_band(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, install_id="guest-install")

        moved = register_device(
            client,
            {"Authorization": f"Bearer {guest['device_token']}"},
            install_id="guest-install",
            wifi_mac=OTHER_MAC,
        )

        assert moved["device_id"] == guest["device_id"]
        assert moved["is_guest"] is True
        assert moved["device_token"]

    def test_a_guest_away_from_the_network_stays_in_it_as_unknown(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """Another SSID is not adopted; the guest keeps its row and reads as away."""
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, install_id="guest-install")

        moved = register_device(
            client,
            {"Authorization": f"Bearer {guest['device_token']}"},
            install_id="guest-install",
            wifi_mac=OTHER_MAC,
            network_name="Elsewhere",
        )

        assert moved["device_id"] == guest["device_id"]
        assert moved["status"] == DeviceStatus.UNKNOWN.value
        assert _bssid_networks(db, OTHER_MAC) == set()

    def test_a_guest_without_its_token_cannot_adopt_a_bssid(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """The install id alone never moves a guest; only its device token does."""
        register_device(client, auth_headers)
        register_guest(client, auth_headers, install_id="guest-install")

        response = client.post(
            "/devices/register",
            json=device_payload(install_id="guest-install", wifi_mac=OTHER_MAC),
        )

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_REQUIRED.value]

    def test_a_returning_guest_may_send_its_device_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, install_id="guest-install")

        again = register_device(
            client,
            {"Authorization": f"Bearer {guest['device_token']}"},
            install_id="guest-install",
        )

        assert again["device_id"] == guest["device_id"]

    def test_rejects_the_placeholder_bssid(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            "/devices/register",
            json=device_payload(wifi_mac="02:00:00:00:00:00"),
            headers=auth_headers,
        )

        assert response.status_code == 422

    def test_the_moved_row_is_the_only_one_listed(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, install_id="android-id-1")
        register_device(client, auth_headers, install_id="android-id-1", wifi_mac=OTHER_MAC)

        response = client.get("/devices/list", headers=auth_headers)

        assert len(_content(response)) == 1

    def test_rejoining_clears_an_unknown_status(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Registering here is evidence of being here."""
        device = register_device(client, auth_headers, install_id="android-id-1")
        client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )

        register_device(client, auth_headers, install_id="android-id-1", wifi_mac=OTHER_MAC)

        response = client.get("/devices/list", headers=auth_headers)
        assert _content(response)[0]["status"] == DeviceStatus.ONLINE.value

    def test_a_row_written_before_install_ids_is_adopted(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """The push token links an upgraded client to the row an older build wrote."""
        old = register_device(client, auth_headers, push_token="stable-token")
        upgraded = register_device(
            client, auth_headers, push_token="stable-token", install_id="android-id-1"
        )

        assert upgraded["device_id"] == old["device_id"]
        adopted = db.get(Device, uuid.UUID(old["device_id"]))
        assert adopted.install_id == "android-id-1"

    def test_an_install_id_alone_never_captures_a_guest_row(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-021 under B2: one row per install, but a claimed install id gets a fresh row.

        The old row's ID, device token and push token never reach the claimant.
        """
        register_device(client, auth_headers)
        victim = register_guest(
            client, auth_headers, install_id="guest-install", push_token="victim-token"
        )

        attacker = register_guest(
            client, auth_headers, install_id="guest-install", push_token="attacker-token"
        )
        stale = client.post(
            "/devices/register",
            json=device_payload(install_id="guest-install"),
            headers={"Authorization": f"Bearer {victim['device_token']}"},
        )

        assert attacker["device_id"] != victim["device_id"]
        assert db.get(Device, uuid.UUID(victim["device_id"])) is None
        assert _codes(stale) == [ErrorCode.INVITE_REQUIRED.value]
        assert _rows_of_install(db, "guest-install") == 1

    def test_registers_device_and_returns_id(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        content = register_device(client, auth_headers)

        assert uuid.UUID(content["device_id"])
        assert content["is_guest"] is False

    def test_creates_wifi_network_row_on_first_device(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)

        network = db.execute(
            select(WiFiNetwork).where(WiFiNetwork.mac_address == VALID_MAC)
        ).scalar_one()
        assert network.network_name == "Home-WiFi"

    def test_reuses_existing_wifi_network_for_same_mac(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        first = register_device(client, auth_headers, device_name="One")
        second = register_device(client, auth_headers, device_name="Two")

        wifi_ids = {
            db.get(Device, uuid.UUID(first["device_id"])).wifi_id,
            db.get(Device, uuid.UUID(second["device_id"])).wifi_id,
        }
        assert len(wifi_ids) == 1

    def test_rejects_unsupported_device_type_with_device_003(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            "/devices/register",
            json=device_payload(device_type="blackberry"),
            headers=auth_headers,
        )

        assert response.status_code == 422
        assert ErrorCode.INVALID_DEVICE_TYPE.value in _codes(response)

    def test_rejects_malformed_wifi_mac(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.post(
            "/devices/register",
            json=device_payload(wifi_mac="not-a-mac"),
            headers=auth_headers,
        )

        assert response.status_code == 422
        assert ErrorCode.INVALID_FIELD_FORMAT.value in _codes(response)

    def test_registers_guest_when_no_token_supplied(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        content = register_guest(client, auth_headers, device_name="Visitor")

        assert content["is_guest"] is True

    def test_guest_registration_returns_device_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        content = register_guest(client, auth_headers, device_name="Visitor")

        assert content["device_token"]

    def test_owned_registration_returns_null_device_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        content = register_device(client, auth_headers)

        assert content["device_token"] is None

    def test_rejects_present_but_invalid_token_instead_of_creating_guest(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """An expired session must not silently downgrade a device to a guest."""
        register_device(client, auth_headers)

        response = client.post(
            "/devices/register",
            json=device_payload(),
            headers={"Authorization": "Bearer garbage"},
        )

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_INVALID.value]

    def test_guest_cannot_register_against_unclaimed_network(self, client: TestClient) -> None:
        """A guest joins only by invite; it never creates an ownerless network."""
        response = client.post("/devices/register", json=device_payload())

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_REQUIRED.value]

    def test_guest_cannot_join_a_claimed_network_by_bssid_alone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """SEC-003: naming a claimed BSSID no longer adds a device to someone's network."""
        register_device(client, auth_headers)

        response = client.post("/devices/register", json=device_payload(device_name="Intruder"))

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.INVITE_REQUIRED.value]
        assert response.json()["errors"][0]["field"] == "invite_code"
        names = {
            d["device_name"] for d in _content(client.get("/devices/list", headers=auth_headers))
        }
        assert "Intruder" not in names

    def test_guest_device_has_null_user_id(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        device = db.get(Device, uuid.UUID(guest["device_id"]))
        assert device.user_id is None
        assert device.is_guest is True


class TestDeviceList:
    """GET /devices/list."""

    def test_returns_all_devices_on_network_including_guests(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """Scoped by network, not owner."""
        register_device(client, auth_headers, device_name="Mine")
        register_guest(client, auth_headers, device_name="Visitor")

        response = client.get("/devices/list", headers=auth_headers)

        names = {device["device_name"] for device in _content(response)}
        assert names == {"Mine", "Visitor"}

    def test_does_not_return_devices_from_another_network(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, device_name="Mine")
        stranger = register_user(client)
        register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.get("/devices/list", headers=auth_headers)

        names = {device["device_name"] for device in _content(response)}
        assert names == {"Mine"}

    def test_a_member_lists_the_network_they_belong_to(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """D12: any member sees the network's devices, not only its admin."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client, "member@example.com")
        register_device(
            client,
            member,
            device_name="Member phone",
            invite_code=create_invite(client, auth_headers),
        )

        response = client.get("/devices/list", headers=member)

        assert {d["device_name"] for d in _content(response)} == {"Admin phone", "Member phone"}

    def test_a_member_reads_a_device_but_cannot_remove_it(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        """D12: reading is for members; removing stays with the admin."""
        admin_phone = register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, invite_code=create_invite(client, auth_headers))

        detail = client.get(f"/devices/{admin_phone['device_id']}", headers=member)
        removal = client.delete(f"/devices/{admin_phone['device_id']}", headers=member)

        assert detail.status_code == 200
        assert removal.status_code == 403

    def test_a_stranger_cannot_read_a_device(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        phone = register_device(client, auth_headers)
        stranger = register_user(client)

        response = client.get(f"/devices/{phone['device_id']}", headers=stranger)

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.UNAUTHORIZED.value]

    def test_flags_guest_devices_with_is_guest(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, device_name="Mine")
        register_guest(client, auth_headers, device_name="Visitor")

        response = client.get("/devices/list", headers=auth_headers)

        flags = {device["device_name"]: device["is_guest"] for device in _content(response)}
        assert flags == {"Mine": False, "Visitor": True}

    def test_guest_device_token_cannot_list_devices(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.get(
            "/devices/list",
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_INVALID.value]

    def test_paginates_with_defaults(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        response = client.get("/devices/list", headers=auth_headers)

        pagination = response.json()["data"]["pagination"]
        assert pagination["current_page"] == 1
        assert pagination["page_size"] == DEFAULT_PAGE_SIZE

    def test_caps_limit_at_max_page_size(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.get(f"/devices/list?limit={MAX_PAGE_SIZE + 1}", headers=auth_headers)

        assert response.status_code == 422

    def test_response_nests_pagination_under_data(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        body = client.get("/devices/list", headers=auth_headers).json()

        assert "pagination" in body["data"]
        assert "pagination" not in body

    def test_never_exposes_push_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, push_token="super-secret-token")

        body = client.get("/devices/list", headers=auth_headers).text

        assert "super-secret-token" not in body


class TestHeartbeat:
    """PUT /devices/{device_id}/heartbeat."""

    def test_sets_status_online_and_updates_battery(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 42, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        content = _content(response)
        assert content["status"] == DeviceStatus.ONLINE.value
        assert content["battery_level"] == 42

    def test_sets_status_unknown_when_wifi_mac_changed(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )

        assert _content(response)["status"] == DeviceStatus.UNKNOWN.value

    def test_rejects_battery_level_above_100(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 101, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        assert response.status_code == 422
        assert ErrorCode.INVALID_FIELD_FORMAT.value in _codes(response)

    def test_broadcasts_status_change_over_websocket(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)

        with client.websocket_connect("/ws/status") as socket:
            socket.send_text(auth_headers["Authorization"].removeprefix("Bearer "))
            assert receive_frame(socket)["type"] == WsEvent.SUBSCRIBED.value
            client.put(
                f"/devices/{device['device_id']}/heartbeat",
                json={"battery_level": 77, "wifi_mac": VALID_MAC},
                headers=auth_headers,
            )
            frame = receive_frame(socket)

        assert frame["type"] == WsEvent.DEVICE_STATUS.value
        assert frame["device_id"] == device["device_id"]
        assert frame["status"] == DeviceStatus.ONLINE.value
        assert frame["battery"] == 77

    def test_accepts_guest_device_token(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.put(
            f"/devices/{guest['device_id']}/heartbeat",
            json={"battery_level": 60, "wifi_mac": VALID_MAC},
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 200

    def test_device_token_cannot_heartbeat_a_different_device(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        owned = register_device(client, auth_headers, device_name="Mine")
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.put(
            f"/devices/{owned['device_id']}/heartbeat",
            json={"battery_level": 60, "wifi_mac": VALID_MAC},
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.UNAUTHORIZED.value]


class TestDeviceRemoval:
    """DELETE /devices/{device_id}."""

    def test_removes_device(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.delete(f"/devices/{device['device_id']}", headers=auth_headers)

        assert response.status_code == 200
        assert db.get(Device, uuid.UUID(device["device_id"])) is None

    def test_cannot_remove_another_users_device(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device = register_device(client, auth_headers)
        stranger = register_user(client)
        register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.delete(f"/devices/{device['device_id']}", headers=stranger)

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.UNAUTHORIZED.value]

    def test_admin_can_remove_guest_on_their_network(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.delete(f"/devices/{guest['device_id']}", headers=auth_headers)

        assert response.status_code == 200
        assert db.get(Device, uuid.UUID(guest["device_id"])) is None

    def test_a_guest_device_token_cannot_remove_a_device(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phone = register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.delete(
            f"/devices/{phone['device_id']}",
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 401
        assert db.get(Device, uuid.UUID(phone["device_id"])) is not None

    def test_runs_no_sql_on_the_event_loop(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """R-010: the admin check loads the network inside run_blocking, never on the loop."""
        device = register_device(client, auth_headers)
        db.expire_all()
        on_loop: list[str] = []

        def record(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
            try:
                asyncio.get_running_loop()
            except RuntimeError:
                return
            on_loop.append(statement)

        event.listen(db.connection(), "before_cursor_execute", record)
        try:
            response = client.delete(f"/devices/{device['device_id']}", headers=auth_headers)
        finally:
            event.remove(db.connection(), "before_cursor_execute", record)

        assert response.status_code == 200
        assert on_loop == []


class TestStatusGoesStale:
    """A device that stops heartbeating must stop reading as ONLINE."""

    @staticmethod
    def _age(db: Session, device_id: str, seconds: int) -> None:
        """Backdate a device's last heartbeat."""
        device = db.get(Device, uuid.UUID(device_id))
        device.last_heartbeat = datetime.now(timezone.utc) - timedelta(seconds=seconds)
        db.flush()

    def test_reports_offline_once_the_heartbeat_window_passes(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        self._age(db, device["device_id"], OFFLINE_THRESHOLD_SECONDS + 1)

        response = client.get("/devices/list", headers=auth_headers)

        assert _content(response)[0]["status"] == DeviceStatus.OFFLINE.value

    def test_detail_agrees_with_the_list(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        self._age(db, device["device_id"], OFFLINE_THRESHOLD_SECONDS + 1)

        response = client.get(f"/devices/{device['device_id']}", headers=auth_headers)

        assert _content(response)["status"] == DeviceStatus.OFFLINE.value

    def test_stays_online_inside_the_window(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        self._age(db, device["device_id"], OFFLINE_THRESHOLD_SECONDS - 5)

        response = client.get("/devices/list", headers=auth_headers)

        assert _content(response)[0]["status"] == DeviceStatus.ONLINE.value

    def test_unknown_is_not_downgraded_to_offline(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )
        self._age(db, device["device_id"], OFFLINE_THRESHOLD_SECONDS + 1)

        response = client.get(f"/devices/{device['device_id']}", headers=auth_headers)

        # UNKNOWN is about membership, not liveness.
        assert _content(response)["status"] == DeviceStatus.UNKNOWN.value

    def test_a_device_that_never_heartbeat_is_offline(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        stored = db.get(Device, uuid.UUID(device["device_id"]))
        stored.last_heartbeat = None
        db.flush()

        response = client.get("/devices/list", headers=auth_headers)

        assert _content(response)[0]["status"] == DeviceStatus.OFFLINE.value


# R-002: a MAC must be the whole value. "$" also matches before a trailing
# newline, so a pattern used with .match let "02:00:00:00:00:00\n" through as
# an 18-character network MAC. Surrounding whitespace is rejected, not
# stripped: a BSSID is machine-reported, so whitespace means a malformed client.
MALFORMED_MACS = [
    f"{VALID_MAC}\n",
    "02:00:00:00:00:00\n",
    f" {VALID_MAC}",
    f"{VALID_MAC} ",
    f"\t{VALID_MAC}",
    f"{VALID_MAC}\r\n",
]
PLACEHOLDER_FORMS = [
    "02:00:00:00:00:00",
    "00:00:00:00:00:00",
    "ff:ff:ff:ff:ff:ff",
    "02-00-00-00-00-00",
]


class TestMacValidation:
    """The WiFi MAC is the trust boundary: only a well-formed, real BSSID passes."""

    @pytest.mark.parametrize("mac", MALFORMED_MACS + PLACEHOLDER_FORMS)
    def test_register_rejects(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mac: str
    ) -> None:
        response = client.post(
            "/devices/register", json=device_payload(wifi_mac=mac), headers=auth_headers
        )

        assert response.status_code == 422, response.text
        assert db.execute(select(func.count()).select_from(WiFiNetwork)).scalar_one() == 0

    @pytest.mark.parametrize("mac", MALFORMED_MACS + PLACEHOLDER_FORMS)
    def test_heartbeat_rejects(
        self, client: TestClient, auth_headers: dict[str, str], mac: str
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": mac},
            headers=auth_headers,
        )

        assert response.status_code == 422, response.text

    @pytest.mark.parametrize("mac", ["00:1a:2b:3c:4d:5e", "00-1A-2B-3C-4D-5E", "00-1a-2b-3c-4d-5e"])
    def test_lowercase_and_dash_forms_are_normalised(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mac: str
    ) -> None:
        device = register_device(client, auth_headers, wifi_mac=mac)

        heartbeat = client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": mac},
            headers=auth_headers,
        )

        assert _content(heartbeat)["status"] == DeviceStatus.ONLINE.value
        assert _bssid_networks(db, VALID_MAC)
        row = db.get(Device, uuid.UUID(device["device_id"]))
        assert row is not None and row.last_bssid == VALID_MAC


class TestMinAppVersion:
    """PLAY-045: registration tells the app the oldest version the API still serves."""

    def test_a_signed_in_registration_returns_it(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        assert register_device(client, auth_headers)["min_app_version"] == DEFAULT_MIN_APP_VERSION

    def test_a_guest_registration_returns_it(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)

        assert register_guest(client, auth_headers)["min_app_version"] == DEFAULT_MIN_APP_VERSION

    def test_it_follows_the_setting(
        self, client: TestClient, auth_headers: dict[str, str], monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "MIN_APP_VERSION", "2.1.0")

        assert register_device(client, auth_headers)["min_app_version"] == "2.1.0"


class TestNetworkAdminFlag:
    """FE-014: registration says whether the caller may scan this network."""

    def test_the_admin_is_told_so(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        assert register_device(client, auth_headers)["is_network_admin"] is True

    def test_a_member_is_not(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        register_device(client, auth_headers)
        member = register_user(client, "member@example.com")

        joined = register_device(client, member, invite_code=create_invite(client, auth_headers))

        assert joined["is_network_admin"] is False

    def test_a_guest_is_not(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        register_device(client, auth_headers)

        assert register_guest(client, auth_headers)["is_network_admin"] is False

    def test_it_matches_what_the_scan_endpoint_accepts(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        admin = register_device(client, auth_headers)
        member = register_user(client, "member@example.com")
        joined = register_device(client, member, invite_code=create_invite(client, auth_headers))
        body = {"wifi_mac": VALID_MAC, "devices": []}

        by_admin = client.post("/devices/scan", json=body, headers=auth_headers)
        by_member = client.post("/devices/scan", json=body, headers=member)

        assert (admin["is_network_admin"], by_admin.status_code) == (True, 200)
        assert (joined["is_network_admin"], by_member.status_code) == (False, 403)
