"""FEAT-004 / FEAT-005 / BE-015: alert receipts and honest delivery statuses.

The alert and one PENDING delivery per target are written before the push, so
the push carries ``alert_id``; the target device acknowledges it at
``POST /alerts/{alert_id}/received``, which moves PENDING or SENT to RECEIVED.
"""

import math
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, select, update
from sqlalchemy.orm import Session

from src.models.alert_log import AlertDelivery, AlertLog
from src.models.device import Device
from src.services.alert_ledger import DeliveryLedger, SettledAlert, StoredDelivery
from src.services.alert_receipts import (
    AlertNotDeliveredError,
    AlertNotFoundError,
    AlertReceiptService,
)
from src.services.alert_service import AlertService
from src.services.factories import alert_service
from src.services.notification_service import PushOutcome
from src.routes.websocket import PERIODIC_TASKS, fail_stale_deliveries
from src.utils.constants import (
    ALERT_DATA_ALERT_ID,
    ALERT_DATA_DEVICE_ID,
    ALERT_DELIVERY_STALE_SECONDS,
    ALERT_DELIVERY_STALE_SECONDS_PER_WAVE,
    ALERT_PUSH_TTL_SECONDS,
    ALERT_SEND_WORST_CASE_SECONDS,
    MAX_ALERT_TARGETS,
    MSG_ALERT_NOT_DELIVERED,
    MSG_ALERT_SENT,
    PUSH_MAX_CONCURRENT_SENDS,
    PUSH_MAX_RETRIES,
    PUSH_TARGET_WORST_CASE_SECONDS,
    AlertStatus,
    DeliveryStatus,
    ErrorCode,
)
from tests.conftest import (
    PushRecorder,
    register_device,
    register_guest,
    register_user,
    shared_scope,
)


def _content(response: Any) -> Any:
    """data.content of a response."""
    return response.json()["data"]["content"]


def _codes(response: Any) -> list[str]:
    """The error codes of a response."""
    return [error["code"] for error in response.json()["errors"]]


def _send(client: TestClient, headers: dict[str, str], *device_ids: str) -> dict[str, Any]:
    """Send an alert to these devices and return the response content."""
    response = client.post("/alerts/send", json={"device_ids": list(device_ids)}, headers=headers)
    assert response.status_code == 200, response.text
    content: dict[str, Any] = _content(response)
    return content


def _receive(client: TestClient, alert_id: str, device_id: str, token: str | None) -> Any:
    """Acknowledge an alert as the holder of ``token``."""
    headers = {} if token is None else {"Authorization": f"Bearer {token}"}
    return client.post(
        f"/alerts/{alert_id}/received", json={"device_id": device_id}, headers=headers
    )


def _bearer(headers: dict[str, str]) -> str:
    """The bare token of Authorization headers."""
    return headers["Authorization"].removeprefix("Bearer ")


def _delivery(db: Session, alert_id: str, device_id: str) -> AlertDelivery:
    """The stored delivery row, fresh from the database."""
    db.expire_all()
    row = db.get(AlertDelivery, (uuid.UUID(alert_id), uuid.UUID(device_id)))
    assert row is not None
    return row


def _alert_status(db: Session, alert_id: str) -> str:
    """The stored overall status, fresh from the database."""
    db.expire_all()
    status: str = db.execute(
        select(AlertLog.status).where(AlertLog.alert_id == uuid.UUID(alert_id))
    ).scalar_one()
    return status


class TestThePushNamesTheAlert:
    """The row is written first, so the push can carry its ID."""

    def test_each_push_carries_the_alert_and_its_own_device(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        one = register_device(client, auth_headers, push_token="tok-one")
        two = register_device(client, auth_headers, push_token="tok-two")

        sent = _send(client, auth_headers, one["device_id"], two["device_id"])

        assert mock_push.context["tok-one"] == {
            ALERT_DATA_ALERT_ID: sent["alert_id"],
            ALERT_DATA_DEVICE_ID: one["device_id"],
        }
        assert mock_push.context["tok-two"][ALERT_DATA_DEVICE_ID] == two["device_id"]

    def test_a_delivery_row_exists_for_every_target(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        phone = register_device(client, auth_headers)

        sent = _send(client, auth_headers, phone["device_id"])

        row = _delivery(db, sent["alert_id"], phone["device_id"])
        assert row.status == DeliveryStatus.SENT.value
        assert row.error_code is None and row.received_at is None


class TestReceipt:
    """POST /alerts/{alert_id}/received."""

    def test_a_guest_acknowledges_with_its_device_token(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers, device_name="Visitor")
        sent = _send(client, auth_headers, guest["device_id"])

        response = _receive(client, sent["alert_id"], guest["device_id"], guest["device_token"])

        assert response.status_code == 200, response.text
        assert _content(response)["recorded"] is True
        row = _delivery(db, sent["alert_id"], guest["device_id"])
        assert row.status == DeliveryStatus.RECEIVED.value
        assert row.received_at is not None
        assert _alert_status(db, sent["alert_id"]) == AlertStatus.RECEIVED.value

    def test_the_owner_acknowledges_with_their_user_token(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        sent = _send(client, auth_headers, phone["device_id"])

        response = _receive(client, sent["alert_id"], phone["device_id"], _bearer(auth_headers))

        assert response.status_code == 200
        assert _alert_status(db, sent["alert_id"]) == AlertStatus.RECEIVED.value

    def test_a_repeat_is_accepted_and_changes_nothing(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        sent = _send(client, auth_headers, phone["device_id"])
        token = _bearer(auth_headers)
        _receive(client, sent["alert_id"], phone["device_id"], token)
        first = _delivery(db, sent["alert_id"], phone["device_id"]).received_at

        again = _receive(client, sent["alert_id"], phone["device_id"], token)

        assert again.status_code == 200
        assert _content(again)["recorded"] is False
        assert _delivery(db, sent["alert_id"], phone["device_id"]).received_at == first

    def test_the_history_shows_the_receipt(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        sent = _send(client, auth_headers, phone["device_id"])
        _receive(client, sent["alert_id"], phone["device_id"], _bearer(auth_headers))

        logged = _content(client.get("/alerts/logs", headers=auth_headers))[0]

        assert logged["status"] == AlertStatus.RECEIVED.value
        assert [entry["status"] for entry in logged["deliveries"]] == [
            DeliveryStatus.RECEIVED.value
        ]
        assert logged["deliveries"][0]["received_at"] is not None


class TestReceiptAuthorization:
    """Only the target device, or its owner, may acknowledge; nobody can probe IDs."""

    def test_another_devices_token_is_refused_as_not_found(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers)
        target = register_guest(client, auth_headers, device_name="Target")
        other = register_guest(client, auth_headers, device_name="Other")
        sent = _send(client, auth_headers, target["device_id"])

        response = _receive(client, sent["alert_id"], target["device_id"], other["device_token"])

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.ALERT_NOT_FOUND.value]
        assert _delivery(db, sent["alert_id"], target["device_id"]).status == "SENT"

    def test_the_sender_cannot_acknowledge_a_device_they_do_not_own(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers)
        guest = register_guest(client, auth_headers)
        sent = _send(client, auth_headers, guest["device_id"])

        response = _receive(client, sent["alert_id"], guest["device_id"], _bearer(auth_headers))

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.ALERT_NOT_FOUND.value]

    def test_a_device_the_alert_did_not_target_is_not_found(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        register_device(client, auth_headers)
        target = register_guest(client, auth_headers, device_name="Target")
        bystander = register_guest(client, auth_headers, device_name="Bystander")
        sent = _send(client, auth_headers, target["device_id"])

        response = _receive(
            client, sent["alert_id"], bystander["device_id"], bystander["device_token"]
        )

        assert response.status_code == 404

    def test_an_unknown_alert_is_not_found(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        phone = register_device(client, auth_headers)

        response = _receive(client, str(uuid.uuid4()), phone["device_id"], _bearer(auth_headers))

        assert response.status_code == 404
        assert _codes(response) == [ErrorCode.ALERT_NOT_FOUND.value]

    def test_no_token_is_unauthenticated(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        sent = _send(client, auth_headers, phone["device_id"])

        response = _receive(client, sent["alert_id"], phone["device_id"], None)

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_INVALID.value]

    def test_a_signed_out_session_is_refused(
        self, client: TestClient, mock_push: PushRecorder
    ) -> None:
        owner = register_user(client)
        phone = register_device(client, owner)
        sent = _send(client, owner, phone["device_id"])
        client.post("/auth/logout", headers=owner)

        response = _receive(client, sent["alert_id"], phone["device_id"], _bearer(owner))

        assert response.status_code == 401


class TestOnlySentBecomesReceived:
    """A push that failed or was never sent cannot have been received."""

    def test_a_failed_delivery_answers_alert_008(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers, push_token="dud")
        mock_push.fail("dud")
        sent = _send(client, auth_headers, phone["device_id"])

        response = _receive(client, sent["alert_id"], phone["device_id"], _bearer(auth_headers))

        assert response.status_code == 409
        assert _codes(response) == [ErrorCode.ALERT_NOT_DELIVERED.value]
        assert _alert_status(db, sent["alert_id"]) == AlertStatus.FAILED.value

    def test_a_receipt_before_the_provider_answers_survives_the_outcome(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        """A phone can answer faster than FCM: PENDING becomes RECEIVED and stays."""
        phone = register_device(client, auth_headers)
        device_id = uuid.UUID(phone["device_id"])
        device_owner = _owner_of(db, device_id)
        service = alert_service(db)
        wifi_id = _wifi_of(db, device_id)
        alert_id = service.open_alert(device_owner, wifi_id, [device_id])

        assert (
            AlertReceiptService(db).acknowledge(alert_id, device_id, token_device_id=device_id)
            is True
        )
        settled = service.record_outcomes(alert_id, {device_id: PushOutcome.TRANSIENT_FAILURE})

        assert settled.status is AlertStatus.RECEIVED
        assert settled.deliveries[device_id] == StoredDelivery(DeliveryStatus.RECEIVED, None)
        row = _delivery(db, str(alert_id), str(device_id))
        assert row.status == DeliveryStatus.RECEIVED.value

    def test_the_send_response_reports_the_stored_receipt_not_the_outcome(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        mock_push: PushRecorder,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The phone answered first and the provider then failed: the response says RECEIVED."""
        phone = register_device(client, auth_headers, push_token="slow-provider")
        mock_push.reject("slow-provider")  # a failure without the retry waits
        record_outcomes = AlertService.record_outcomes

        def receipt_first(
            service: AlertService, alert_id: uuid.UUID, outcomes: dict[uuid.UUID, PushOutcome]
        ) -> SettledAlert:
            receipts = AlertReceiptService(service._db)  # pylint: disable=protected-access
            for device_id in outcomes:
                receipts.acknowledge(alert_id, device_id, token_device_id=device_id)
            return record_outcomes(service, alert_id, outcomes)

        monkeypatch.setattr(AlertService, "record_outcomes", receipt_first)

        response = client.post(
            "/alerts/send", json={"device_ids": [phone["device_id"]]}, headers=auth_headers
        )

        content = _content(response)
        assert content["status"] == AlertStatus.RECEIVED.value
        [entry] = content["delivery_status"]
        assert entry["device_id"] == phone["device_id"]
        assert entry["status"] == DeliveryStatus.RECEIVED.value
        assert entry["error_code"] is None
        assert response.json()["message"] == MSG_ALERT_SENT

    def test_the_service_raises_domain_errors(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phone = register_device(client, auth_headers)
        device_id = uuid.UUID(phone["device_id"])
        service = alert_service(db)
        alert_id = service.open_alert(
            _owner_of(db, device_id), _wifi_of(db, device_id), [device_id]
        )
        service.record_outcomes(alert_id, {device_id: PushOutcome.SUPPRESSED})

        receipts = AlertReceiptService(db)
        with pytest.raises(AlertNotDeliveredError):
            receipts.acknowledge(alert_id, device_id, token_device_id=device_id)
        with pytest.raises(AlertNotFoundError):
            receipts.acknowledge(alert_id, device_id)


def _owner_of(db: Session, device_id: uuid.UUID) -> uuid.UUID:
    """The owning user of a registered device."""
    device = db.get(Device, device_id)
    assert device is not None and device.user_id is not None
    return device.user_id


def _wifi_of(db: Session, device_id: uuid.UUID) -> uuid.UUID:
    """The network of a registered device."""
    device = db.get(Device, device_id)
    assert device is not None
    return device.wifi_id


class TestHonestStatuses:
    """BE-015 and FEAT-005: an opt-out is not a failure, and partial delivery shows per target."""

    def test_notifications_off_is_suppressed_not_failed(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        client.put("/auth/preferences", json={"notifications_enabled": False}, headers=auth_headers)

        response = client.post(
            "/alerts/send", json={"device_ids": [phone["device_id"]]}, headers=auth_headers
        )

        [entry] = _content(response)["delivery_status"]
        assert entry["status"] == DeliveryStatus.SUPPRESSED.value
        assert entry["error_code"] == ErrorCode.NOTIFICATIONS_OFF.value
        assert response.json()["message"] == "Notifications are turned off on this device"
        row = _delivery(db, _content(response)["alert_id"], phone["device_id"])
        assert row.status == DeliveryStatus.SUPPRESSED.value

    def test_a_partial_delivery_records_which_target_failed(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        good = register_device(client, auth_headers, push_token="reached")
        bad = register_device(client, auth_headers, push_token="missed")
        mock_push.fail("missed")

        sent = _send(client, auth_headers, good["device_id"], bad["device_id"])

        assert sent["status"] == AlertStatus.SENT.value
        logged = _content(client.get("/alerts/logs", headers=auth_headers))[0]
        outcomes = {entry["device_id"]: entry for entry in logged["deliveries"]}
        assert outcomes[good["device_id"]]["status"] == DeliveryStatus.SENT.value
        assert outcomes[bad["device_id"]]["status"] == DeliveryStatus.FAILED.value
        assert outcomes[bad["device_id"]]["error_code"] == ErrorCode.PUSH_NOTIFICATION_FAILED.value

    def test_a_device_history_names_its_own_delivery(
        self, client: TestClient, auth_headers: dict[str, str], mock_push: PushRecorder
    ) -> None:
        good = register_device(client, auth_headers, push_token="reached")
        bad = register_device(client, auth_headers, push_token="missed")
        mock_push.fail("missed")
        _send(client, auth_headers, good["device_id"], bad["device_id"])

        history = _content(
            client.get(f"/alerts/logs/device/{bad['device_id']}", headers=auth_headers)
        )

        mine = [d for d in history[0]["deliveries"] if d["device_id"] == bad["device_id"]]
        assert mine[0]["status"] == DeliveryStatus.FAILED.value

    def test_removing_a_device_removes_its_deliveries(
        self, client: TestClient, auth_headers: dict[str, str], db: Session, mock_push: PushRecorder
    ) -> None:
        phone = register_device(client, auth_headers)
        sent = _send(client, auth_headers, phone["device_id"])

        assert (
            client.delete(f"/devices/{phone['device_id']}", headers=auth_headers).status_code == 200
        )

        db.expire_all()
        assert (
            db.get(AlertDelivery, (uuid.UUID(sent["alert_id"]), uuid.UUID(phone["device_id"])))
            is None
        )
        assert db.get(AlertLog, uuid.UUID(sent["alert_id"])) is not None


class TestStaleDeliveries:
    """A send that died between its commit and its outcomes leaves no PENDING row behind."""

    @staticmethod
    def _open(db: Session, *device_ids: uuid.UUID, age: timedelta) -> uuid.UUID:
        """Write an alert to these devices, as a send does before its push, backdated by ``age``."""
        alert_id = alert_service(db).open_alert(
            _owner_of(db, device_ids[0]), _wifi_of(db, device_ids[0]), list(device_ids)
        )
        db.execute(
            update(AlertLog)
            .where(AlertLog.alert_id == alert_id)
            .values(created_at=datetime.now(timezone.utc) - age)
        )
        return alert_id

    @staticmethod
    def _phones(client: TestClient, headers: dict[str, str], count: int) -> list[uuid.UUID]:
        """Register ``count`` devices on one network."""
        return [
            uuid.UUID(register_device(client, headers, install_id=f"phone-{index}")["device_id"])
            for index in range(count)
        ]

    def test_a_lost_send_is_failed_with_push_001(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        [phone] = self._phones(client, auth_headers, 1)
        stale = timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60)
        alert_id = self._open(db, phone, age=stale)

        failed = client.portal.call(fail_stale_deliveries, shared_scope(db))

        assert failed == 1
        row = _delivery(db, str(alert_id), str(phone))
        assert row.status == DeliveryStatus.FAILED.value
        assert row.error_code == ErrorCode.PUSH_SERVICE_UNAVAILABLE.value
        assert _alert_status(db, str(alert_id)) == AlertStatus.FAILED.value

    def test_a_send_still_in_flight_is_left_alone(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        [phone] = self._phones(client, auth_headers, 1)
        recent = timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS - 60)
        alert_id = self._open(db, phone, age=recent)

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 0

        assert _delivery(db, str(alert_id), str(phone)).status == DeliveryStatus.PENDING.value
        assert _alert_status(db, str(alert_id)) == AlertStatus.SENT.value

    def test_an_alert_that_reached_another_target_stays_sent(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        reached, lost = self._phones(client, auth_headers, 2)
        stale = timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60)
        alert_id = self._open(db, reached, lost, age=stale)
        db.execute(
            update(AlertDelivery)
            .where(AlertDelivery.alert_id == alert_id, AlertDelivery.device_id == reached)
            .values(status=DeliveryStatus.SENT.value)
        )

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 1

        assert _delivery(db, str(alert_id), str(reached)).status == DeliveryStatus.SENT.value
        assert _delivery(db, str(alert_id), str(lost)).status == DeliveryStatus.FAILED.value
        assert _alert_status(db, str(alert_id)) == AlertStatus.SENT.value

    def test_a_received_alert_stays_received(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        answered, lost = self._phones(client, auth_headers, 2)
        stale = timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60)
        alert_id = self._open(db, answered, lost, age=stale)
        AlertReceiptService(db).acknowledge(alert_id, answered, token_device_id=answered)

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 1

        assert _delivery(db, str(alert_id), str(lost)).status == DeliveryStatus.FAILED.value
        assert _alert_status(db, str(alert_id)) == AlertStatus.RECEIVED.value

    def test_settled_rows_are_never_touched(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        [phone] = self._phones(client, auth_headers, 1)
        stale = timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60)
        alert_id = self._open(db, phone, age=stale)
        alert_service(db).record_outcomes(alert_id, {phone: PushOutcome.SUPPRESSED})

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 0

        assert _delivery(db, str(alert_id), str(phone)).status == DeliveryStatus.SUPPRESSED.value

    @staticmethod
    def _crowd(db: Session, like: uuid.UUID, count: int) -> list[uuid.UUID]:
        """Add ``count`` more devices to the network of ``like``, owned alike."""
        devices = [
            Device(
                user_id=_owner_of(db, like),
                wifi_id=_wifi_of(db, like),
                device_name=f"Crowd {index}",
                device_type="android",
            )
            for index in range(count)
        ]
        db.add_all(devices)
        db.flush()
        return [device.device_id for device in devices]

    def _large(
        self, client: TestClient, headers: dict[str, str], db: Session, age: timedelta
    ) -> tuple[uuid.UUID, int]:
        """A whole-network-sized alert, past MAX_ALERT_TARGETS, written ``age`` ago."""
        [phone] = self._phones(client, headers, 1)
        targets = [phone, *self._crowd(db, phone, MAX_ALERT_TARGETS + PUSH_MAX_CONCURRENT_SENDS)]
        return self._open(db, *targets, age=age), len(targets)

    def test_a_large_send_still_in_flight_outlasts_the_floor(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        # 111 targets are 12 waves: its cutoff is 12 x 72 s = 864 s, past the 720 s floor.
        alert_id, _ = self._large(
            client, auth_headers, db, timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60)
        )

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 0

        assert _alert_status(db, str(alert_id)) == AlertStatus.SENT.value

    def test_a_large_send_is_failed_once_past_its_own_cutoff(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        targets = MAX_ALERT_TARGETS + PUSH_MAX_CONCURRENT_SENDS + 1
        own_cutoff = math.ceil(targets / PUSH_MAX_CONCURRENT_SENDS) * (
            ALERT_DELIVERY_STALE_SECONDS_PER_WAVE
        )
        alert_id, count = self._large(client, auth_headers, db, timedelta(seconds=own_cutoff + 60))

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == count == targets

        assert _alert_status(db, str(alert_id)) == AlertStatus.FAILED.value

    def test_a_small_send_uses_the_floor_not_its_own_waves(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        # One wave alone would be 72 s; the floor keeps a small send for 720 s.
        [phone] = self._phones(client, auth_headers, 1)
        alert_id = self._open(
            db, phone, age=timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS_PER_WAVE + 60)
        )

        assert client.portal.call(fail_stale_deliveries, shared_scope(db)) == 0

        assert _delivery(db, str(alert_id), str(phone)).status == DeliveryStatus.PENDING.value

    def test_the_sweep_and_record_outcomes_lock_deliveries_in_key_order(
        self, client: TestClient, auth_headers: dict[str, str], db: Session
    ) -> None:
        phones = self._phones(client, auth_headers, 2)
        stale = self._open(db, *phones, age=timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS + 60))
        fresh = self._open(db, *phones, age=timedelta(0))
        statements: list[str] = []

        def capture(*args: Any) -> None:
            statements.append(" ".join(args[2].split()))

        engine = db.get_bind().engine
        event.listen(engine, "before_cursor_execute", capture)
        try:
            DeliveryLedger(db).fail_stale_deliveries()
            alert_service(db).record_outcomes(fresh, dict.fromkeys(phones, PushOutcome.DELIVERED))
        finally:
            event.remove(engine, "before_cursor_execute", capture)

        locks = [index for index, sql in enumerate(statements) if "FOR UPDATE" in sql]
        writes = [index for index, sql in enumerate(statements) if sql.startswith("UPDATE")]
        ordered = "ORDER BY alert_deliveries.alert_id, alert_deliveries.device_id FOR UPDATE OF"
        assert sum(ordered in statements[index] for index in locks) == 2
        assert "SKIP LOCKED" in next(sql for sql in statements if ordered in sql)
        assert all(
            any(lock < write for lock in locks) for write in writes
        ), "every delivery update follows a lock"
        assert _alert_status(db, str(stale)) == AlertStatus.FAILED.value

    def test_runs_in_the_periodic_pass(self) -> None:
        assert fail_stale_deliveries in PERIODIC_TASKS

    def test_the_threshold_outlasts_any_send_in_flight(self) -> None:
        waves = math.ceil(MAX_ALERT_TARGETS / PUSH_MAX_CONCURRENT_SENDS)
        assert ALERT_SEND_WORST_CASE_SECONDS == waves * PUSH_TARGET_WORST_CASE_SECONDS
        assert ALERT_DELIVERY_STALE_SECONDS > ALERT_SEND_WORST_CASE_SECONDS
        assert ALERT_DELIVERY_STALE_SECONDS > PUSH_TARGET_WORST_CASE_SECONDS * PUSH_MAX_RETRIES
        assert ALERT_DELIVERY_STALE_SECONDS > ALERT_PUSH_TTL_SECONDS


class TestTargetDeletedMidSend:
    """A target removed while its push is in flight is left out, not a 500."""

    @staticmethod
    def _delete_before_recording(
        monkeypatch: pytest.MonkeyPatch, db: Session, device_id: str
    ) -> None:
        """Delete this device after the alert is open and before its outcomes are recorded."""
        record = AlertService.record_outcomes

        def deleting(
            self: AlertService, alert_id: uuid.UUID, outcomes: dict[uuid.UUID, PushOutcome]
        ) -> SettledAlert:
            db.execute(delete(Device).where(Device.device_id == uuid.UUID(device_id)))
            return record(self, alert_id, outcomes)

        monkeypatch.setattr(AlertService, "record_outcomes", deleting)

    def test_the_survivors_are_reported_and_the_deleted_target_left_out(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        kept = register_device(client, auth_headers, install_id="kept")
        gone = register_device(client, auth_headers, install_id="gone")
        self._delete_before_recording(monkeypatch, db, gone["device_id"])

        sent = _send(client, auth_headers, kept["device_id"], gone["device_id"])

        assert len(mock_push.all_tokens) == 2
        assert [line["device_id"] for line in sent["delivery_status"]] == [kept["device_id"]]
        assert sent["delivery_status"][0]["status"] == DeliveryStatus.SENT.value
        assert sent["status"] == AlertStatus.SENT.value == _alert_status(db, sent["alert_id"])

    def test_a_send_whose_only_target_was_deleted_reports_nothing_delivered(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        gone = register_device(client, auth_headers)
        self._delete_before_recording(monkeypatch, db, gone["device_id"])

        response = client.post(
            "/alerts/send", json={"device_ids": [gone["device_id"]]}, headers=auth_headers
        )

        assert response.status_code == 200, response.text
        assert response.json()["message"] == MSG_ALERT_NOT_DELIVERED
        assert _content(response)["delivery_status"] == []
        assert _content(response)["status"] == AlertStatus.FAILED.value
        assert len(mock_push.all_tokens) == 1

    def test_an_alert_deleted_mid_send_reports_failed_with_no_deliveries(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db: Session,
        mock_push: PushRecorder,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The sender's account deletion cascades to the alert during the push: not a 500."""
        phone = register_device(client, auth_headers)
        record = AlertService.record_outcomes

        def deleting(
            self: AlertService, alert_id: uuid.UUID, outcomes: dict[uuid.UUID, PushOutcome]
        ) -> SettledAlert:
            db.execute(delete(AlertLog).where(AlertLog.alert_id == alert_id))
            return record(self, alert_id, outcomes)

        monkeypatch.setattr(AlertService, "record_outcomes", deleting)

        response = client.post(
            "/alerts/send", json={"device_ids": [phone["device_id"]]}, headers=auth_headers
        )

        assert response.status_code == 200, response.text
        assert response.json()["message"] == MSG_ALERT_NOT_DELIVERED
        assert _content(response)["status"] == AlertStatus.FAILED.value
        assert _content(response)["delivery_status"] == []
        assert len(mock_push.all_tokens) == 1
        assert db.execute(select(AlertDelivery)).first() is None
