"""The device registry: listing, access checks, heartbeats, the offline sweep, removal."""

import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from src.models.device import Device
from src.services.device_registration import record_presence
from src.services.membership_service import MembershipService
from src.services.network_service import dashboard_network_id, is_admin_or_member
from src.utils.constants import (
    MSG_NO_NETWORK,
    MSG_NOT_NETWORK_ADMIN_DEVICE,
    MSG_NOT_NETWORK_MEMBER,
    OFFLINE_THRESHOLD_SECONDS,
    DeviceStatus,
)
from src.utils.logger import get_logger
from src.utils.validators import normalize_mac_address

logger = get_logger("device_service")


def heartbeat_cutoff() -> datetime:
    """The moment before which a heartbeat is too old to count as reachable."""
    return datetime.now(timezone.utc) - timedelta(seconds=OFFLINE_THRESHOLD_SECONDS)


def effective_status(device: Device) -> str:
    """Return a device's status as of now; staleness is derived on read.

    UNKNOWN sticks until a heartbeat from the registered network clears it.
    """
    if device.status == DeviceStatus.UNKNOWN.value:
        return DeviceStatus.UNKNOWN.value
    if device.last_heartbeat is None:
        return DeviceStatus.OFFLINE.value

    last_heartbeat = device.last_heartbeat
    if last_heartbeat.tzinfo is None:
        last_heartbeat = last_heartbeat.replace(tzinfo=timezone.utc)
    if last_heartbeat < heartbeat_cutoff():
        return DeviceStatus.OFFLINE.value
    return device.status


def is_alertable(device: Device) -> bool:
    """True unless UNKNOWN (left the network); OFFLINE phones still get pushes.

    About the target only: who may send is a separate check, membership of the
    target's network (D12), and ownership of the target is never required.
    Mirrored in web/src/utils/devices.ts and frontend/src/utils/helpers.ts.
    """
    return effective_status(device) != DeviceStatus.UNKNOWN.value


def in_network_now(wifi_id: uuid.UUID) -> ColumnElement[bool]:
    """SQL condition for a device that belongs to this network now (D2).

    Excludes only UNKNOWN (left the network). Superseded rows need no filter:
    registration deletes them, and the unique indexes keep them from coming back.
    Shared by the device list and the whole-network alert, so the two agree.
    """
    return (Device.wifi_id == wifi_id) & (Device.status != DeviceStatus.UNKNOWN.value)


class DeviceService:
    """Owns the device registry: who may see or manage a device, its liveness, its removal.

    Registration lives in ``DeviceRegistrar``; guest tokens in ``device_tokens``.
    """

    def __init__(self, db: Session, members: MembershipService) -> None:
        """Store the injected request-scoped session and membership service."""
        self._db = db
        self._members = members

    # -- queries ------------------------------------------------------------

    def get_devices(
        self,
        user_id: uuid.UUID,
        wifi_id: uuid.UUID,
        page: int,
        limit: int,
    ) -> tuple[list[Device], int]:
        """List the devices that belong to one network now, guests included (D2).

        A device that has left (UNKNOWN) is not listed; OFFLINE ones are, since
        a push still reaches them. Ordered by name, then ID: a key no heartbeat
        changes, so paging never repeats or skips a device (BE-010). Callers
        must already have confirmed the user belongs to the network (D12).

        Returns:
            The page of devices and the total count before pagination.
        """
        listed = in_network_now(wifi_id)
        total = self._db.execute(
            select(func.count()).select_from(Device).where(listed)
        ).scalar_one()
        devices = list(
            self._db.execute(
                select(Device)
                .where(listed)
                .order_by(Device.device_name, Device.device_id)
                .offset((page - 1) * limit)
                .limit(limit)
            ).scalars()
        )

        logger.debug(f"Listed {len(devices)}/{total} devices on {wifi_id} for user {user_id}")
        return devices, total

    def get_device(self, device_id: uuid.UUID) -> Device:
        """Fetch one device.

        Raises:
            LookupError: If no device has that ID.
        """
        device = self._db.get(Device, device_id)
        if device is None:
            raise LookupError(f"No device with ID {device_id}")
        return device

    def get_visible_device(self, user_id: uuid.UUID, device_id: uuid.UUID) -> Device:
        """Fetch one device for a user who belongs to its network (D12).

        Raises:
            LookupError: If no device has that ID.
            PermissionError: If the user neither administers nor belongs to its network.
        """
        device = self.get_device(device_id)
        if not is_admin_or_member(self._db, device.wifi_id, user_id):
            raise PermissionError(MSG_NOT_NETWORK_MEMBER)
        return device

    def get_administered_device(self, user_id: uuid.UUID, device_id: uuid.UUID) -> Device:
        """Fetch one device for the admin of its network; guests have no owner to ask.

        Loads the network here, under ``run_blocking``, not lazily on the event loop (R-010).

        Raises:
            LookupError: If no device has that ID.
            PermissionError: If the user does not administer its network.
        """
        device = self.get_device(device_id)
        if device.wifi_network.user_id != user_id:
            logger.warning(f"User {user_id} touched device {device_id} on another network")
            raise PermissionError(MSG_NOT_NETWORK_ADMIN_DEVICE)
        return device

    def get_dashboard_wifi_id(self, user_id: uuid.UUID) -> uuid.UUID:
        """Return the network whose devices this user sees (D12).

        Raises:
            LookupError: If the user neither administers nor belongs to a network.
        """
        wifi_id = dashboard_network_id(self._db, user_id)
        if wifi_id is None:
            raise LookupError(MSG_NO_NETWORK)
        return wifi_id

    # -- mutations ----------------------------------------------------------

    def update_heartbeat(
        self,
        device_id: uuid.UUID,
        battery_level: int | None,
        wifi_mac: str,
    ) -> bool:
        """Record a heartbeat and recompute the device status.

        ONLINE if wifi_mac is any BSSID of the device's own network, otherwise
        UNKNOWN -- which makes the device unalertable. Another account's network
        on the same BSSID does not count.
        """
        device = self.get_device(device_id)
        # Never moves the device: a heartbeat from elsewhere only marks it away.
        on_registered_network = record_presence(self._db, device, wifi_mac)
        if battery_level is not None:
            device.battery_level = battery_level
        self._db.flush()

        if not on_registered_network:
            logger.warning(
                f"Device {device_id} reported MAC {normalize_mac_address(wifi_mac)} outside "
                f"network {device.wifi_id}; marked UNKNOWN and no longer alertable"
            )
        return True

    def sweep_offline(self) -> list[Device]:
        """Store OFFLINE on every ONLINE device whose heartbeat went quiet, and return them.

        Status is still derived on read (``effective_status``); storing it is
        what lets the transition be pushed to dashboards once (BE-012). The next
        heartbeat sets the device ONLINE again. UNKNOWN is left alone.
        """
        quiet_ids = self._mark_quiet_offline()
        if not quiet_ids:
            return []
        logger.info(f"Marked {len(quiet_ids)} quiet device(s) offline")
        return list(
            self._db.execute(
                select(Device)
                .where(Device.device_id.in_(quiet_ids))
                .execution_options(populate_existing=True)
            ).scalars()
        )

    def _mark_quiet_offline(self) -> list[uuid.UUID]:
        """Set OFFLINE on every quiet ONLINE device; their IDs.

        One conditional UPDATE (BE-029): a heartbeat committed between a
        SELECT and a write would otherwise be overwritten with OFFLINE.
        """
        quiet = or_(Device.last_heartbeat.is_(None), Device.last_heartbeat < heartbeat_cutoff())
        return list(
            self._db.execute(
                update(Device)
                .where(Device.status == DeviceStatus.ONLINE.value, quiet)
                .values(status=DeviceStatus.OFFLINE.value)
                .returning(Device.device_id)
                .execution_options(synchronize_session=False)
            ).scalars()
        )

    def remove_device(self, device_id: uuid.UUID) -> int:
        """Delete a device; for an invited member, revoke their membership too.

        A removed device cannot come back without a new invite: a guest's row
        is gone, so its device token finds nothing, and a member's devices go
        with the membership that let them in.

        Returns:
            How many device rows were deleted.
        """
        device = self.get_device(device_id)
        network = device.wifi_network
        owner = device.user_id
        if owner is not None and owner != network.user_id:
            return self._members.expel(network.wifi_id, owner)
        self._db.delete(device)
        self._db.flush()
        logger.info(f"Removed device {device_id} from network {network.wifi_id}")
        return 1
