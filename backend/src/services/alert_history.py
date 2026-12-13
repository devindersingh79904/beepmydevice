"""Alert history: listing who was beeped, and pruning past the retention period (R-011)."""

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import ColumnElement, delete, func, select
from sqlalchemy.orm import Session, selectinload

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.services.alert_service import require_member
from src.utils.constants import ALERT_LOG_RETENTION_DAYS
from src.utils.logger import get_logger

logger = get_logger("alert_history")


class AlertHistoryService:
    """Reads and prunes ``alert_logs``."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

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
        return self._page(AlertLog.sender_user_id == user_id, page, limit)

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
        require_member(self._db, user_id, device.wifi_id)
        # target_devices holds IDs as text, which is how open_alert wrote them.
        targeted = AlertLog.target_devices.contains([str(device_id)]) & (
            AlertLog.wifi_id == device.wifi_id
        )
        return self._page(targeted, page, limit)

    def _page(
        self, condition: ColumnElement[bool], page: int, limit: int
    ) -> tuple[list[AlertLog], int]:
        """One page of the matching alerts, newest first, and how many match in all."""
        total = self._db.execute(
            select(func.count()).select_from(AlertLog).where(condition)
        ).scalar_one()
        alerts = list(
            self._db.execute(
                select(AlertLog)
                .options(selectinload(AlertLog.deliveries))
                .where(condition)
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
