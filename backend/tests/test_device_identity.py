"""B2: one physical install is exactly one device row, whatever happens to it.

Covers DB-001/BE-005 (uniqueness and races), DB-002/BE-002 (guest <-> owned),
BE-001 (sign-out), BE-003 (another account on the same phone), BE-004/DB-004
(a new install id), DB-003 (empty push token), BE-009/DB-005 (who is listed),
BE-010/DB-013 (paging), BE-007/DB-006 (SSID backfill) and BE-024 (redeeming
after having sent alerts).
"""

import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.models.user import User
from src.models.wifi_network import WiFiNetwork
from src.services.device_details import DeviceDetails
from src.services.factories import device_registrar
from src.utils.constants import (
    DEVICE_RETIRE_AFTER_DAYS,
    OFFLINE_THRESHOLD_SECONDS,
    DeviceStatus,
    ErrorCode,
)
from tests.conftest import (
    OTHER_MAC,
    VALID_MAC,
    PushRecorder,
    create_invite,
    device_payload,
    register_device,
    register_guest,
    register_user,
)

INSTALL = "install-1"
# Put down well past the offline threshold: asleep, not gone (BE-026).
ASLEEP = timedelta(seconds=OFFLINE_THRESHOLD_SECONDS + 5)
# Provably dead: past the retirement limit.
DEAD = timedelta(days=DEVICE_RETIRE_AFTER_DAYS, seconds=1)


def _codes(response: Any) -> list[str]:
    """Return the error codes in a response body."""
    return [error["code"] for error in response.json()["errors"]]


def _listed(client: TestClient, headers: dict[str, str], **params: int) -> list[dict[str, Any]]:
    """The caller's device list (one page)."""
    response = client.get("/devices/list", headers=headers, params=params)
    assert response.status_code == 200, response.text
    content: list[dict[str, Any]] = response.json()["data"]["content"]
    return content


def _rows(db: Session, **where: Any) -> list[Device]:
    """Device rows matching every column given."""
    db.expire_all()
    conditions = [getattr(Device, column) == value for column, value in where.items()]
    return list(db.execute(select(Device).where(*conditions)).scalars())


def _user_id(headers: dict[str, str]) -> uuid.UUID:
    """The user ID these headers authenticate as."""
    token = headers["Authorization"].removeprefix("Bearer ")
    return uuid.UUID(jwt.decode(token, options={"verify_signature": False})["sub"])


def _join(client: TestClient, admin: dict[str, str], member: dict[str, str]) -> Any:
    """Redeem a fresh invite to the admin's network as this signed-in user."""
    return client.post(
        "/networks/join", json={"code": create_invite(client, admin)}, headers=member
    )


class TestOneRowPerInstall:
    """Every way a phone re-registers ends in the same single row."""

    def test_sign_out_without_an_invite_leaves_the_owned_row_alone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-001 / FE-001: an old client re-registering tokenless makes no guest row."""
        owned = register_device(client, auth_headers, install_id=INSTALL, push_token="t")

        signed_out = client.post(
            "/devices/register", json=device_payload(install_id=INSTALL, push_token="t")
        )
        signed_in = register_device(client, auth_headers, install_id=INSTALL, push_token="t")

        assert _codes(signed_out) == [ErrorCode.INVITE_REQUIRED.value]
        assert signed_in["device_id"] == owned["device_id"]
        assert [row.is_guest for row in _rows(db, install_id=INSTALL)] == [False]
        assert len(_listed(client, auth_headers)) == 1

    def test_signing_out_and_joining_as_a_guest_replaces_the_owned_row(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        visitor = register_user(client)
        register_device(client, visitor, install_id=INSTALL, push_token="t")

        guest = register_guest(client, auth_headers, install_id=INSTALL, push_token="t")

        rows = _rows(db, install_id=INSTALL)
        assert [(row.device_id, row.is_guest) for row in rows] == [
            (uuid.UUID(guest["device_id"]), True)
        ]

    def test_signing_in_on_a_guest_phone_adopts_it_for_a_member(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-002 / DB-002: no client DELETE, no admin rights needed, one row."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        assert _join(client, auth_headers, member).status_code == 200
        guest = register_guest(
            client, auth_headers, install_id=INSTALL, push_token="t", device_name="Phone"
        )

        owned = register_device(
            client, member, install_id=INSTALL, push_token="t", device_name="Phone"
        )

        listed = [d for d in _listed(client, auth_headers) if d["device_name"] == "Phone"]
        assert [(d["device_id"], d["is_guest"]) for d in listed] == [(owned["device_id"], False)]
        assert owned["device_id"] != guest["device_id"]
        assert len(_rows(db, install_id=INSTALL)) == 1

    def test_signing_in_on_a_guest_phone_takes_a_non_member_out(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """A guest invite admitted the phone, not the account that later signs in on it."""
        register_device(client, auth_headers, device_name="Admin phone")
        register_guest(client, auth_headers, install_id=INSTALL, device_name="Phone")
        stranger = register_user(client)

        register_device(client, stranger, install_id=INSTALL, device_name="Phone")

        assert {d["device_name"] for d in _listed(client, auth_headers)} == {"Admin phone"}
        assert {d["device_name"] for d in _listed(client, stranger)} == {"Phone"}
        assert len(_rows(db, install_id=INSTALL)) == 1

    def test_a_second_account_on_the_same_phone_takes_the_row_over(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """BE-003: the first account neither lists nor beeps the phone any more."""
        first = register_device(client, auth_headers, install_id=INSTALL, push_token="t")
        other = register_user(client)

        second = register_device(client, other, install_id=INSTALL, push_token="t")
        beep = client.post(
            "/alerts/send", json={"device_ids": [first["device_id"]]}, headers=auth_headers
        )

        assert second["device_id"] != first["device_id"]
        assert _listed(client, auth_headers) == []
        assert [d["device_id"] for d in _listed(client, other)] == [second["device_id"]]
        assert _codes(beep) == [ErrorCode.NO_TARGET_DEVICES.value]
        assert mock_push.all_tokens == []

    def test_a_push_token_rotation_updates_the_row(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        first = register_device(client, auth_headers, install_id=INSTALL, push_token="old")

        again = register_device(client, auth_headers, install_id=INSTALL, push_token="new")

        assert again["device_id"] == first["device_id"]
        assert [row.push_token for row in _rows(db, install_id=INSTALL)] == ["new"]
        assert _rows(db, push_token="old") == []

    def test_a_push_token_names_one_phone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """DB-003: a new install arriving with an old row's token supersedes that row."""
        register_device(client, auth_headers, install_id="before", push_token="t")

        register_device(client, auth_headers, install_id="after", push_token="t")

        assert [row.install_id for row in _rows(db, push_token="t")] == ["after"]
        assert len(_listed(client, auth_headers)) == 1

    def test_an_empty_push_token_is_stored_as_null(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """DB-003: '' would collide under the unique index and skip every fallback."""
        device = register_device(client, auth_headers, install_id=INSTALL, push_token="  ")

        stored = db.get(Device, uuid.UUID(device["device_id"]))
        assert stored is not None and stored.push_token is None

    @pytest.mark.parametrize("token", ["../../x", "a/b", "a.b", "a%2Fb", "tok\n", "t" * 501])
    def test_a_malformed_push_token_is_refused(
        self, client: TestClient, auth_headers: dict[str, str], token: str
    ) -> None:
        """SEC-016: only the FCM/APNs charset; a '/' or '.' could steer the APNs path."""
        response = client.post(
            "/devices/register", json=device_payload(push_token=token), headers=auth_headers
        )

        assert response.status_code == 422
        assert [error["field"] for error in response.json()["errors"]] == ["push_token"]

    def test_an_fcm_shaped_push_token_is_accepted(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        token = "dQw4w9WgXcQ:APA91bH-x_Y" + "z" * 120
        device = register_device(client, auth_headers, push_token=token)

        stored = db.get(Device, uuid.UUID(device["device_id"]))
        assert stored is not None and stored.push_token == token

    def test_a_relaunch_without_a_push_token_keeps_the_row(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        first = register_device(client, auth_headers, install_id=INSTALL, push_token="")

        again = register_device(client, auth_headers, install_id=INSTALL, push_token="")

        assert again["device_id"] == first["device_id"]


class TestNewInstallId:
    """BE-004 / BE-026: a phone that comes back under a new install id.

    Only a provably dead row is taken for its old install: one silent for
    DEVICE_RETIRE_AFTER_DAYS. A phone that is merely asleep is never pruned.
    """

    @staticmethod
    def _silence(db: Session, device_id: str, silent_for: timedelta) -> None:
        """Make a row look like a phone that has sent no heartbeat for ``silent_for``."""
        row = db.get(Device, uuid.UUID(device_id))
        assert row is not None
        row.last_heartbeat = datetime.now(timezone.utc) - silent_for
        db.flush()

    def test_a_reinstall_supersedes_the_long_dead_row_of_the_same_phone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        old = register_device(client, auth_headers, install_id="before", device_name="Pixel")
        self._silence(db, old["device_id"], DEAD)

        new = register_device(client, auth_headers, install_id="after", device_name="Pixel")

        assert [d["device_id"] for d in _listed(client, auth_headers)] == [new["device_id"]]
        assert db.get(Device, uuid.UUID(old["device_id"])) is None

    def test_two_identical_phones_survive_while_one_sleeps(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-026: two family "Pixel 8"s on one account, each asleep in turn."""
        first = register_device(client, auth_headers, install_id="a", device_name="Pixel 8")
        self._silence(db, first["device_id"], ASLEEP)

        second = register_device(client, auth_headers, install_id="b", device_name="Pixel 8")
        self._silence(db, second["device_id"], ASLEEP)
        register_device(client, auth_headers, install_id="a", device_name="Pixel 8")

        listed = {d["device_id"] for d in _listed(client, auth_headers)}
        assert listed == {first["device_id"], second["device_id"]}

    def test_a_phone_silent_for_days_but_not_the_limit_is_kept(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        drawer = register_device(client, auth_headers, install_id="first", device_name="Pixel")
        self._silence(db, drawer["device_id"], DEAD - timedelta(days=1))

        register_device(client, auth_headers, install_id="second", device_name="Pixel")

        assert db.get(Device, uuid.UUID(drawer["device_id"])) is not None

    def test_an_identical_phone_that_is_alive_is_kept(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers, install_id="first", device_name="Pixel")

        register_device(client, auth_headers, install_id="second", device_name="Pixel")

        assert len(_listed(client, auth_headers)) == 2

    def test_another_accounts_identical_phone_is_kept(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        theirs = register_device(client, auth_headers, install_id="first", device_name="Pixel")
        self._silence(db, theirs["device_id"], DEAD)
        other = register_user(client)

        register_device(client, other, install_id="second", device_name="Pixel")

        assert db.get(Device, uuid.UUID(theirs["device_id"])) is not None

    def test_a_relaunch_never_prunes_a_quiet_phone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """Only an install's first registration looks for lookalikes."""
        quiet = register_device(client, auth_headers, install_id="first", device_name="Pixel")
        register_device(client, auth_headers, install_id="second", device_name="Pixel")
        self._silence(db, quiet["device_id"], DEAD)

        register_device(client, auth_headers, install_id="second", device_name="Pixel")

        assert db.get(Device, uuid.UUID(quiet["device_id"])) is not None


class TestConcurrentRegistration:
    """BE-005: two registrations of one install at once, on separate connections."""

    def test_two_threads_make_one_row(self, test_engine: Engine) -> None:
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

        def register(push_token: str) -> None:
            info = device_payload(install_id=f"race-{user_id.hex}", push_token=push_token)
            try:
                with factory() as session:
                    barrier.wait()
                    registration = device_registrar(session).register_device(
                        user_id, DeviceDetails(**info)
                    )
                    session.commit()
                    results.append(registration.device.device_id)
            except BaseException as exc:  # pylint: disable=broad-exception-caught
                errors.append(exc)

        threads = [
            threading.Thread(target=register, args=(f"token-{n}-{user_id.hex}",)) for n in (1, 2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        try:
            with factory() as check:
                rows = check.execute(
                    select(func.count()).select_from(Device).where(Device.user_id == user_id)
                ).scalar_one()
            assert errors == []
            assert len(results) == 2 and results[0] == results[1]
            assert rows == 1
        finally:
            with factory() as cleanup:
                cleanup.execute(delete(User).where(User.user_id == user_id))
                cleanup.commit()


class TestWhoIsListed:
    """BE-009 / D2 and BE-010: membership, not liveness; stable pages."""

    def test_a_device_that_left_is_not_listed_and_returns(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        phone = register_device(client, auth_headers, device_name="Phone")

        def beat(mac: str) -> None:
            client.put(
                f"/devices/{phone['device_id']}/heartbeat",
                json={"battery_level": 50, "wifi_mac": mac},
                headers=auth_headers,
            )

        beat(OTHER_MAC)
        away = _listed(client, auth_headers)
        beat(VALID_MAC)

        assert away == []
        assert [d["device_name"] for d in _listed(client, auth_headers)] == ["Phone"]

    def test_an_offline_device_stays_listed(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phone = register_device(client, auth_headers)
        TestNewInstallId._silence(db, phone["device_id"], ASLEEP)

        listed = _listed(client, auth_headers)

        assert [(d["device_id"], d["status"]) for d in listed] == [
            (phone["device_id"], DeviceStatus.OFFLINE.value)
        ]

    def test_the_total_counts_only_listed_devices(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        away = register_device(client, auth_headers)
        client.put(
            f"/devices/{away['device_id']}/heartbeat",
            json={"wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )

        response = client.get("/devices/list", headers=auth_headers)

        assert response.json()["data"]["pagination"]["total_count"] == 1

    def test_pages_neither_repeat_nor_skip_when_statuses_change(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """BE-010: stored status changing between page requests must not move rows."""
        ids = {register_device(client, auth_headers)["device_id"] for _ in range(5)}

        seen: list[str] = []
        for page in (1, 2, 3):
            batch = _listed(client, auth_headers, page=page, limit=2)
            seen += [d["device_id"] for d in batch]
            for row in _rows(db):
                row.status = (
                    DeviceStatus.OFFLINE.value
                    if row.status == DeviceStatus.ONLINE.value
                    else DeviceStatus.ONLINE.value
                )
            db.flush()

        assert sorted(seen) == sorted(ids)


class TestNetworkUpkeep:
    """BE-007 and BE-024."""

    def test_a_network_without_an_ssid_learns_it_and_then_adopts_the_other_band(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        register_device(client, auth_headers, install_id=INSTALL, network_name=None)
        register_device(client, auth_headers, install_id=INSTALL, network_name="Home")

        register_device(
            client, auth_headers, install_id="other", wifi_mac=OTHER_MAC, network_name="Home"
        )

        networks = list(db.execute(select(WiFiNetwork)).scalars())
        assert [network.network_name for network in networks] == ["Home"]
        assert len(_listed(client, auth_headers)) == 2

    def test_redeeming_after_sending_alerts_succeeds(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        """BE-024: the automatic network's alert history goes with it (DB-009 cascade)."""
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, install_id=INSTALL, device_name="Member phone")
        sent = client.post("/alerts/send", json={"device_ids": []}, headers=member)

        joined = _join(client, auth_headers, member)

        assert sent.status_code == 200
        assert joined.status_code == 200, joined.text
        assert (
            db.execute(
                select(func.count())
                .select_from(AlertLog)
                .where(AlertLog.sender_user_id == _user_id(member))
            ).scalar_one()
            == 0
        )
        assert {d["device_name"] for d in _listed(client, member)} == {
            "Admin phone",
            "Member phone",
        }

    def test_redeeming_by_registration_after_sending_alerts_succeeds(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers, device_name="Admin phone")
        member = register_user(client)
        register_device(client, member, install_id=INSTALL, device_name="Member phone")
        client.post("/alerts/send", json={"device_ids": []}, headers=member)

        response = client.post(
            "/devices/register",
            json=device_payload(
                install_id=INSTALL,
                device_name="Member phone",
                invite_code=create_invite(client, auth_headers),
            ),
            headers=member,
        )

        assert response.status_code == 201, response.text
        assert len(_listed(client, auth_headers)) == 2
