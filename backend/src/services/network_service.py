"""Which network a BSSID means for a given account (decisions D1 and D10).

A BSSID alone never admits anyone: it is broadcast in every beacon and listed
in public wardriving databases. It is resolved only within the networks the
caller administers or was invited into.

A phone stays in the network it belongs to. A network is created automatically
only for a user who neither administers nor belongs to any; anywhere else the
phone stays home and reads UNKNOWN. A further network of one's own is made only
on an explicit request.
"""

import uuid
from collections.abc import Iterable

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


def newest_membership_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    """The network this user was most recently invited into, if any."""
    return db.execute(
        select(NetworkMember.wifi_id)
        .where(NetworkMember.user_id == user_id)
        .order_by(NetworkMember.created_at.desc(), NetworkMember.wifi_id)
        .limit(1)
    ).scalar_one_or_none()


def dashboard_network_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    """The network whose devices this user lists and beeps (D12).

    The one they administer, else the newest they were invited into. For an
    admin this is ``current_network_id``, so the list, the whole-network alert
    and discovery still agree; a member sees the network that let them in.
    """
    wifi_id = current_network_id(db, user_id)
    return wifi_id if wifi_id is not None else newest_membership_id(db, user_id)


def is_member(db: Session, wifi_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """True when an invite admitted this user to the network."""
    return db.get(NetworkMember, (wifi_id, user_id)) is not None


def is_admin_or_member(db: Session, wifi_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """True when this user administers the network or was invited into it (D12)."""
    admin = db.execute(
        select(WiFiNetwork.user_id).where(WiFiNetwork.wifi_id == wifi_id)
    ).scalar_one_or_none()
    return admin == user_id or is_member(db, wifi_id, user_id)


def network_audience(db: Session, wifi_ids: Iterable[uuid.UUID | None]) -> set[uuid.UUID]:
    """Everyone who may see these networks' devices: their admins and members (D12).

    Read at the moment of sending, so a removed member or a deleted account
    stops receiving the network's updates at once.
    """
    ids = {wifi_id for wifi_id in wifi_ids if wifi_id is not None}
    if not ids:
        return set()
    admins = db.execute(select(WiFiNetwork.user_id).where(WiFiNetwork.wifi_id.in_(ids)))
    members = db.execute(select(NetworkMember.user_id).where(NetworkMember.wifi_id.in_(ids)))
    return set(admins.scalars()) | set(members.scalars())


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
        """Pick the network a signed-in user's device belongs to.

        A device that already has a network keeps it, adopting this BSSID only
        if it is another radio of that network (same SSID). A new device joins
        the network this BSSID is in among the user's own, else the user's home
        network; only a user with no network at all gets one created.
        """
        if current is not None and is_admin_or_member(self._db, current.wifi_id, user_id):
            self.adopt_bssid(current, mac_address, network_name)
            return current
        network = member_network_for_bssid(self._db, user_id, mac_address)
        if network is None:
            network = admin_network_for_bssid(self._db, user_id, mac_address)
        if network is not None:
            self.adopt_bssid(network, mac_address, network_name)  # backfills a missing SSID
            return network
        home = self.home_network(user_id)
        if home is None:
            return self.create_network(user_id, mac_address, network_name)
        self.adopt_bssid(home, mac_address, network_name)
        return home

    def home_network(self, user_id: uuid.UUID) -> WiFiNetwork | None:
        """The network a user belongs to: their newest membership, else the one they run.

        Membership comes first, so an invite always outranks a network the
        user happened to be given before they were invited.
        """
        wifi_id = newest_membership_id(self._db, user_id)
        if wifi_id is None:
            wifi_id = current_network_id(self._db, user_id)
        return self._db.get(WiFiNetwork, wifi_id) if wifi_id is not None else None

    def adopt_bssid(self, network: WiFiNetwork, mac_address: str, network_name: str | None) -> bool:
        """Add a further radio of this network, recognised by its SSID.

        A network first seen with no SSID (Android without location access)
        learns it from the first of its own BSSIDs that reports one (BE-007),
        so its other bands can be recognised from then on.

        Returns:
            True if the network now has this BSSID; False if the SSID differs,
            the network is full, or its admin holds the BSSID in another network.
        """
        normalized = normalize_mac_address(mac_address)
        reported = normalize_ssid(network_name)
        if network_has_bssid(self._db, network.wifi_id, normalized):
            if network.network_name is None and reported is not None:
                network.network_name = reported
                logger.info(f"Network {network.wifi_id} learnt its SSID")
            return True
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
        self,
        user_id: uuid.UUID,
        mac_address: str,
        network_name: str | None,
        auto_created: bool = True,
    ) -> WiFiNetwork:
        """Create this user's network on a BSSID, or return the one they already have there.

        ``ON CONFLICT DO NOTHING`` then a re-select, so two first registrations
        at once end in one network rather than an IntegrityError.

        Args:
            auto_created: False when the user asked for it ("Use this WiFi as
                my network"), which keeps it when an invite is redeemed.
        """
        normalized = normalize_mac_address(mac_address)
        created = self._insert_network(user_id, normalized, network_name, auto_created)
        if created is not None:
            self._claim_first_bssid(created, user_id, normalized)
        network = admin_network_for_bssid(self._db, user_id, normalized)
        if network is None:  # pragma: no cover - only a concurrent delete gets here
            raise LookupError(f"Network for {normalized} vanished while being created")
        # Asking for a network one already has makes it a chosen one.
        network.auto_created = network.auto_created and auto_created
        return network

    def _insert_network(
        self, user_id: uuid.UUID, mac_address: str, network_name: str | None, auto_created: bool
    ) -> uuid.UUID | None:
        """Insert the network row; None when this user already has one on this BSSID."""
        self._db.flush()
        return self._db.execute(
            insert(WiFiNetwork)
            .values(
                wifi_id=uuid.uuid4(),
                user_id=user_id,
                mac_address=mac_address,
                network_name=normalize_ssid(network_name),
                auto_created=auto_created,
                # Wall-clock, not transaction start: creation order decides
                # current_network_id, so two networks must never tie.
                created_at=func.clock_timestamp(),
            )
            .on_conflict_do_nothing(index_elements=["user_id", "mac_address"])
            .returning(WiFiNetwork.wifi_id)
        ).scalar_one_or_none()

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
