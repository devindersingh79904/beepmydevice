"""The delivery rows of sent alerts: outcomes, the overall status, the stale sweep (FEAT-004).

Every path that changes several deliveries locks them first, always in
(alert_id, device_id) order and always before any alert_logs row, so a send
recording its outcomes and the stale sweep cannot deadlock.
"""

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
    func,
    literal,
    select,
    tuple_,
    update,
)
from sqlalchemy.orm import Session

from src.models.alert_log import AlertDelivery, AlertLog
from src.services.notification_service import PushOutcome
from src.utils.constants import (
    ALERT_DELIVERY_STALE_SECONDS,
    ALERT_DELIVERY_STALE_SECONDS_PER_WAVE,
    PUSH_MAX_CONCURRENT_SENDS,
    AlertStatus,
    DeliveryStatus,
    ErrorCode,
)
from src.utils.logger import get_logger

logger = get_logger("alert_ledger")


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
RECEIVABLE: frozenset[str] = frozenset({DeliveryStatus.PENDING.value, DeliveryStatus.SENT.value})


class StoredDelivery(NamedTuple):
    """One target's delivery as stored: its status, and why it failed (None if it did not)."""

    status: DeliveryStatus
    error_code: str | None


class SettledAlert(NamedTuple):
    """An alert as stored once its outcomes are recorded: overall and per target."""

    status: AlertStatus
    deliveries: dict[uuid.UUID, StoredDelivery]


class DeliveryLedger:
    """Records what each push came to, and settles each alert's overall status."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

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
        pending = self.lock_deliveries(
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

    def lock_deliveries(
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
        stale = self.lock_deliveries(_stale_before(datetime.now(timezone.utc)), skip_locked=True)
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
