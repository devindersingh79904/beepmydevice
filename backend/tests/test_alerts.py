"""Tests for /alerts/* endpoints and AlertService."""

import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.config import settings
from src.routes import alerts as alerts_route
from src.routes.websocket import PERIODIC_TASKS, prune_alert_history
from src.utils.rate_limit import IntervalGate
from src.services import notification_service
from src.services.notification_service import NotificationService
from src.utils.constants import (
    ALERT_LOG_PRUNE_INTERVAL_SECONDS,
    ALERT_LOG_RETENTION_DAYS,
    ALERT_PUSH_TTL_SECONDS,
    OFFLINE_THRESHOLD_SECONDS,
    PERIODIC_TASK_INTERVAL_SECONDS,
    PUSH_MAX_RETRIES,
    PUSH_RETRY_BACKOFF_SECONDS,
    PUSH_TARGET_WORST_CASE_SECONDS,
    PUSH_TIMEOUT_SECONDS,
    SECONDS_PER_HOUR,
    AlertStatus,
    DeviceStatus,
    ErrorCode,
)
from tests.conftest import (
    OTHER_MAC,
    create_invite,
    VALID_MAC,
    PushRecorder,
    register_device,
    register_guest,
    register_user,
    shared_scope,
)


def _codes(response: object) -> list[str]:
    """Return the error codes in a response body."""
    return [error["code"] for error in response.json()["errors"]]  # type: ignore[attr-defined]


def _content(response: object) -> dict:
    """Return data.content from a response body."""
    return response.json()["data"]["content"]  # type: ignore[attr-defined]


def _set_status(db: Session, device_id: str, status: DeviceStatus) -> None:
    """Force a device's status, standing in for a missed or foreign heartbeat."""
    device = db.get(Device, uuid.UUID(device_id))
    device.status = status.value
    db.flush()


class TestAlertAuthorization:
    """The three checks that gate every send."""

    def test_rejects_target_on_another_network_with_alert_001(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        mine = register_device(client, auth_headers, device_name="Mine")
        stranger = register_user(client)
        theirs = register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.post(
            "/alerts/send",
            json={"device_ids": [mine["device_id"], theirs["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 400
        assert _codes(response) == [ErrorCode.DIFFERENT_WIFI_NETWORKS.value]
        assert mock_push.all_tokens == []

    def test_allows_guest_target_that_sender_does_not_own(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """Ownership is not required of targets -- guests have no owner at all."""
        register_device(client, auth_headers, device_name="Mine")
        guest = register_guest(
            client, auth_headers, device_name="Visitor", push_token="guest-token"
        )

        response = client.post(
            "/alerts/send",
            json={"device_ids": [guest["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 200
        assert "guest-token" in mock_push.all_tokens

    def test_guest_device_token_cannot_send_at_all(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """A guest holds no user token, so it fails authentication."""
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.post(
            "/alerts/send",
            json={"device_ids": []},
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert response.status_code == 403
        assert mock_push.all_tokens == []

    def test_rejects_guest_sender_with_alert_005(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")

        response = client.post(
            "/alerts/send",
            json={"device_ids": []},
            headers={"Authorization": f"Bearer {guest['device_token']}"},
        )

        assert _codes(response) == [ErrorCode.GUEST_CANNOT_SEND.value]

    def test_rejects_targets_on_different_wifi_with_alert_001(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        mine = register_device(client, auth_headers, device_name="Mine")
        stranger = register_user(client)
        theirs = register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.post(
            "/alerts/send",
            json={"device_ids": [theirs["device_id"], mine["device_id"]]},
            headers=auth_headers,
        )

        assert _codes(response) == [ErrorCode.DIFFERENT_WIFI_NETWORKS.value]

    def test_rejects_non_admin_sender_with_alert_003(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        mine = register_device(client, auth_headers, device_name="Mine")
        stranger = register_user(client)
        register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        # A real user and a single network, but not one they administer.
        response = client.post(
            "/alerts/send",
            json={"device_ids": [mine["device_id"]]},
            headers=stranger,
        )

        assert response.status_code == 403
        assert _codes(response) == [ErrorCode.PERMISSION_DENIED.value]
        assert mock_push.all_tokens == []

    def test_aborts_entire_send_when_one_target_fails_authorization(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """No partial delivery: one bad target rejects the whole request."""
        good = register_device(client, auth_headers, push_token="reachable-token")
        stranger = register_user(client)
        bad = register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.post(
            "/alerts/send",
            json={"device_ids": [good["device_id"], bad["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 400
        assert mock_push.all_tokens == []

    def test_rejects_device_marked_unknown_after_network_change(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        device = register_device(client, auth_headers)
        client.put(
            f"/devices/{device['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": OTHER_MAC},
            headers=auth_headers,
        )

        response = client.post(
            "/alerts/send",
            json={"device_ids": [device["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 400
        assert _codes(response) == [ErrorCode.NO_TARGET_DEVICES.value]
        assert mock_push.all_tokens == []

    # -- D1: a reported BSSID alone never puts anyone in another's group ----

    def test_pre_claiming_a_bssid_gains_the_attacker_nothing(
        self, client: TestClient, mock_push: PushRecorder
    ) -> None:
        """SEC-001: the attacker registers the victim's BSSID first; the victim is unaffected."""
        attacker = register_user(client, "attacker@example.com")
        register_device(client, attacker, device_name="Attacker phone", push_token="atk")
        victim = register_user(client, "victim@example.com")
        target = register_device(client, victim, device_name="Victim phone", push_token="vic")

        # Reads first: a rejected request rolls back the test's shared session.
        attacker_list = client.get("/devices/list", headers=attacker).json()["data"]["content"]
        victim_list = client.get("/devices/list", headers=victim).json()["data"]["content"]
        everyone = client.post("/alerts/send", json={"device_ids": []}, headers=attacker)
        named = client.post(
            "/alerts/send", json={"device_ids": [target["device_id"]]}, headers=attacker
        )

        assert {d["device_name"] for d in attacker_list} == {"Attacker phone"}
        assert {d["device_name"] for d in victim_list} == {"Victim phone"}
        assert named.status_code == 403
        assert _codes(named) == [ErrorCode.PERMISSION_DENIED.value]
        assert everyone.status_code == 200
        assert "vic" not in mock_push.all_tokens

    def test_the_victim_still_alerts_their_own_devices_after_a_pre_claim(
        self, client: TestClient, mock_push: PushRecorder
    ) -> None:
        attacker = register_user(client, "attacker@example.com")
        register_device(client, attacker, push_token="atk")
        victim = register_user(client, "victim@example.com")
        target = register_device(client, victim, push_token="vic")

        response = client.post(
            "/alerts/send", json={"device_ids": [target["device_id"]]}, headers=victim
        )

        assert response.status_code == 200
        assert mock_push.all_tokens == ["vic"]

    def test_a_visitor_does_not_join_the_hosts_network(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """BE-006: a signed-in visitor at a friend's BSSID gets no view of the friend's group."""
        host_phone = register_device(client, auth_headers, device_name="Host", push_token="host")
        visitor = register_user(client, "visitor@example.com")
        register_device(client, visitor, device_name="Home", install_id="v", wifi_mac=OTHER_MAC)
        register_device(client, visitor, device_name="Home", install_id="v", wifi_mac=VALID_MAC)

        host_list = client.get("/devices/list", headers=auth_headers).json()["data"]["content"]
        response = client.post(
            "/alerts/send", json={"device_ids": [host_phone["device_id"]]}, headers=visitor
        )

        assert _codes(response) == [ErrorCode.PERMISSION_DENIED.value]
        assert {d["device_name"] for d in host_list} == {"Host"}
        assert mock_push.all_tokens == []

    def test_an_invited_member_may_alert_the_network(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """D12: membership, not administration, is the sender check."""
        admin_phone = register_device(client, auth_headers, push_token="admin")
        member = register_user(client, "member@example.com")
        member_phone = register_device(
            client, member, push_token="member", invite_code=create_invite(client, auth_headers)
        )

        by_admin = client.post(
            "/alerts/send", json={"device_ids": [member_phone["device_id"]]}, headers=auth_headers
        )
        by_member = client.post(
            "/alerts/send", json={"device_ids": [admin_phone["device_id"]]}, headers=member
        )

        assert by_admin.status_code == 200
        assert by_member.status_code == 200
        assert mock_push.all_tokens == ["member", "admin"]

    def test_a_member_beeps_the_whole_network_they_belong_to(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """BE-025: a solo user who accepted an invite can still beep their own phones."""
        register_device(client, auth_headers, push_token="admin")
        member = register_user(client)
        register_device(client, member, push_token="phone-1", install_id="p1")
        register_device(client, member, push_token="phone-2", install_id="p2")
        client.post(
            "/networks/join", json={"code": create_invite(client, auth_headers)}, headers=member
        )

        response = client.post("/alerts/send", json={"device_ids": []}, headers=member)

        assert response.status_code == 200
        assert set(mock_push.all_tokens) == {"admin", "phone-1", "phone-2"}

    def test_a_member_cannot_alert_a_network_they_left(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        admin_phone = register_device(client, auth_headers, push_token="admin")
        member = register_user(client)
        register_device(
            client, member, push_token="member", invite_code=create_invite(client, auth_headers)
        )
        wifi_id = client.get("/networks/memberships", headers=member).json()["data"]["content"][0][
            "wifi_id"
        ]
        client.delete(f"/networks/memberships/{wifi_id}", headers=member)

        response = client.post(
            "/alerts/send", json={"device_ids": [admin_phone["device_id"]]}, headers=member
        )

        assert _codes(response) == [ErrorCode.PERMISSION_DENIED.value]
        assert mock_push.all_tokens == []

    def test_a_removed_member_is_no_longer_alertable(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers, push_token="admin")
        member = register_user(client, "member@example.com")
        phone = register_device(
            client,
            member,
            push_token="member",
            install_id="m",
            invite_code=create_invite(client, auth_headers),
        )
        client.delete(f"/devices/{phone['device_id']}", headers=auth_headers)
        again = register_device(client, member, push_token="member", install_id="m")

        response = client.post(
            "/alerts/send", json={"device_ids": [again["device_id"]]}, headers=auth_headers
        )

        assert _codes(response) == [ErrorCode.PERMISSION_DENIED.value]
        assert mock_push.all_tokens == []


class TestSendAlert:
    """POST /alerts/send."""

    def test_sends_to_all_devices_on_network_when_ids_empty(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers, device_name="One", push_token="token-one")
        register_device(client, auth_headers, device_name="Two", push_token="token-two")

        response = client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert response.status_code == 200
        assert set(mock_push.all_tokens) == {"token-one", "token-two"}

    def test_a_whole_network_alert_targets_the_network_the_list_shows(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        """With two networks, "beep all" and the device list must mean the same one."""
        home = register_device(client, auth_headers, push_token="home-token")
        register_device(
            client,
            auth_headers,
            push_token="office-token",
            wifi_mac=OTHER_MAC,
            network_name="Office",
            new_network=True,
        )
        client.put(
            f"/devices/{home['device_id']}/heartbeat",
            json={"battery_level": 50, "wifi_mac": VALID_MAC},
            headers=auth_headers,
        )

        listed = client.get("/devices/list", headers=auth_headers).json()["data"]["content"]
        client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert [device["device_id"] for device in listed] == [home["device_id"]]
        assert mock_push.all_tokens == ["home-token"]

    def test_empty_ids_includes_guest_devices(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers, push_token="owner-token")
        register_guest(client, auth_headers, device_name="Visitor", push_token="guest-token")

        client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert "guest-token" in mock_push.all_tokens

    def test_routes_ios_devices_to_apns_and_android_to_firebase(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(
            client,
            auth_headers,
            device_name="iPhone",
            device_type="ios",
            push_token="ios-token",
        )
        register_device(
            client,
            auth_headers,
            device_name="Pixel",
            device_type="android",
            push_token="android-token",
        )

        client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert mock_push.apns == ["ios-token"]
        assert mock_push.firebase == ["android-token"]

    def test_returns_per_device_delivery_status(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        first = register_device(client, auth_headers, device_name="One")
        second = register_device(client, auth_headers, device_name="Two")

        response = client.post(
            "/alerts/send",
            json={"device_ids": [first["device_id"], second["device_id"]]},
            headers=auth_headers,
        )

        delivery = _content(response)["delivery_status"]
        assert {entry["device_id"] for entry in delivery} == {
            first["device_id"],
            second["device_id"],
        }
        assert all(entry["status"] == AlertStatus.SENT.value for entry in delivery)

    def test_reports_alert_004_for_failed_push_without_failing_others(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        good = register_device(client, auth_headers, push_token="good-token")
        bad = register_device(client, auth_headers, push_token="bad-token")
        mock_push.fail("bad-token")

        response = client.post(
            "/alerts/send",
            json={"device_ids": [good["device_id"], bad["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 200
        outcomes = {
            entry["device_id"]: (entry["status"], entry["error_code"])
            for entry in _content(response)["delivery_status"]
        }
        assert outcomes[good["device_id"]] == (AlertStatus.SENT.value, None)
        assert outcomes[bad["device_id"]] == (
            AlertStatus.FAILED.value,
            ErrorCode.PUSH_NOTIFICATION_FAILED.value,
        )

    def test_returns_alert_002_when_no_targets_available(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        device = register_device(client, auth_headers)
        # UNKNOWN, not OFFLINE: OFFLINE devices are still targets.
        _set_status(db, device["device_id"], DeviceStatus.UNKNOWN)

        response = client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert response.status_code == 400
        assert _codes(response) == [ErrorCode.NO_TARGET_DEVICES.value]

    def test_writes_audit_row_for_every_attempt(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        device = register_device(client, auth_headers)

        response = client.post(
            "/alerts/send",
            json={"device_ids": [device["device_id"]]},
            headers=auth_headers,
        )

        alert = db.get(AlertLog, uuid.UUID(_content(response)["alert_id"]))
        assert alert is not None
        assert alert.target_devices == [device["device_id"]]
        assert alert.status == AlertStatus.SENT.value

    def test_records_failed_when_no_device_was_reached(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        """An alert nothing received is FAILED, in the log and in the message."""
        first = register_device(client, auth_headers, push_token="dud-one")
        second = register_device(client, auth_headers, push_token="dud-two")
        mock_push.fail("dud-one")
        mock_push.fail("dud-two")

        response = client.post(
            "/alerts/send",
            json={"device_ids": [first["device_id"], second["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 200
        assert response.json()["message"] == "Alert could not be delivered"
        alert = db.get(AlertLog, uuid.UUID(_content(response)["alert_id"]))
        assert alert is not None
        assert alert.status == AlertStatus.FAILED.value

    def test_records_sent_when_only_some_devices_were_reached(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        good = register_device(client, auth_headers, push_token="reachable")
        bad = register_device(client, auth_headers, push_token="unreachable")
        mock_push.fail("unreachable")

        response = client.post(
            "/alerts/send",
            json={"device_ids": [good["device_id"], bad["device_id"]]},
            headers=auth_headers,
        )

        alert = db.get(AlertLog, uuid.UUID(_content(response)["alert_id"]))
        assert alert is not None
        assert alert.status == AlertStatus.SENT.value

    def test_notifications_off_does_not_clear_the_push_token(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        """A suppressed push is not a disowned token."""
        registered = register_device(client, auth_headers, push_token="keep-me")
        device_id = uuid.UUID(registered["device_id"])
        client.put(
            "/auth/preferences",
            json={"notifications_enabled": False},
            headers=auth_headers,
        )

        client.post(
            "/alerts/send",
            json={"device_ids": [registered["device_id"]]},
            headers=auth_headers,
        )

        db.expire_all()
        device = db.get(Device, device_id)
        assert device is not None
        assert device.push_token == "keep-me"
        assert device.status == DeviceStatus.ONLINE.value
        assert mock_push.all_tokens == []

    def test_clears_stale_push_token_on_unregistered_error(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        registered = register_device(client, auth_headers, push_token="stale-token")
        device_id = uuid.UUID(registered["device_id"])

        NotificationService(db).handle_notification_failure(device_id)

        device = db.get(Device, device_id)
        assert device.push_token is None
        assert device.status == DeviceStatus.OFFLINE.value


class TestAlertLogs:
    """GET /alerts/logs."""

    def test_returns_callers_alerts_newest_first(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        device = register_device(client, auth_headers)
        for _ in range(2):
            client.post(
                "/alerts/send",
                json={"device_ids": [device["device_id"]]},
                headers=auth_headers,
            )

        response = client.get("/alerts/logs", headers=auth_headers)

        created = [entry["created_at"] for entry in _content(response)]
        assert len(created) == 2
        assert created == sorted(created, reverse=True)

    def test_does_not_leak_other_users_alerts(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        device = register_device(client, auth_headers)
        client.post(
            "/alerts/send",
            json={"device_ids": [device["device_id"]]},
            headers=auth_headers,
        )

        stranger = register_user(client)
        register_device(client, stranger, device_name="Theirs", wifi_mac=OTHER_MAC)

        response = client.get("/alerts/logs", headers=stranger)

        assert _content(response) == []


class TestQuietDevicesAreStillTargets:
    """A device that stopped heartbeating can still be alerted; FCM/APNs reach a sleeping phone."""

    @staticmethod
    def _age(db: Session, device_id: str, seconds: int) -> None:
        """Backdate a device's last heartbeat."""
        device = db.get(Device, uuid.UUID(device_id))
        device.last_heartbeat = datetime.now(timezone.utc) - timedelta(seconds=seconds)
        db.flush()

    def test_naming_a_quiet_device_is_allowed(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        device = register_device(client, auth_headers, push_token="quiet")
        self._age(db, device["device_id"], OFFLINE_THRESHOLD_SECONDS + 1)

        response = client.post(
            "/alerts/send",
            json={"device_ids": [device["device_id"]]},
            headers=auth_headers,
        )

        assert response.status_code == 200
        assert mock_push.all_tokens == ["quiet"]

    def test_a_whole_network_alert_includes_quiet_devices(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        register_device(client, auth_headers, device_name="Fresh", push_token="fresh")
        stale = register_device(client, auth_headers, device_name="Stale", push_token="stale")
        self._age(db, stale["device_id"], OFFLINE_THRESHOLD_SECONDS + 1)

        response = client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert response.status_code == 200
        assert sorted(mock_push.all_tokens) == ["fresh", "stale"]

    def test_a_whole_network_alert_still_skips_another_network(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        register_device(client, auth_headers, device_name="Home", push_token="home")
        away = register_device(client, auth_headers, device_name="Away", push_token="away")
        _set_status(db, away["device_id"], DeviceStatus.UNKNOWN)

        response = client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)

        assert response.status_code == 200
        assert mock_push.all_tokens == ["home"]


class TestPushFailureHandling:
    """What happens to the token when a push does not land."""

    def test_a_disowned_token_is_cleared(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        registered = register_device(client, auth_headers, push_token="dead-token")
        mock_push.reject("dead-token")

        client.post(
            "/alerts/send",
            json={"device_ids": [registered["device_id"]]},
            headers=auth_headers,
        )

        device = db.get(Device, uuid.UUID(registered["device_id"]))
        assert device.push_token is None
        assert device.status == DeviceStatus.OFFLINE.value

    def test_a_transient_failure_leaves_the_token_alone(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        registered = register_device(client, auth_headers, push_token="flaky-token")
        mock_push.fail("flaky-token")

        client.post(
            "/alerts/send",
            json={"device_ids": [registered["device_id"]]},
            headers=auth_headers,
        )

        device = db.get(Device, uuid.UUID(registered["device_id"]))
        assert device.push_token == "flaky-token"

    def test_a_transient_failure_is_retried(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        registered = register_device(client, auth_headers, push_token="flaky-token")
        mock_push.fail("flaky-token")

        client.post(
            "/alerts/send",
            json={"device_ids": [registered["device_id"]]},
            headers=auth_headers,
        )

        assert mock_push.firebase.count("flaky-token") == PUSH_MAX_RETRIES

    def test_a_disowned_token_is_not_retried(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        registered = register_device(client, auth_headers, push_token="dead-token")
        mock_push.reject("dead-token")

        client.post(
            "/alerts/send",
            json={"device_ids": [registered["device_id"]]},
            headers=auth_headers,
        )

        assert mock_push.firebase.count("dead-token") == 1


class _FakeApnsClient:
    """Stands in for httpx.Client and records the headers APNs would receive."""

    sent: list[dict[str, str]] = []
    urls: list[str] = []

    def __init__(self, **_kwargs: Any) -> None:
        pass

    def __enter__(self) -> "_FakeApnsClient":
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def post(self, url: str, json: object, headers: dict[str, str]) -> httpx.Response:
        assert json
        self.urls.append(url)
        self.sent.append(headers)
        return httpx.Response(200)


class TestAlertPushLifetime:
    """PLAY-019: providers keep an alert queued for minutes, not the request timeout."""

    def test_fcm_keeps_the_alert_for_the_alert_ttl(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from firebase_admin import messaging

        sent: list[Any] = []
        monkeypatch.setattr(settings, "FIREBASE_PROJECT_ID", "a-real-project")
        monkeypatch.setattr(settings, "FIREBASE_PRIVATE_KEY", "a-real-key")
        monkeypatch.setattr(NotificationService, "_firebase", staticmethod(object))
        monkeypatch.setattr(messaging, "send", lambda message, app: sent.append(message))

        NotificationService().send_firebase_message("token", "title", "body")

        assert sent[0].android.ttl == ALERT_PUSH_TTL_SECONDS

    def test_fcm_alert_is_data_only_and_high_priority(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """REL-012/013: the app posts the ringing notification in every state."""
        from firebase_admin import messaging

        sent: list[Any] = []
        monkeypatch.setattr(settings, "FIREBASE_PROJECT_ID", "a-real-project")
        monkeypatch.setattr(settings, "FIREBASE_PRIVATE_KEY", "a-real-key")
        monkeypatch.setattr(NotificationService, "_firebase", staticmethod(object))
        monkeypatch.setattr(messaging, "send", lambda message, app: sent.append(message))
        style = notification_service.AlertStyle(sound=True, vibration=False, on_silent=True)

        NotificationService().send_firebase_message("token", "title", "body", style)

        message = sent[0]
        # A notification block would let the system ring once and show no Stop.
        assert message.notification is None
        assert message.android.notification is None
        assert message.android.priority == "high"
        assert message.data == {
            "type": "alert",
            "title": "title",
            "body": "body",
            "sound": "true",
            "vibration": "false",
            "alert_on_silent": "true",
        }

    def test_apns_expires_the_alert_after_the_alert_ttl(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(settings, "APPLE_TEAM_ID", "TEAM123456")
        monkeypatch.setattr(settings, "APPLE_KEY_ID", "KEY1234567")
        monkeypatch.setattr(settings, "APPLE_KEY_PATH", "/keys/AuthKey.p8")
        monkeypatch.setattr(NotificationService, "_apns_provider_token", staticmethod(str))
        monkeypatch.setattr(notification_service.httpx, "Client", _FakeApnsClient)
        _FakeApnsClient.sent.clear()

        NotificationService().send_apns_message(APNS_TOKEN, "title", "body")

        expires_in = int(_FakeApnsClient.sent[0]["apns-expiration"]) - time.time()
        assert ALERT_PUSH_TTL_SECONDS - 5 <= expires_in <= ALERT_PUSH_TTL_SECONDS


APNS_TOKEN = "ab" * 32


class TestApnsTokenInThePath:
    """SEC-016: the token is a path segment of an authenticated APNs request."""

    @pytest.fixture(autouse=True)
    def _apns(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "APPLE_TEAM_ID", "TEAM123456")
        monkeypatch.setattr(settings, "APPLE_KEY_ID", "KEY1234567")
        monkeypatch.setattr(settings, "APPLE_KEY_PATH", "/keys/AuthKey.p8")
        monkeypatch.setattr(NotificationService, "_apns_provider_token", staticmethod(str))
        monkeypatch.setattr(notification_service.httpx, "Client", _FakeApnsClient)
        _FakeApnsClient.urls.clear()

    def test_a_hex_token_is_the_last_path_segment(self) -> None:
        outcome = NotificationService().send_apns_message(APNS_TOKEN, "title", "body")

        assert outcome is notification_service.PushOutcome.DELIVERED
        assert _FakeApnsClient.urls[0].endswith(f"/3/device/{APNS_TOKEN}")

    @pytest.mark.parametrize("token", ["../../3/other", "ab/cd", "ab%2Fcd", "not-hex"])
    def test_a_token_that_is_not_hex_never_reaches_apns(self, token: str) -> None:
        outcome = NotificationService().send_apns_message(token, "title", "body")

        assert outcome is notification_service.PushOutcome.TOKEN_INVALID
        assert not _FakeApnsClient.urls


class TestPushFanOutTouchesNoOrmState:
    """R-005: the push fan-out runs in worker threads, which must never use the request Session."""

    def test_no_sql_runs_while_pushes_are_in_flight(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Several owned targets, owners with different preferences, and a guest."""
        register_device(client, auth_headers, push_token="admin-phone", install_id="a1")
        register_device(client, auth_headers, push_token="admin-tablet", install_id="a2")
        client.put("/auth/preferences", json={"alert_on_silent": True}, headers=auth_headers)
        member = register_user(client)
        register_device(
            client, member, push_token="member", invite_code=create_invite(client, auth_headers)
        )
        register_guest(client, auth_headers, push_token="guest")

        in_flight = threading.Event()
        statements: list[str] = []

        def record(_conn: object, _cursor: object, statement: str, *_args: object) -> None:
            if in_flight.is_set():
                statements.append(statement)

        real_gather = alerts_route.gather_with_limit

        async def windowed(tasks: list[Any], limit: int) -> list[Any]:
            # Expired state makes any ORM attribute read in a worker emit SQL.
            db.expire_all()
            in_flight.set()
            try:
                return await real_gather(tasks, limit)
            finally:
                in_flight.clear()

        monkeypatch.setattr(alerts_route, "gather_with_limit", windowed)
        event.listen(db.connection(), "before_cursor_execute", record)
        try:
            response = client.post("/alerts/send", json={"device_ids": []}, headers=auth_headers)
        finally:
            event.remove(db.connection(), "before_cursor_execute", record)

        assert response.status_code == 200, response.text
        assert statements == []
        assert mock_push.silent_override == {
            "admin-phone": True,
            "admin-tablet": True,
            "member": False,
            "guest": False,
        }


class TestUnconfiguredProvider:
    """R-016: a provider with no credentials is a fixed state, not a transient failure."""

    @pytest.fixture
    def no_providers(self, monkeypatch: pytest.MonkeyPatch) -> list[float]:
        """Blank both providers' credentials and record every retry sleep."""
        for name in ("APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_KEY_PATH", "FIREBASE_PROJECT_ID"):
            monkeypatch.setattr(settings, name, "")
        sleeps: list[float] = []
        monkeypatch.setattr(notification_service.time, "sleep", sleeps.append)
        return sleeps

    @pytest.mark.parametrize(
        ("device_type", "push_token"), [("ios", "ab" * 32), ("android", "fcm-token")]
    )
    def test_is_not_retried_and_reports_push_001(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        no_providers: list[float],
        device_type: str,
        push_token: str,
    ) -> None:
        device = register_device(
            client, auth_headers, device_type=device_type, push_token=push_token
        )

        response = client.post(
            "/alerts/send", json={"device_ids": [device["device_id"]]}, headers=auth_headers
        )

        assert no_providers == []
        [delivery] = _content(response)["delivery_status"]
        assert delivery["status"] == AlertStatus.FAILED.value
        assert delivery["error_code"] == ErrorCode.PUSH_SERVICE_UNAVAILABLE.value

    def test_keeps_the_push_token(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        no_providers: list[float],
    ) -> None:
        device = register_device(client, auth_headers, device_type="ios", push_token="cd" * 32)

        client.post(
            "/alerts/send", json={"device_ids": [device["device_id"]]}, headers=auth_headers
        )

        stored = db.get(Device, uuid.UUID(device["device_id"]))
        assert stored is not None
        assert stored.push_token == "cd" * 32


class TestPushTimeBound:
    """R-016: one target's worst case is bounded by a named constant."""

    def test_the_bound_is_retries_times_timeout_plus_backoff(self) -> None:
        backoff = sum(
            PUSH_RETRY_BACKOFF_SECONDS * attempt for attempt in range(1, PUSH_MAX_RETRIES)
        )
        assert PUSH_TARGET_WORST_CASE_SECONDS == PUSH_MAX_RETRIES * PUSH_TIMEOUT_SECONDS + backoff

    def test_firebase_requests_use_the_push_timeout(self, monkeypatch: pytest.MonkeyPatch) -> None:
        captured: dict[str, Any] = {}

        def fake_initialize(_credential: object, options: dict[str, Any]) -> object:
            captured.update(options)
            return object()

        monkeypatch.setattr(notification_service, "_firebase_app", None)
        monkeypatch.setattr("firebase_admin.initialize_app", fake_initialize)
        monkeypatch.setattr("firebase_admin.credentials.Certificate", lambda _info: object())

        NotificationService._firebase()  # pylint: disable=protected-access

        assert captured["httpTimeout"] == PUSH_TIMEOUT_SECONDS


class TestAlertLogRetention:
    """R-011: alert history older than ALERT_LOG_RETENTION_DAYS is deleted by the periodic pass."""

    @staticmethod
    def _log(db: Session, sender: uuid.UUID, wifi_id: uuid.UUID, age: timedelta) -> uuid.UUID:
        """Write one alert_logs row backdated by ``age``."""
        row = AlertLog(
            sender_user_id=sender,
            wifi_id=wifi_id,
            target_devices=[],
            status=AlertStatus.SENT.value,
            created_at=datetime.now(timezone.utc) - age,
        )
        db.add(row)
        db.flush()
        return row.alert_id

    def test_prunes_old_rows_and_keeps_recent_ones(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phone = db.get(Device, uuid.UUID(register_device(client, auth_headers)["device_id"]))
        assert phone is not None and phone.user_id is not None
        retention = timedelta(days=ALERT_LOG_RETENTION_DAYS)
        old = self._log(db, phone.user_id, phone.wifi_id, retention + timedelta(hours=1))
        recent = self._log(db, phone.user_id, phone.wifi_id, retention - timedelta(hours=1))

        gate = IntervalGate(ALERT_LOG_PRUNE_INTERVAL_SECONDS)
        pruned = client.portal.call(prune_alert_history, shared_scope(db), gate)

        db.expire_all()
        assert pruned == 1
        assert db.get(AlertLog, old) is None
        assert db.get(AlertLog, recent) is not None

    def test_runs_in_the_periodic_pass(self) -> None:
        assert prune_alert_history in PERIODIC_TASKS

    def test_prunes_at_most_once_per_interval(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phone = db.get(Device, uuid.UUID(register_device(client, auth_headers)["device_id"]))
        assert phone is not None and phone.user_id is not None
        expired = timedelta(days=ALERT_LOG_RETENTION_DAYS, hours=1)
        now = [0.0]
        gate = IntervalGate(ALERT_LOG_PRUNE_INTERVAL_SECONDS, clock=lambda: now[0])

        self._log(db, phone.user_id, phone.wifi_id, expired)
        assert client.portal.call(prune_alert_history, shared_scope(db), gate) == 1

        # One heartbeat-loop tick later: the gate holds, the old row stays.
        held = self._log(db, phone.user_id, phone.wifi_id, expired)
        now[0] += PERIODIC_TASK_INTERVAL_SECONDS
        assert client.portal.call(prune_alert_history, shared_scope(db), gate) == 0
        db.expire_all()
        assert db.get(AlertLog, held) is not None

        now[0] = ALERT_LOG_PRUNE_INTERVAL_SECONDS
        assert client.portal.call(prune_alert_history, shared_scope(db), gate) == 1
        db.expire_all()
        assert db.get(AlertLog, held) is None

    def test_a_failed_prune_is_retried_on_the_next_tick(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """The interval starts after a successful prune, never after a failed one."""
        phone = db.get(Device, uuid.UUID(register_device(client, auth_headers)["device_id"]))
        assert phone is not None and phone.user_id is not None
        expired = timedelta(days=ALERT_LOG_RETENTION_DAYS, hours=1)
        now = [0.0]
        gate = IntervalGate(ALERT_LOG_PRUNE_INTERVAL_SECONDS, clock=lambda: now[0])
        self._log(db, phone.user_id, phone.wifi_id, expired)

        @contextmanager
        def broken_scope() -> Iterator[Session]:
            raise ConnectionError("database restarting")
            yield db  # pragma: no cover  # pylint: disable=unreachable

        with pytest.raises(ConnectionError):
            client.portal.call(prune_alert_history, broken_scope, gate)

        now[0] += PERIODIC_TASK_INTERVAL_SECONDS
        assert client.portal.call(prune_alert_history, shared_scope(db), gate) == 1

    def test_the_gate_starts_its_interval_only_when_told_the_job_succeeded(self) -> None:
        now = [0.0]
        gate = IntervalGate(10, clock=lambda: now[0])

        assert gate.due() and gate.due()
        gate.done()
        now[0] = 9
        assert not gate.due()
        now[0] = 10
        assert gate.due()

    def test_prune_interval_is_an_hour(self) -> None:
        assert ALERT_LOG_PRUNE_INTERVAL_SECONDS == SECONDS_PER_HOUR
        assert ALERT_LOG_PRUNE_INTERVAL_SECONDS > PERIODIC_TASK_INTERVAL_SECONDS


class TestFcmInvalidArgument:
    """R-016: FCM's INVALID_ARGUMENT means a dead token only when the token is what it names."""

    INVALID_TOKEN = "The registration token is not a valid FCM registration token"
    BAD_PAYLOAD = "Invalid value at 'message.data[0].value' (TYPE_STRING)"

    @pytest.fixture
    def fcm_raises(self, monkeypatch: pytest.MonkeyPatch) -> list[str]:
        """Configure Firebase and make every send raise the message set by the test."""
        from firebase_admin import exceptions, messaging

        monkeypatch.setattr(settings, "FIREBASE_PROJECT_ID", "a-real-project")
        monkeypatch.setattr(settings, "FIREBASE_PRIVATE_KEY", "a-real-key")
        monkeypatch.setattr(NotificationService, "_firebase", staticmethod(object))
        monkeypatch.setattr(notification_service.time, "sleep", lambda _seconds: None)
        attempts: list[str] = []

        def refuse(message: Any, app: object) -> None:
            attempts.append(message.token)
            raise exceptions.InvalidArgumentError(self.current)

        monkeypatch.setattr(messaging, "send", refuse)
        return attempts

    current = INVALID_TOKEN

    def _send(self, client: TestClient, headers: dict[str, str], token: str) -> str:
        device = register_device(client, headers, push_token=token)
        client.post("/alerts/send", json={"device_ids": [device["device_id"]]}, headers=headers)
        return str(device["device_id"])

    def test_an_invalid_registration_token_is_cleared_without_retry(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        fcm_raises: list[str],
    ) -> None:
        self.current = self.INVALID_TOKEN
        device_id = self._send(client, auth_headers, "bogus-fcm-token-0000")

        db.expire_all()
        stored = db.get(Device, uuid.UUID(device_id))
        assert stored is not None
        assert stored.push_token is None
        assert fcm_raises == ["bogus-fcm-token-0000"]

    def test_another_invalid_argument_keeps_the_token_and_is_not_retried(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        fcm_raises: list[str],
    ) -> None:
        self.current = self.BAD_PAYLOAD
        device_id = self._send(client, auth_headers, "good-fcm-token")

        db.expire_all()
        stored = db.get(Device, uuid.UUID(device_id))
        assert stored is not None
        assert stored.push_token == "good-fcm-token"
        assert fcm_raises == ["good-fcm-token"]


class TestApnsBadDeviceToken:
    """APNs' 400 BadDeviceToken already counts as a dead token."""

    def test_is_token_invalid(self) -> None:
        response = httpx.Response(400, json={"reason": "BadDeviceToken"})

        outcome = NotificationService._classify_apns_response(  # pylint: disable=protected-access
            response, "ab" * 32
        )

        assert outcome is notification_service.PushOutcome.TOKEN_INVALID


class TestNoLiveProviders:
    """TEST-001: without mock_push, a send reaches no real provider."""

    def test_providers_read_as_unconfigured(self) -> None:
        assert not settings.firebase_enabled
        assert not settings.apns_enabled
        assert not settings.smtp_enabled

    def test_an_unmocked_send_reports_push_001(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        phone = register_device(client, auth_headers)

        response = client.post(
            "/alerts/send", json={"device_ids": [phone["device_id"]]}, headers=auth_headers
        )

        [entry] = _content(response)["delivery_status"]
        assert entry["error_code"] == ErrorCode.PUSH_SERVICE_UNAVAILABLE.value
