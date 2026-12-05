"""Which network a BSSID means for a given account, and who may join it.

A BSSID alone never admits anyone: it is broadcast in every beacon and listed
in public wardriving databases. It is resolved only within the networks the
caller administers or was invited into; otherwise the caller gets a network of
their own on it, which contains nobody else.
"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from src.models.network_bssid import NetworkBssid
from src.models.network_member import NetworkMember
from src.models.wifi_network import WiFiNetwork
from src.utils.constants import MAX_BSSIDS_PER_NETWORK
from src.utils.logger import get_logger
from src.utils.validators import normalize_mac_address, normalize_ssid

logger = get_logger("network_service")


def current_network_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    """Return the network this user administers in the dashboard: their oldest.

    Fixed by creation order, never by heartbeat order, so the device list,
    whole-network alert and discovery cannot flip between networks.
    """
    return db.execute(
        select(WiFiNetwork.wifi_id)
        .where(WiFiNetwork.user_id == user_id)
        .order_by(WiFiNetwork.created_at.asc(), WiFiNetwork.wifi_id.asc())
        .limit(1)
    ).scalar_one_or_none()


def network_has_bssid(db: Session, wifi_id: uuid.UUID, mac_address: str) -> bool:
    """True when this BSSID is one of this network's radios."""
    found = db.execute(
        select(NetworkBssid.wifi_id).where(
            NetworkBssid.wifi_id == wifi_id,
            NetworkBssid.mac_address == normalize_mac_address(mac_address),
        )
    ).first()
    return found is not None


def admin_network_for_bssid(
    db: Session, user_id: uuid.UUID, mac_address: str
) -> WiFiNetwork | None:
    """Return the network this user administers that has this BSSID, if any."""
    return db.execute(
        select(WiFiNetwork)
        .join(NetworkBssid, NetworkBssid.wifi_id == WiFiNetwork.wifi_id)
        .where(
            NetworkBssid.user_id == user_id,
            NetworkBssid.mac_address == normalize_mac_address(mac_address),
        )
    ).scalar_one_or_none()


def member_network_for_bssid(
    db: Session, user_id: uuid.UUID, mac_address: str
) -> WiFiNetwork | None:
    """Return the newest network this user was invited into that has this BSSID."""
    return db.execute(
        select(WiFiNetwork)
        .join(NetworkBssid, NetworkBssid.wifi_id == WiFiNetwork.wifi_id)
        .join(NetworkMember, NetworkMember.wifi_id == WiFiNetwork.wifi_id)
        .where(
            NetworkMember.user_id == user_id,
            NetworkBssid.mac_address == normalize_mac_address(mac_address),
        )
        .order_by(NetworkMember.created_at.desc(), WiFiNetwork.wifi_id)
        .limit(1)
    ).scalar_one_or_none()


class NetworkService:
    """Creates networks, adds their BSSIDs, and keeps their membership."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def resolve_for_user(
        self,
        user_id: uuid.UUID,
        mac_address: str,
        network_name: str | None,
        current: WiFiNetwork | None,
    ) -> WiFiNetwork:
        """Pick the network a signed-in user's device joins from this BSSID.

        In order: one they administer, one they were invited into, the network
        their device is already in if this is another radio of it (same SSID),
        and finally a new network of their own.
        """
        network = admin_network_for_bssid(self._db, user_id, mac_address)
        if network is None:
            network = member_network_for_bssid(self._db, user_id, mac_address)
        if network is not None:
            return network
        if current is not None and self.may_join(user_id, current.wifi_id):
            if self.adopt_bssid(current, mac_address, network_name):
                return current
        return self.create_network(user_id, mac_address, network_name)

    def may_join(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> bool:
        """True when this user administers the network or is a member of it."""
        admin = self._db.execute(
            select(WiFiNetwork.user_id).where(WiFiNetwork.wifi_id == wifi_id)
        ).scalar_one_or_none()
        return admin == user_id or self.is_member(user_id, wifi_id)

    def is_member(self, user_id: uuid.UUID, wifi_id: uuid.UUID) -> bool:
        """True when an invite admitted this user to the network."""
        return self._db.get(NetworkMember, (wifi_id, user_id)) is not None

    def adopt_bssid(self, network: WiFiNetwork, mac_address: str, network_name: str | None) -> bool:
        """Add a further radio of this network, recognised by its SSID.

        Returns:
            True if the network now has this BSSID; False if the SSID differs,
            the network is full, or its admin holds the BSSID in another network.
        """
        normalized = normalize_mac_address(mac_address)
        if network_has_bssid(self._db, network.wifi_id, normalized):
            return True
        reported = normalize_ssid(network_name)
        if reported is None or reported != normalize_ssid(network.network_name):
            return False
        if self._bssid_count(network.wifi_id) >= MAX_BSSIDS_PER_NETWORK:
            logger.warning(f"Network {network.wifi_id} is full; not adding {normalized}")
            return False
        added = self._insert_bssid(network, normalized)
        if added:
            logger.info(f"Added BSSID {normalized} to network {network.wifi_id}")
        return added

    def create_network(
        self, user_id: uuid.UUID, mac_address: str, network_name: str | None
    ) -> WiFiNetwork:
        """Create this user's network on a BSSID, or return the one a racing request made.

        ``ON CONFLICT DO NOTHING`` then a re-select, so two first registrations
        at once end in one network rather than an IntegrityError.
        """
        normalized = normalize_mac_address(mac_address)
        self._db.flush()
        created = self._db.execute(
            insert(WiFiNetwork)
            .values(
                wifi_id=uuid.uuid4(),
                user_id=user_id,
                mac_address=normalized,
                network_name=normalize_ssid(network_name),
                # Wall-clock, not transaction start: creation order decides
                # current_network_id, so two networks must never tie.
                created_at=func.clock_timestamp(),
            )
            .on_conflict_do_nothing(index_elements=["user_id", "mac_address"])
            .returning(WiFiNetwork.wifi_id)
        ).scalar_one_or_none()
        if created is not None:
            self._claim_first_bssid(created, user_id, normalized)
        network = admin_network_for_bssid(self._db, user_id, normalized)
        if network is None:  # pragma: no cover - only a concurrent delete gets here
            raise LookupError(f"Network for {normalized} vanished while being created")
        return network

    def add_member(self, wifi_id: uuid.UUID, user_id: uuid.UUID) -> None:
        """Admit a user to a network; idempotent, and safe against a racing redeem."""
        self._db.flush()
        self._db.execute(
            insert(NetworkMember)
            .values(wifi_id=wifi_id, user_id=user_id)
            .on_conflict_do_nothing(index_elements=["wifi_id", "user_id"])
        )
        logger.info(f"User {user_id} admitted to network {wifi_id}")

    def remove_member(self, wifi_id: uuid.UUID, user_id: uuid.UUID) -> bool:
        """Revoke a membership. Returns False if there was none."""
        member = self._db.get(NetworkMember, (wifi_id, user_id))
        if member is None:
            return False
        self._db.delete(member)
        self._db.flush()
        logger.info(f"User {user_id} removed from network {wifi_id}")
        return True

    def _claim_first_bssid(self, wifi_id: uuid.UUID, user_id: uuid.UUID, mac_address: str) -> None:
        """Record a new network's first BSSID, or drop the network if a race lost it."""
        network = self._db.get(WiFiNetwork, wifi_id)
        if network is not None and not self._insert_bssid(network, mac_address):
            # This admin already holds the BSSID as another network's alias.
            self._db.delete(network)
            self._db.flush()
            return
        logger.info(f"Created network {wifi_id} for {mac_address} (admin {user_id})")

    def _insert_bssid(self, network: WiFiNetwork, mac_address: str) -> bool:
        """Insert one BSSID row; False when the admin already holds that BSSID."""
        self._db.flush()
        inserted = self._db.execute(
            insert(NetworkBssid)
            .values(user_id=network.user_id, mac_address=mac_address, wifi_id=network.wifi_id)
            .on_conflict_do_nothing(index_elements=["user_id", "mac_address"])
            .returning(NetworkBssid.wifi_id)
        ).scalar_one_or_none()
        return inserted is not None

    def _bssid_count(self, wifi_id: uuid.UUID) -> int:
        """How many BSSIDs this network holds."""
        return int(
            self._db.execute(
                select(func.count())
                .select_from(NetworkBssid)
                .where(NetworkBssid.wifi_id == wifi_id)
            ).scalar_one()
        )
