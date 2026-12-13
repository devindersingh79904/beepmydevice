"""Who belongs to a network besides its admin: joining, listing, removing, leaving.

Only an invite makes a member (decision D1). Redeeming one moves the user's
phones out of the networks registration made for them automatically, and
removes any such network that is then empty (decision D10). Removing a member,
or a member leaving, takes that member's devices off the network with them, so
they cannot come back without a new invite.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from src.models.device import Device
from src.models.network_member import NetworkMember
from src.models.user import User
from src.models.wifi_network import WiFiNetwork
from src.services.network_service import current_network_id, is_member, network_has_bssid
from src.utils.constants import DeviceStatus
from src.utils.logger import get_logger

logger = get_logger("membership_service")


class MemberNotFoundError(LookupError):
    """The user is not a member of that network (NETWORK_001)."""


@dataclass(frozen=True)
class Member:
    """A member of the caller's network, as its admin sees them."""

    user_id: uuid.UUID
    email: str
    joined_at: datetime
    device_count: int


@dataclass(frozen=True)
class Membership:
    """A network the caller was invited into."""

    wifi_id: uuid.UUID
    # The network's label: the admin's name for it, else its SSID.
    network_name: str | None
    joined_at: datetime


class MembershipService:
    """Keeps ``network_members`` and the member devices that go with it."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def join(self, user_id: uuid.UUID, network: WiFiNetwork) -> None:
        """Admit a user to a network and bring their phones into it.

        Their devices in networks made automatically for them move here
        (ONLINE if last seen on one of its BSSIDs, else UNKNOWN until they are), and such a
        network left with no devices and no members is deleted. A network the
        user chose to create is left alone. A no-op for the network's admin.
        """
        if network.user_id == user_id:
            return
        self._add(network.wifi_id, user_id)
        for old in self._auto_networks(user_id, exclude=network.wifi_id):
            self._move_devices(old, user_id, network)
            if self._is_empty(old.wifi_id):
                self._db.delete(old)
                logger.info(f"Removed empty automatic network {old.wifi_id} of user {user_id}")
        self._db.flush()

    def list_members(self, admin_user_id: uuid.UUID) -> list[Member]:
        """The members of the caller's dashboard network, oldest first; none without one."""
        wifi_id = current_network_id(self._db, admin_user_id)
        if wifi_id is None:
            return []
        devices = (
            select(func.count())
            .select_from(Device)
            .where(Device.wifi_id == wifi_id, Device.user_id == NetworkMember.user_id)
            .scalar_subquery()
        )
        rows = self._db.execute(
            select(User.user_id, User.email, NetworkMember.created_at, devices)
            .join(NetworkMember, NetworkMember.user_id == User.user_id)
            .where(NetworkMember.wifi_id == wifi_id)
            .order_by(NetworkMember.created_at, User.email)
        ).all()
        return [Member(*row) for row in rows]

    def remove_member(self, admin_user_id: uuid.UUID, member_user_id: uuid.UUID) -> int:
        """Remove a member, and their devices, from the caller's dashboard network.

        Returns:
            How many of the member's devices were removed.

        Raises:
            MemberNotFoundError: If that user is not a member of it.
        """
        wifi_id = current_network_id(self._db, admin_user_id)
        if wifi_id is None or not is_member(self._db, wifi_id, member_user_id):
            raise MemberNotFoundError(f"User {member_user_id} is not a member")
        return self.expel(wifi_id, member_user_id)

    def list_memberships(self, user_id: uuid.UUID) -> list[Membership]:
        """The networks this user was invited into, newest first."""
        rows = self._db.execute(
            select(WiFiNetwork.wifi_id, WiFiNetwork.label, NetworkMember.created_at)
            .join(NetworkMember, NetworkMember.wifi_id == WiFiNetwork.wifi_id)
            .where(NetworkMember.user_id == user_id)
            .order_by(NetworkMember.created_at.desc(), WiFiNetwork.wifi_id)
        ).all()
        return [Membership(*row) for row in rows]

    def leave(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> int:
        """Leave a network one was invited into, taking one's devices off it.

        Returns:
            How many of the user's devices were removed.

        Raises:
            MemberNotFoundError: If the user is not a member of that network.
        """
        if not is_member(self._db, wifi_id, user_id):
            raise MemberNotFoundError(f"User {user_id} is not a member of {wifi_id}")
        return self.expel(wifi_id, user_id)

    def expel(self, wifi_id: uuid.UUID, user_id: uuid.UUID) -> int:
        """Revoke a membership, if any, and delete that user's devices on the network.

        Returns:
            How many device rows were deleted.
        """
        member = self._db.get(NetworkMember, (wifi_id, user_id))
        if member is not None:
            self._db.delete(member)
        devices = self._user_devices(wifi_id, user_id)
        for device in devices:
            self._db.delete(device)
        self._db.flush()
        logger.info(f"User {user_id} and {len(devices)} device(s) left network {wifi_id}")
        return len(devices)

    def _add(self, wifi_id: uuid.UUID, user_id: uuid.UUID) -> None:
        """Insert the membership; idempotent, and safe against a racing redeem."""
        self._db.flush()
        self._db.execute(
            insert(NetworkMember)
            .values(wifi_id=wifi_id, user_id=user_id)
            .on_conflict_do_nothing(index_elements=["wifi_id", "user_id"])
        )
        logger.info(f"User {user_id} admitted to network {wifi_id}")

    def _auto_networks(self, user_id: uuid.UUID, exclude: uuid.UUID) -> list[WiFiNetwork]:
        """The networks registration made for this user, other than ``exclude``."""
        return list(
            self._db.execute(
                select(WiFiNetwork).where(
                    WiFiNetwork.user_id == user_id,
                    WiFiNetwork.auto_created.is_(True),
                    WiFiNetwork.wifi_id != exclude,
                )
            ).scalars()
        )

    def _move_devices(self, old: WiFiNetwork, user_id: uuid.UUID, new: WiFiNetwork) -> None:
        """Move this user's devices to another network: home if last seen on its WiFi, else away."""
        for device in self._user_devices(old.wifi_id, user_id):
            device.wifi_network = new
            home = device.last_bssid is not None and network_has_bssid(
                self._db, new.wifi_id, device.last_bssid
            )
            device.status = (DeviceStatus.ONLINE if home else DeviceStatus.UNKNOWN).value
            logger.info(f"Device {device.device_id} moved to network {new.wifi_id}")
        self._db.flush()

    def _is_empty(self, wifi_id: uuid.UUID) -> bool:
        """True when a network holds no devices and has no members."""
        for column in (Device.wifi_id, NetworkMember.wifi_id):
            if self._db.execute(select(column).where(column == wifi_id)).first() is not None:
                return False
        return True

    def _user_devices(self, wifi_id: uuid.UUID, user_id: uuid.UUID) -> list[Device]:
        """This user's devices on one network."""
        return list(
            self._db.execute(
                select(Device).where(Device.wifi_id == wifi_id, Device.user_id == user_id)
            ).scalars()
        )
