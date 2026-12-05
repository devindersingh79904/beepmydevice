"""Alert authorization, routing and audit logging."""

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.models.alert_log import AlertLog
from src.models.device import Device
from src.models.wifi_network import WiFiNetwork
from src.services.device_service import effective_status, is_alertable
from src.services.network_service import current_network_id
from src.utils.constants import DeviceStatus
from src.utils.logger import get_logger

logger = get_logger("alert_service")


class DifferentNetworksError(PermissionError):
    """Targets span more than one WiFi network (ALERT_001).

    Subclasses let the route map each cause to its own error code.
    """


class NotNetworkAdminError(PermissionError):
    """The sender does not administer the target network (ALERT_003)."""


class NoReachableTargetsError(ValueError):
    """Nothing on the network can be alerted right now (ALERT_002)."""


class AlertService:
    """Decides whether an alert may be sent, and records that it was.

    Security-critical. Three checks, in order, all-or-nothing: targets share one
    network, the sender administers it, and no target has left it (UNKNOWN).
    Targets need not be owned by the sender -- guests have no owner.
    """

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def resolve_targets(
        self,
        admin_user_id: uuid.UUID,
        device_ids: list[uuid.UUID],
    ) -> tuple[uuid.UUID, list[Device]]:
        """Run the three authorization checks and return the approved targets.

        Returns:
            The network the alert is scoped to, and the devices to beep.

        Raises:
            PermissionError: If the targets span multiple networks, or the
                sender is not that network's admin.
            ValueError: If a named target cannot be alerted, or if a
                whole-network alert finds nothing reachable.
        """
        if device_ids:
            return self._resolve_named_targets(admin_user_id, device_ids)
        return self._resolve_network_targets(admin_user_id)

    def _resolve_named_targets(
        self,
        admin_user_id: uuid.UUID,
        device_ids: list[uuid.UUID],
    ) -> tuple[uuid.UUID, list[Device]]:
        """Authorize an explicit target list."""
        targets = list(
            self._db.execute(select(Device).where(Device.device_id.in_(device_ids))).scalars()
        )
        missing = set(device_ids) - {target.device_id for target in targets}
        if missing:
            raise NoReachableTargetsError(
                f"Unknown device(s): {sorted(str(item) for item in missing)}"
            )

        # Check 1 -- one network.
        wifi_ids = {target.wifi_id for target in targets}
        if len(wifi_ids) > 1:
            logger.warning(f"User {admin_user_id} tried to alert across {len(wifi_ids)} networks")
            raise DifferentNetworksError("All target devices must be on the same WiFi network")
        wifi_id = wifi_ids.pop()

        # Check 2 -- the sender administers that network.
        self._require_admin(admin_user_id, wifi_id)

        # Check 3 -- no named target has left the network; reject, never drop.
        unreachable = [target for target in targets if not is_alertable(target)]
        if unreachable:
            names = ", ".join(
                f"{target.device_name or target.device_id} ({effective_status(target)})"
                for target in unreachable
            )
            raise NoReachableTargetsError(f"Device(s) cannot be alerted: {names}")
        return wifi_id, targets

    def _resolve_network_targets(self, admin_user_id: uuid.UUID) -> tuple[uuid.UUID, list[Device]]:
        """Authorize a whole-network alert, excluding UNKNOWN devices in SQL.

        OFFLINE devices are kept: a push still reaches a sleeping phone.
        """
        wifi_id = self._current_network(admin_user_id)
        self._require_admin(admin_user_id, wifi_id)
        targets = list(
            self._db.execute(
                select(Device).where(
                    Device.wifi_id == wifi_id,
                    Device.status != DeviceStatus.UNKNOWN.value,
                )
            ).scalars()
        )
        if not targets:
            raise NoReachableTargetsError("No devices on this network are currently reachable")
        return wifi_id, targets

    def _current_network(self, user_id: uuid.UUID) -> uuid.UUID:
        """Return the network this user is alerting on.

        Raises:
            ValueError: If the user administers no network.
        """
        wifi_id = current_network_id(self._db, user_id)
        if wifi_id is None:
            raise NoReachableTargetsError("You do not have a registered WiFi network")
        return wifi_id

    def _require_admin(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> None:
        """Raise unless this user administers the network.

        Raises:
            PermissionError: If the user is not the network's admin.
        """
        if not self.verify_admin(user_id, wifi_id):
            logger.warning(f"User {user_id} is not admin of network {wifi_id}")
            raise NotNetworkAdminError("You do not administer this WiFi network")

    def verify_admin(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> bool:
        """Return True if this user owns the network and may alert on it."""
        owner_id = self._db.execute(
            select(WiFiNetwork.user_id).where(WiFiNetwork.wifi_id == wifi_id)
        ).scalar_one_or_none()
        return owner_id is not None and owner_id == user_id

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

        Scoped by network admin, not ownership, so guests are covered; and to
        the device's current network, so a device that moved does not carry the
        old network's alerts (and its other device IDs) to its new admin.

        Raises:
            LookupError: If no such device exists.
            PermissionError: If the caller does not administer its network.
        """
        device = self._db.get(Device, device_id)
        if device is None:
            raise LookupError(f"No device with ID {device_id}")
        self._require_admin(user_id, device.wifi_id)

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
