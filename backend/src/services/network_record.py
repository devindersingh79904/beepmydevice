"""The caller's network as a record: its name, SSID, radios and membership (FEAT-009).

The network is the one the caller's device list shows (``dashboard_network_id``):
the oldest they administer, else the newest they were invited into. Anyone who
belongs to it may read it; only its admin may rename it. Renaming sets
``display_name`` and never the SSID, which BSSID adoption matches on.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.models.network_bssid import NetworkBssid
from src.models.network_member import NetworkMember
from src.models.wifi_network import WiFiNetwork
from src.services.network_service import dashboard_network_id
from src.utils.constants import (
    MSG_NO_NETWORK,
    NETWORK_NAME_MAX_LENGTH,
    NETWORK_NAME_MIN_LENGTH,
)
from src.utils.logger import get_logger

logger = get_logger("network_record")


class NoNetworkError(LookupError):
    """The caller neither administers nor belongs to a network (NETWORK_002)."""


class NotNetworkAdminError(PermissionError):
    """Only the network's admin may change it (NETWORK_003)."""


class InvalidNetworkNameError(ValueError):
    """The name is empty or too long once trimmed (VAL_002)."""


@dataclass(frozen=True)
class NetworkRecord:
    """One network as its admin or a member sees it.

    Attributes:
        name: The admin's name for it; None until they give one.
        ssid: The WiFi name the phones report; None if none has yet.
        bssids: Every radio of the network, sorted.
        is_admin: Whether the caller administers it.
        member_count: The invited members, not counting the admin.
    """

    wifi_id: uuid.UUID
    name: str | None
    ssid: str | None
    bssids: list[str]
    is_admin: bool
    member_count: int
    created_at: datetime


def clean_network_name(name: str) -> str:
    """The name trimmed, if its length is within bounds.

    Raises:
        InvalidNetworkNameError: If it is empty or longer than NETWORK_NAME_MAX_LENGTH.
    """
    trimmed = name.strip()
    if not NETWORK_NAME_MIN_LENGTH <= len(trimmed) <= NETWORK_NAME_MAX_LENGTH:
        raise InvalidNetworkNameError("Network name length out of bounds")
    return trimmed


class NetworkRecordService:
    """Reads and renames the caller's dashboard network."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def current(self, user_id: uuid.UUID) -> NetworkRecord:
        """The network the caller's device list shows.

        Raises:
            NoNetworkError: If they neither administer nor belong to one.
        """
        return self._record(self._network(user_id), user_id)

    def rename(self, user_id: uuid.UUID, name: str) -> NetworkRecord:
        """Give the caller's network a display name; its SSID is left alone.

        Raises:
            NoNetworkError: If they neither administer nor belong to one.
            NotNetworkAdminError: If they are a member, not its admin.
            InvalidNetworkNameError: If the trimmed name is out of bounds.
        """
        cleaned = clean_network_name(name)
        network = self._network(user_id)
        if network.user_id != user_id:
            logger.warning(f"User {user_id} tried to rename network {network.wifi_id}")
            raise NotNetworkAdminError("Only the network's admin can rename it")
        network.display_name = cleaned
        self._db.flush()
        logger.info(f"Network {network.wifi_id} renamed by its admin")
        return self._record(network, user_id)

    def _network(self, user_id: uuid.UUID) -> WiFiNetwork:
        """The caller's dashboard network, loaded."""
        wifi_id = dashboard_network_id(self._db, user_id)
        network = self._db.get(WiFiNetwork, wifi_id) if wifi_id is not None else None
        if network is None:
            raise NoNetworkError(MSG_NO_NETWORK)
        return network

    def _record(self, network: WiFiNetwork, user_id: uuid.UUID) -> NetworkRecord:
        """Assemble the record of a loaded network for this caller."""
        return NetworkRecord(
            wifi_id=network.wifi_id,
            name=network.display_name,
            ssid=network.network_name,
            bssids=self._bssids(network.wifi_id),
            is_admin=network.user_id == user_id,
            member_count=self._member_count(network.wifi_id),
            created_at=network.created_at,
        )

    def _bssids(self, wifi_id: uuid.UUID) -> list[str]:
        """Every BSSID of the network, sorted."""
        rows = self._db.execute(
            select(NetworkBssid.mac_address)
            .where(NetworkBssid.wifi_id == wifi_id)
            .order_by(NetworkBssid.mac_address)
        )
        return list(rows.scalars())

    def _member_count(self, wifi_id: uuid.UUID) -> int:
        """How many users were invited into the network."""
        return int(
            self._db.execute(
                select(func.count())
                .select_from(NetworkMember)
                .where(NetworkMember.wifi_id == wifi_id)
            ).scalar_one()
        )
