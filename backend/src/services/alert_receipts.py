"""Alert receipts: a target phone saying the push arrived (FEAT-004)."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from src.models.alert_log import AlertDelivery, AlertLog
from src.models.device import Device
from src.services.alert_ledger import RECEIVABLE
from src.utils.constants import AlertStatus, DeliveryStatus
from src.utils.logger import get_logger

logger = get_logger("alert_receipts")


class AlertNotFoundError(LookupError):
    """No such alert was sent to this device, or the caller does not speak for it (ALERT_007).

    One answer for both, so alert and device IDs cannot be probed.
    """


class AlertNotDeliveredError(ValueError):
    """The push to this device failed or was never sent; it cannot be received (ALERT_008)."""


class AlertReceiptService:
    """Moves a delivery, and its alert, to RECEIVED when the target phone answers."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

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
        if delivery.status not in RECEIVABLE:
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
