"""What a phone reported seeing on its WiFi network.

The scan runs on the phone, never here: from the datacenter a subnet scan sees
other tenants' machines, not the user's home. Every row is client-supplied,
display-only and never alertable.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import Insert, insert
from sqlalchemy.orm import Session

from src.models.discovered_device import DiscoveredDevice
from src.models.wifi_network import WiFiNetwork
from src.schemas.discovery import DiscoveredDeviceInput
from src.services.network_service import admin_network_for_bssid
from src.utils.constants import (
    DISCOVERY_RETENTION_HOURS,
    MSG_NO_SUCH_DISCOVERED,
    MSG_NOT_SCAN_NETWORK_ADMIN,
)
from src.utils.logger import get_logger
from src.utils.validators import normalize_mac_address

logger = get_logger("discovery_service")


class UnknownScanNetworkError(PermissionError):
    """The scan names a network the caller does not administer (DEVICE_005)."""


class DiscoveryService:
    """Records and reads WiFi scan observations."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def record_scan(
        self,
        user_id: uuid.UUID,
        wifi_mac: str,
        observations: list[DiscoveredDeviceInput],
    ) -> int:
        """Replace what is known about a network with what a scan just saw.

        Never creates the network: that would let any account claim any router
        by naming its MAC.

        Returns:
            How many observations were recorded.

        Raises:
            UnknownScanNetworkError: If no network with this MAC is
                administered by this user.
        """
        wifi_id = self._require_admin(user_id, wifi_mac)
        self._drop_stale(wifi_id)

        seen: set[str] = set()
        recorded = 0
        for observation in observations:
            # mDNS and the sweep can both report one IP; the unique
            # constraint would reject the duplicate within one flush.
            if observation.ip_address in seen:
                continue
            seen.add(observation.ip_address)
            self._upsert(wifi_id, observation)
            recorded += 1

        self._db.flush()
        logger.info(f"Recorded {recorded} observation(s) on network {wifi_id}")
        return recorded

    def list_discovered(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> list[DiscoveredDevice]:
        """Return what has been seen on a network the caller administers, newest first.

        Prunes first, so an observation past DISCOVERY_RETENTION_HOURS is really
        gone even when the network never scans again.

        Raises:
            UnknownScanNetworkError: If the caller does not administer it.
        """
        owns = self._db.execute(
            select(WiFiNetwork.wifi_id).where(
                WiFiNetwork.wifi_id == wifi_id, WiFiNetwork.user_id == user_id
            )
        ).scalar_one_or_none()
        if owns is None:
            raise UnknownScanNetworkError(MSG_NOT_SCAN_NETWORK_ADMIN)

        self._drop_stale(wifi_id)
        return list(
            self._db.execute(
                select(DiscoveredDevice)
                .where(DiscoveredDevice.wifi_id == wifi_id)
                .order_by(DiscoveredDevice.last_seen.desc())
            ).scalars()
        )

    def ignore(self, user_id: uuid.UUID, discovered_id: uuid.UUID) -> bool:
        """Remove one observation; a later scan that sees it again brings it back.

        Raises:
            UnknownScanNetworkError: If the caller does not administer it.
        """
        row = self._db.execute(
            select(DiscoveredDevice)
            .join(WiFiNetwork, WiFiNetwork.wifi_id == DiscoveredDevice.wifi_id)
            .where(
                DiscoveredDevice.discovered_id == discovered_id,
                WiFiNetwork.user_id == user_id,
            )
        ).scalar_one_or_none()
        if row is None:
            # Not-found and not-yours share one answer so IDs cannot be probed.
            raise UnknownScanNetworkError(MSG_NO_SUCH_DISCOVERED)

        self._db.delete(row)
        self._db.flush()
        return True

    def _require_admin(self, user_id: uuid.UUID, wifi_mac: str) -> uuid.UUID:
        """Resolve a reported MAC to a network this user administers."""
        # Only this user's own networks: another admin may hold the same BSSID.
        network = admin_network_for_bssid(self._db, user_id, wifi_mac)
        if network is None:
            logger.warning(
                f"User {user_id} submitted a scan for unowned network "
                f"{normalize_mac_address(wifi_mac)}"
            )
            raise UnknownScanNetworkError(MSG_NOT_SCAN_NETWORK_ADMIN)
        return network.wifi_id

    def _drop_stale(self, wifi_id: uuid.UUID) -> None:
        """Forget observations older than DISCOVERY_RETENTION_HOURS."""
        cutoff = datetime.now(timezone.utc) - timedelta(hours=DISCOVERY_RETENTION_HOURS)
        self._db.execute(
            delete(DiscoveredDevice).where(
                DiscoveredDevice.wifi_id == wifi_id,
                DiscoveredDevice.last_seen < cutoff,
            )
        )

    def _upsert(self, wifi_id: uuid.UUID, observation: DiscoveredDeviceInput) -> None:
        """Record one observation, refreshing a row that already exists.

        One ``INSERT ... ON CONFLICT DO UPDATE`` on ``(wifi_id, ip_address)``, so
        two scans of one network at once cannot both insert. A null never
        overwrites a name or type learned earlier.
        """
        statement = insert(DiscoveredDevice).values(
            discovered_id=uuid.uuid4(),
            wifi_id=wifi_id,
            ip_address=observation.ip_address,
            device_name=observation.device_name,
            device_type=observation.device_type,
            discovered_via=observation.discovered_via.value,
        )
        self._db.execute(
            statement.on_conflict_do_update(
                index_elements=["wifi_id", "ip_address"], set_=_refreshed(statement)
            )
        )


def _refreshed(statement: Insert) -> dict[str, Any]:
    """What a repeated observation updates: last seen and source; a null keeps what was known."""
    return {
        "last_seen": func.now(),
        "discovered_via": statement.excluded.discovered_via,
        "device_name": func.coalesce(statement.excluded.device_name, DiscoveredDevice.device_name),
        "device_type": func.coalesce(statement.excluded.device_type, DiscoveredDevice.device_type),
    }
