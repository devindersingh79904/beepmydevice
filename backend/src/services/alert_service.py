"""Alert authorization, routing and audit logging."""

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.services.device_service import effective_status, in_network_now, is_alertable
from src.services.network_service import dashboard_network_id, is_admin_or_member
from src.utils.constants import ALERT_LOG_RETENTION_DAYS, MSG_NO_NETWORK, MSG_NOT_NETWORK_MEMBER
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

    def log_alert(
        self,
        sender_user_id: uuid.UUID,
        wifi_id: uuid.UUID,
        device_ids: list[uuid.UUID],
        status: str,
    ) -> uuid.UUID:
        """Write an audit record for one alert attempt."""
        alert = AlertLog(
            sender_user_id=sender_user_id,
            wifi_id=wifi_id,
            target_devices=[str(device_id) for device_id in device_ids],
            status=status,
        )
        self._db.add(alert)
        self._db.flush()
        logger.info(
            f"Alert {alert.alert_id} by {sender_user_id} on {wifi_id} "
            f"targeting {len(device_ids)} device(s): {status}"
        )
        return alert.alert_id
