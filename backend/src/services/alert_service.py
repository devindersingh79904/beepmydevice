"""Alert authorization, routing and audit logging."""

import uuid
from datetime import datetime, timedelta, timezone
from typing import NamedTuple

from sqlalchemy import (
    ColumnElement,
    DateTime,
    Interval,
    and_,
    case,
    cast,
    delete,
    func,
    literal,
    select,
    tuple_,
    update,
)
from sqlalchemy.orm import Session, selectinload

from src.models.alert_log import AlertDelivery, AlertLog
from src.models.device import Device
from src.services.device_service import effective_status, in_network_now, is_alertable
from src.services.network_service import dashboard_network_id, is_admin_or_member
from src.services.notification_service import PushOutcome
from src.utils.constants import (
    ALERT_DELIVERY_STALE_SECONDS,
    ALERT_DELIVERY_STALE_SECONDS_PER_WAVE,
    ALERT_LOG_RETENTION_DAYS,
    MSG_NO_NETWORK,
    MSG_NOT_NETWORK_MEMBER,
    PUSH_MAX_CONCURRENT_SENDS,
    AlertStatus,
    DeliveryStatus,
    ErrorCode,
)
from src.utils.logger import get_logger

logger = get_logger("alert_service")


class DifferentNetworksError(PermissionError):
    """Targets span more than one WiFi network (ALERT_001).

    Subclasses let the route map each cause to its own error code.
    """


class NotNetworkMemberError(PermissionError):
    """The sender neither administers nor belongs to the target network (ALERT_003)."""


class NoReachableTargetsError(ValueError):
    """Nothing on the network can be alerted right now (ALERT_002)."""


class AlertNotFoundError(LookupError):
    """No such alert was sent to this device, or the caller does not speak for it (ALERT_007).

    One answer for both, so alert and device IDs cannot be probed.
    """


class AlertNotDeliveredError(ValueError):
    """The push to this device failed or was never sent; it cannot be received (ALERT_008)."""


# What each push outcome means for the target's delivery row, and why it did
# not land. SUPPRESSED is the owner's choice, not a failure (BE-015).
_DELIVERY_FOR_OUTCOME: dict[PushOutcome, tuple[DeliveryStatus, ErrorCode | None]] = {
    PushOutcome.DELIVERED: (DeliveryStatus.SENT, None),
    PushOutcome.SUPPRESSED: (DeliveryStatus.SUPPRESSED, ErrorCode.NOTIFICATIONS_OFF),
    PushOutcome.NOT_CONFIGURED: (DeliveryStatus.FAILED, ErrorCode.PUSH_SERVICE_UNAVAILABLE),
    PushOutcome.TOKEN_INVALID: (DeliveryStatus.FAILED, ErrorCode.PUSH_NOTIFICATION_FAILED),
    PushOutcome.TRANSIENT_FAILURE: (DeliveryStatus.FAILED, ErrorCode.PUSH_NOTIFICATION_FAILED),
    PushOutcome.REJECTED: (DeliveryStatus.FAILED, ErrorCode.PUSH_NOTIFICATION_FAILED),
}


def delivery_for(outcome: PushOutcome) -> tuple[DeliveryStatus, ErrorCode | None]:
    """The delivery status a push outcome records, and its error code (None if delivered)."""
    return _DELIVERY_FOR_OUTCOME[outcome]


def _stale_before(now: datetime) -> ColumnElement[bool]:
    """Whether a delivery is PENDING past its alert's stale cutoff, as of ``now``.

    The cutoff is ALERT_DELIVERY_STALE_SECONDS_PER_WAVE for each wave of
    PUSH_MAX_CONCURRENT_SENDS targets the alert fans out to, and never less
    than ALERT_DELIVERY_STALE_SECONDS. The fixed floor is stated on its own
    so the ``created_at`` index can bound the scan; the PENDING filter is the
    predicate of ``ix_alert_deliveries_pending``.
    """
    targets = func.coalesce(func.cardinality(AlertLog.target_devices), 0)
    waves = (targets + (PUSH_MAX_CONCURRENT_SENDS - 1)) // PUSH_MAX_CONCURRENT_SENDS
    in_flight = func.make_interval(
        0, 0, 0, 0, 0, 0, waves * ALERT_DELIVERY_STALE_SECONDS_PER_WAVE, type_=Interval
    )
    return and_(
        AlertDelivery.status == DeliveryStatus.PENDING.value,
        AlertLog.created_at < now - timedelta(seconds=ALERT_DELIVERY_STALE_SECONDS),
        AlertLog.created_at < cast(literal(now), DateTime(timezone=True)) - in_flight,
    )


# A delivery in either state reached its device; an alert with one is not FAILED.
_REACHED: frozenset[str] = frozenset({DeliveryStatus.SENT.value, DeliveryStatus.RECEIVED.value})
# Only these may become RECEIVED: a push that failed or was never sent cannot ring.
_RECEIVABLE: frozenset[str] = frozenset({DeliveryStatus.PENDING.value, DeliveryStatus.SENT.value})


class StoredDelivery(NamedTuple):
    """One target's delivery as stored: its status, and why it failed (None if it did not)."""

    status: DeliveryStatus
    error_code: str | None


class SettledAlert(NamedTuple):
    """An alert as stored once its outcomes are recorded: overall and per target."""

    status: AlertStatus
    deliveries: dict[uuid.UUID, StoredDelivery]


class AlertService:
    """Decides whether an alert may be sent, and records that it was.

    Security-critical. Three checks, in order, all-or-nothing: targets share one
    network, the sender is its admin or a member (D12), and no target has left
    it (UNKNOWN). Targets need not be owned by the sender -- guests have no
    owner. Guests cannot send at all: a device token never reaches this class.
    """

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def resolve_targets(
        self,
        sender_id: uuid.UUID,
        device_ids: list[uuid.UUID],
    ) -> tuple[uuid.UUID, list[Device]]:
        """Run the three authorization checks and return the approved targets.

        Returns:
            The network the alert is scoped to, and the devices to beep, each
            with its owner loaded (one query, not one per device).

        Raises:
            PermissionError: If the targets span multiple networks, or the
                sender neither administers nor belongs to that network.
            ValueError: If a named target cannot be alerted, or if a
                whole-network alert finds nothing reachable.
        """
        if device_ids:
            return self._resolve_named_targets(sender_id, device_ids)
        return self._resolve_network_targets(sender_id)

    def _resolve_named_targets(
        self,
        sender_id: uuid.UUID,
        device_ids: list[uuid.UUID],
    ) -> tuple[uuid.UUID, list[Device]]:
        """Authorize an explicit target list."""
        targets = list(
            self._db.execute(
                select(Device)
                .options(selectinload(Device.user))
                .where(Device.device_id.in_(device_ids))
            ).scalars()
        )
        missing = set(device_ids) - {target.device_id for target in targets}
        if missing:
            raise NoReachableTargetsError(
                f"Unknown device(s): {sorted(str(item) for item in missing)}"
            )

        # Check 1 -- one network.
        wifi_ids = {target.wifi_id for target in targets}
        if len(wifi_ids) > 1:
            logger.warning(f"User {sender_id} tried to alert across {len(wifi_ids)} networks")
            raise DifferentNetworksError("All target devices must be on the same WiFi network")
        wifi_id = wifi_ids.pop()

        # Check 2 -- the sender is that network's admin or a member of it (D12).
        self._require_member(sender_id, wifi_id)

        # Check 3 -- no named target has left the network; reject, never drop.
        unreachable = [target for target in targets if not is_alertable(target)]
        if unreachable:
            names = ", ".join(
                f"{target.device_name or target.device_id} ({effective_status(target)})"
                for target in unreachable
            )
            raise NoReachableTargetsError(f"Device(s) cannot be alerted: {names}")
        return wifi_id, targets

    def _resolve_network_targets(self, sender_id: uuid.UUID) -> tuple[uuid.UUID, list[Device]]:
        """Authorize a whole-network alert: exactly the devices the list shows.

        OFFLINE devices are kept: a push still reaches a sleeping phone.
        """
        wifi_id = self._current_network(sender_id)
        self._require_member(sender_id, wifi_id)
        targets = list(
            self._db.execute(
                select(Device).options(selectinload(Device.user)).where(in_network_now(wifi_id))
            ).scalars()
        )
        if not targets:
            raise NoReachableTargetsError("No devices on this network are currently reachable")
        return wifi_id, targets

    def _current_network(self, user_id: uuid.UUID) -> uuid.UUID:
        """Return the network this user is alerting on: the one their list shows.

        Raises:
            ValueError: If the user neither administers nor belongs to a network.
        """
        wifi_id = dashboard_network_id(self._db, user_id)
        if wifi_id is None:
            raise NoReachableTargetsError(MSG_NO_NETWORK)
        return wifi_id

    def _require_member(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> None:
        """Raise unless this user administers the network or was invited into it.

        Raises:
            PermissionError: If the user does not belong to the network.
        """
        if not is_admin_or_member(self._db, wifi_id, user_id):
            logger.warning(f"User {user_id} does not belong to network {wifi_id}")
            raise NotNetworkMemberError(MSG_NOT_NETWORK_MEMBER)

    def get_alert_logs(
        self,
        user_id: uuid.UUID,
        page: int,
        limit: int,
    ) -> tuple[list[AlertLog], int]:
        """List one user's past alerts, newest first.

        Returns:
            The page of alerts and the total count before pagination.
        """
        total = self._db.execute(
            select(func.count()).select_from(AlertLog).where(AlertLog.sender_user_id == user_id)
        ).scalar_one()

        alerts = list(
            self._db.execute(
                select(AlertLog)
                .options(selectinload(AlertLog.deliveries))
                .where(AlertLog.sender_user_id == user_id)
                .order_by(AlertLog.created_at.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            ).scalars()
        )
        return alerts, total

    def get_device_alert_logs(
        self,
        user_id: uuid.UUID,
        device_id: uuid.UUID,
        page: int,
        limit: int,
    ) -> tuple[list[AlertLog], int]:
        """List the alerts that targeted one device, newest first.

        Scoped by network membership (D12), not ownership, so guests are
        covered; and to the device's current network, so a device that moved
        does not carry the old network's alerts (and its other device IDs) to
        its new network.

        Raises:
            LookupError: If no such device exists.
            PermissionError: If the caller does not belong to its network.
        """
        device = self._db.get(Device, device_id)
        if device is None:
            raise LookupError(f"No device with ID {device_id}")
        self._require_member(user_id, device.wifi_id)

        # target_devices holds IDs as text, which is how log_alert wrote them.
        targeted = AlertLog.target_devices.contains([str(device_id)]) & (
            AlertLog.wifi_id == device.wifi_id
        )
        total = self._db.execute(
            select(func.count()).select_from(AlertLog).where(targeted)
        ).scalar_one()
        alerts = list(
            self._db.execute(
                select(AlertLog)
                .options(selectinload(AlertLog.deliveries))
                .where(targeted)
                .order_by(AlertLog.created_at.desc())
                .offset((page - 1) * limit)
                .limit(limit)
            ).scalars()
        )
        return alerts, total

    def prune_expired_logs(self) -> int:
        """Delete alert history older than ALERT_LOG_RETENTION_DAYS, on every network.

        Returns:
            How many rows were deleted.
        """
        cutoff = datetime.now(timezone.utc) - timedelta(days=ALERT_LOG_RETENTION_DAYS)
        pruned = self._db.execute(delete(AlertLog).where(AlertLog.created_at < cutoff)).rowcount
        if pruned:
            logger.info(f"Pruned {pruned} alert log(s) older than {ALERT_LOG_RETENTION_DAYS} days")
        return int(pruned)

    def open_alert(
        self,
        sender_user_id: uuid.UUID,
        wifi_id: uuid.UUID,
        device_ids: list[uuid.UUID],
    ) -> uuid.UUID:
        """Write the alert and a PENDING delivery per target, before any push (FEAT-004).

        The overall status starts as SENT, the outcome while pushes are in
        flight; :meth:`record_outcomes` settles it.

        Returns:
            The new alert's ID, which every push carries.
        """
        alert = AlertLog(
            sender_user_id=sender_user_id,
            wifi_id=wifi_id,
            target_devices=[str(device_id) for device_id in device_ids],
            status=AlertStatus.SENT.value,
        )
        self._db.add(alert)
        self._db.flush()
        self._db.add_all(
            AlertDelivery(
                alert_id=alert.alert_id,
                device_id=device_id,
                status=DeliveryStatus.PENDING.value,
            )
            for device_id in device_ids
        )
        self._db.flush()
        return alert.alert_id

    def record_outcomes(
        self, alert_id: uuid.UUID, outcomes: dict[uuid.UUID, PushOutcome]
    ) -> SettledAlert:
        """Store each target's push outcome, then the alert's overall status.

        Only PENDING rows change: a phone that acknowledged before the
        provider answered stays RECEIVED, and so does the alert. SENT if any
        target was reached, else FAILED -- partial delivery shows per target.
        A target deleted during the send has no row left, and no outcome is
        stored for it.

        Returns:
            The alert's overall status and every delivery, as stored after the
            update -- not as the outcomes alone would have it.
        """
        pending = self._lock_deliveries(
            (AlertDelivery.alert_id == alert_id)
            & (AlertDelivery.status == DeliveryStatus.PENDING.value)
        )
        by_outcome: dict[PushOutcome, list[uuid.UUID]] = {}
        for _, device_id in pending:
            if device_id in outcomes:
                by_outcome.setdefault(outcomes[device_id], []).append(device_id)
        for outcome, device_ids in by_outcome.items():
            self._store_outcome(alert_id, device_ids, outcome)
        self._settle({alert_id})
        settled = self._read_settled(alert_id)
        logger.info(f"Alert {alert_id} to {len(outcomes)} device(s): {settled.status.value}")
        return settled

    def _lock_deliveries(
        self, condition: ColumnElement[bool], *, skip_locked: bool = False
    ) -> list[tuple[uuid.UUID, uuid.UUID]]:
        """Lock the matching delivery rows in key order; their (alert_id, device_id) keys.

        Every path that changes several deliveries locks them first, always in
        (alert_id, device_id) order and always before any alert_logs row, so
        a send recording its outcomes and the stale sweep cannot deadlock.
        """
        rows = self._db.execute(
            select(AlertDelivery.alert_id, AlertDelivery.device_id)
            .join(AlertLog, AlertLog.alert_id == AlertDelivery.alert_id)
            .where(condition)
            .order_by(AlertDelivery.alert_id, AlertDelivery.device_id)
            .with_for_update(of=AlertDelivery, skip_locked=skip_locked)
        ).all()
        return [(row.alert_id, row.device_id) for row in rows]

    def _store_outcome(
        self, alert_id: uuid.UUID, device_ids: list[uuid.UUID], outcome: PushOutcome
    ) -> None:
        """Move these locked PENDING deliveries to what their push came to."""
        delivery_status, error_code = delivery_for(outcome)
        self._db.execute(
            update(AlertDelivery)
            .where(
                AlertDelivery.alert_id == alert_id,
                AlertDelivery.device_id.in_(device_ids),
                AlertDelivery.status == DeliveryStatus.PENDING.value,
            )
            .values(
                status=delivery_status.value,
                error_code=None if error_code is None else error_code.value,
            )
            .execution_options(synchronize_session=False)
        )

    def _settle(self, alert_ids: set[uuid.UUID]) -> None:
        """Set each alert SENT if a stored delivery reached its target, else FAILED.

        A RECEIVED alert is left alone; the alerts are locked in ID order
        first and the condition re-checked after any lock wait, so a
        concurrent receipt is never undone and two settles cannot deadlock.
        """
        self._db.execute(
            select(AlertLog.alert_id)
            .where(AlertLog.alert_id.in_(alert_ids))
            .order_by(AlertLog.alert_id)
            .with_for_update()
        )
        reached = (
            select(AlertDelivery.alert_id)
            .where(
                AlertDelivery.alert_id == AlertLog.alert_id,
                AlertDelivery.status.in_(_REACHED),
            )
            .exists()
        )
        self._db.execute(
            update(AlertLog)
            .where(AlertLog.alert_id.in_(alert_ids), AlertLog.status != AlertStatus.RECEIVED.value)
            .values(status=case((reached, AlertStatus.SENT.value), else_=AlertStatus.FAILED.value))
            .execution_options(synchronize_session=False)
        )

    def _read_settled(self, alert_id: uuid.UUID) -> SettledAlert:
        """The alert's stored overall status and per-target deliveries.

        An alert deleted during the send -- its sender's account deletion
        cascades to it and its deliveries -- reads as FAILED with no
        deliveries: nothing it recorded is left to report.
        """
        status = self._db.execute(
            select(AlertLog.status).where(AlertLog.alert_id == alert_id)
        ).scalar_one_or_none()
        if status is None:
            return SettledAlert(AlertStatus.FAILED, {})
        rows = self._db.execute(
            select(AlertDelivery.device_id, AlertDelivery.status, AlertDelivery.error_code).where(
                AlertDelivery.alert_id == alert_id
            )
        ).all()
        deliveries = {
            row.device_id: StoredDelivery(DeliveryStatus(row.status), row.error_code)
            for row in rows
        }
        return SettledAlert(AlertStatus(status), deliveries)

    def fail_stale_deliveries(self) -> int:
        """Fail deliveries left PENDING past their alert's stale cutoff, then settle their alerts.

        Such a row belongs to a send whose process died after committing the
        alert and before recording the outcomes; nothing else will ever move
        it. It becomes FAILED with PUSH_001, and its alert FAILED unless some
        other target was reached or acknowledged it. The cutoff grows with
        the alert's target count (:func:`_stale_before`), so a large
        whole-network send still in flight is never overtaken; and a row a
        send has locked to record its outcome is skipped, not waited for.

        Returns:
            How many deliveries were failed.
        """
        stale = self._lock_deliveries(_stale_before(datetime.now(timezone.utc)), skip_locked=True)
        if not stale:
            return 0
        self._db.execute(
            update(AlertDelivery)
            .where(tuple_(AlertDelivery.alert_id, AlertDelivery.device_id).in_(stale))
            .values(
                status=DeliveryStatus.FAILED.value,
                error_code=ErrorCode.PUSH_SERVICE_UNAVAILABLE.value,
            )
            .execution_options(synchronize_session=False)
        )
        self._settle({alert_id for alert_id, _ in stale})
        logger.warning(f"Failed {len(stale)} delivery(ies) left PENDING by a lost send")
        return len(stale)

    def acknowledge(
        self,
        alert_id: uuid.UUID,
        device_id: uuid.UUID,
        *,
        user_id: uuid.UUID | None = None,
        token_device_id: uuid.UUID | None = None,
    ) -> bool:
        """Record that the target device received the alert: SENT (or PENDING) to RECEIVED.

        The caller speaks for the device with its own device token
        (``token_device_id``, a guest) or as its owner (``user_id``).
        Idempotent: acknowledging twice changes nothing the second time.

        Returns:
            True if this call recorded the receipt, False if it already was.

        Raises:
            LookupError: If the alert did not target this device, or the
                caller does not speak for it.
            ValueError: If the push to this device failed or was suppressed.
        """
        self._require_speaks_for(device_id, user_id, token_device_id)
        delivery = self._lock_delivery(alert_id, device_id)
        if delivery.status == DeliveryStatus.RECEIVED.value:
            return False
        if delivery.status not in _RECEIVABLE:
            raise AlertNotDeliveredError(f"Alert {alert_id} was {delivery.status} for {device_id}")
        self._mark_received(delivery)
        return True

    def _lock_delivery(self, alert_id: uuid.UUID, device_id: uuid.UUID) -> AlertDelivery:
        """The delivery row of this alert to this device, locked for update.

        Raises:
            LookupError: If the alert did not target this device.
        """
        delivery = self._db.execute(
            select(AlertDelivery)
            .where(AlertDelivery.alert_id == alert_id, AlertDelivery.device_id == device_id)
            .with_for_update()
        ).scalar_one_or_none()
        if delivery is None:
            raise AlertNotFoundError(f"No alert {alert_id} for device {device_id}")
        return delivery

    def _mark_received(self, delivery: AlertDelivery) -> None:
        """Move a locked delivery, and its alert, to RECEIVED."""
        delivery.status = DeliveryStatus.RECEIVED.value
        delivery.received_at = datetime.now(timezone.utc)
        self._db.execute(
            update(AlertLog)
            .where(AlertLog.alert_id == delivery.alert_id)
            .values(status=AlertStatus.RECEIVED.value)
        )
        self._db.flush()
        logger.info(f"Alert {delivery.alert_id} received by device {delivery.device_id}")

    def _require_speaks_for(
        self,
        device_id: uuid.UUID,
        user_id: uuid.UUID | None,
        token_device_id: uuid.UUID | None,
    ) -> None:
        """Raise unless the caller is this device (device token) or its owner (user token).

        Raises:
            LookupError: Otherwise, the same as for an unknown alert.
        """
        if token_device_id is not None:
            if token_device_id == device_id:
                return
        elif user_id is not None:
            owner = self._db.execute(
                select(Device.user_id).where(Device.device_id == device_id)
            ).scalar_one_or_none()
            if owner is not None and owner == user_id:
                return
        logger.warning(f"Refused a receipt for device {device_id} from another caller")
        raise AlertNotFoundError(f"Caller does not speak for device {device_id}")
