"""Tests for /alerts/* endpoints and AlertService."""

import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.services.notification_service import NotificationService
from src.utils.constants import (
    OFFLINE_THRESHOLD_SECONDS,
    PUSH_MAX_RETRIES,
    AlertStatus,
    DeviceStatus,
    ErrorCode,
)
from tests.conftest import (
    OTHER_MAC,
    VALID_MAC,
    PushRecorder,
    register_device,
    register_user,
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
        guest = register_device(
            client, headers=None, device_name="Visitor", push_token="guest-token"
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
        guest = register_device(client, headers=None, device_name="Visitor")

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
        guest = register_device(client, headers=None, device_name="Visitor")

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
        register_device(client, headers=None, device_name="Visitor", push_token="guest-token")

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
