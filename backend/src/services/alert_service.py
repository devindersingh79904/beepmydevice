"""Alert authorization: who may beep which devices, and writing the alert (D12)."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from src.models.alert_log import AlertDelivery, AlertLog
from src.models.device import Device
from src.services.alert_ledger import DeliveryLedger, SettledAlert
from src.services.device_service import effective_status, in_network_now, is_alertable
from src.services.network_service import dashboard_network_id, is_admin_or_member
from src.services.notification_service import PushOutcome
from src.utils.constants import (
    MSG_ALERT_ACROSS_NETWORKS,
    MSG_NO_NETWORK,
    MSG_NOT_NETWORK_MEMBER,
    MSG_NOTHING_REACHABLE,
    MSG_UNALERTABLE_TARGETS,
    MSG_UNKNOWN_TARGETS,
    AlertStatus,
    DeliveryStatus,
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


class AlertService:
    """Decides whether an alert may be sent, and records that it was.

    History lives in ``AlertHistoryService``, receipts in ``AlertReceiptService``
    and the delivery rows' bookkeeping in ``DeliveryLedger`` (QUAL-011).

    Security-critical. Three checks, in order, all-or-nothing: targets share one
    network, the sender is its admin or a member (D12), and no target has left
    it (UNKNOWN). Targets need not be owned by the sender -- guests have no
    owner. Guests cannot send at all: a device token never reaches this class.
    """

    def __init__(self, db: Session, ledger: DeliveryLedger) -> None:
        """Store the injected request-scoped session and the delivery ledger."""
        self._db = db
        self._ledger = ledger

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
        """Authorize an explicit target list: the three checks, in order."""
        targets = self._load_targets(device_ids)
        # Check 1 -- one network.
        wifi_ids = {target.wifi_id for target in targets}
        if len(wifi_ids) > 1:
            logger.warning(f"User {sender_id} tried to alert across {len(wifi_ids)} networks")
            raise DifferentNetworksError(MSG_ALERT_ACROSS_NETWORKS)
        wifi_id = wifi_ids.pop()
        # Check 2 -- the sender is that network's admin or a member of it (D12).
        require_member(self._db, sender_id, wifi_id)
        # Check 3 -- no named target has left the network; reject, never drop.
        unreachable = [target for target in targets if not is_alertable(target)]
        if unreachable:
            names = ", ".join(
                f"{target.device_name} ({effective_status(target)})" for target in unreachable
            )
            raise NoReachableTargetsError(MSG_UNALERTABLE_TARGETS.format(devices=names))
        return wifi_id, targets

    def _load_targets(self, device_ids: list[uuid.UUID]) -> list[Device]:
        """Every named device, owner loaded; NoReachableTargetsError names any missing."""
        targets = list(
            self._db.execute(
                select(Device)
                .options(selectinload(Device.user))
                .where(Device.device_id.in_(device_ids))
            ).scalars()
        )
        missing = set(device_ids) - {target.device_id for target in targets}
        if missing:
            listed = str(sorted(str(item) for item in missing))
            raise NoReachableTargetsError(MSG_UNKNOWN_TARGETS.format(devices=listed))
        return targets

    def _resolve_network_targets(self, sender_id: uuid.UUID) -> tuple[uuid.UUID, list[Device]]:
        """Authorize a whole-network alert: exactly the devices the list shows.

        OFFLINE devices are kept: a push still reaches a sleeping phone.
        """
        wifi_id = self._current_network(sender_id)
        require_member(self._db, sender_id, wifi_id)
        targets = list(
            self._db.execute(
                select(Device).options(selectinload(Device.user)).where(in_network_now(wifi_id))
            ).scalars()
        )
        if not targets:
            raise NoReachableTargetsError(MSG_NOTHING_REACHABLE)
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

        See ``DeliveryLedger.record_outcomes``; returns what was stored.
        """
        return self._ledger.record_outcomes(alert_id, outcomes)


def require_member(db: Session, user_id: uuid.UUID, wifi_id: uuid.UUID) -> None:
    """Raise unless this user administers the network or was invited into it (D12).

    Raises:
        NotNetworkMemberError: If the user does not belong to the network.
    """
    if not is_admin_or_member(db, wifi_id, user_id):
        logger.warning(f"User {user_id} does not belong to network {wifi_id}")
        raise NotNetworkMemberError(MSG_NOT_NETWORK_MEMBER)
