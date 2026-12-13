"""Device registration: one install is one row, in the network it belongs to (B2, D10).

Split from ``DeviceService`` (QUAL-011): registering decides a phone's row and
its network; the device registry's reads, heartbeats and removals stay there.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from src.models.device import Device
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import require_current_terms, stamp_current_terms
from src.services.device_details import DeviceDetails
from src.services.device_identity import DeviceIdentity
from src.services.device_tokens import create_device_token
from src.services.invite_service import InviteRequiredError, InviteService
from src.services.network_service import NetworkService, network_has_bssid
from src.utils.constants import DeviceStatus
from src.utils.logger import get_logger
from src.utils.validators import blank_to_none, normalize_mac_address

logger = get_logger("device_registration")


@dataclass(frozen=True)
class Registration:
    """What a registration did, for the caller and for the dashboards watching.

    Attributes:
        device: The phone's row, kept or freshly written.
        device_token: A guest's heartbeat credential; None for an owned device.
        vacated: Other networks this phone's rows left (moved or replaced), so
            their dashboards can drop them (BE-012).
    """

    device: Device
    device_token: str | None
    vacated: frozenset[uuid.UUID]


def record_presence(db: Session, device: Device, mac_address: str) -> bool:
    """Note where a device was just seen and whether that is home; returns the latter.

    ONLINE if ``mac_address`` is one of its network's BSSIDs, else UNKNOWN.
    Shared by registration and the heartbeat, so the two cannot disagree.
    """
    present = network_has_bssid(db, device.wifi_id, mac_address)
    device.status = DeviceStatus.ONLINE.value if present else DeviceStatus.UNKNOWN.value
    device.last_heartbeat = datetime.now(timezone.utc)
    device.last_bssid = normalize_mac_address(mac_address)
    return present


class DeviceRegistrar:
    """Registers phones: finds or replaces their row and places it in a network."""

    def __init__(
        self,
        db: Session,
        networks: NetworkService,
        identity: DeviceIdentity,
        invites: InviteService,
    ) -> None:
        """Store the injected session and collaborators."""
        self._db = db
        self._networks = networks
        self._identity = identity
        self._invites = invites

    def register_device(
        self,
        user_id: uuid.UUID | None,
        details: DeviceDetails,
        guest_device_id: uuid.UUID | None = None,
    ) -> Registration:
        """Register a device, idempotently: one install is one row (B2).

        A guest needs an invite, or its own device token for a row that still
        exists. A signed-in user's device stays in the network it belongs to
        (D10): only an invite, or ``new_network``, moves it to another. The
        phone's earlier row is kept when the caller is the party it belongs to,
        and otherwise replaced; see ``device_identity``.

        Args:
            user_id: Owner of the device, or None to register a guest.
            details: What the phone reported; ``terms_version`` is required of a guest.
            guest_device_id: From a presented device token; the only thing that
                lets a guest keep its row.

        Returns:
            The device, a device token for a guest (None when owned), and the
            networks it vacated.

        Raises:
            TermsNotAcceptedError: If a guest did not accept the current terms;
                checked before anything else, so a refused guest leaves no trace.
            InviteRequiredError: If a guest has neither an invite nor a row.
            InvalidInviteError: If the invite code cannot be redeemed.
        """
        if user_id is None:
            require_current_terms(details.terms_version)
        self._identity.lock(details)
        found = self._identity.find(user_id, details, guest_device_id)
        network = self._place(user_id, found, details, guest_device_id)
        kept = found if self._identity.continues(found, user_id, guest_device_id) else None
        vacated = self._identity.retire(kept, found, details) | _network_of(kept)
        device = self._write(kept, user_id, details)
        self._settle(device, network, details.wifi_mac)
        vacated |= self._insert_if_new(device, kept)
        self._db.flush()
        _log_registration(device, kept, network)
        vacated.discard(network.wifi_id)
        token = create_device_token(device.device_id) if device.is_guest else None
        return Registration(device, token, frozenset(vacated))

    def _place(
        self,
        user_id: uuid.UUID | None,
        found: Device | None,
        details: DeviceDetails,
        guest_device_id: uuid.UUID | None,
    ) -> WiFiNetwork:
        """The network this registration puts the phone in."""
        if user_id is None:
            return self._place_guest(found, details, guest_device_id)
        return self._place_owned(user_id, found, details)

    def _insert_if_new(self, device: Device, kept: Device | None) -> set[uuid.UUID]:
        """Insert a fresh row and retire its look-alikes; a kept row is already tracked."""
        if kept is not None:
            return set()
        self._db.add(device)
        self._db.flush()
        return self._identity.retire_lookalikes(device)

    @staticmethod
    def _write(kept: Device | None, user_id: uuid.UUID | None, details: DeviceDetails) -> Device:
        """Fill in the kept row, or a fresh one for a new party, from the registration."""
        device = kept if kept is not None else Device(user_id=user_id)
        _apply_details(device, details)
        if device.is_guest:
            stamp_current_terms(device)
        return device

    def _place_guest(
        self,
        found: Device | None,
        details: DeviceDetails,
        guest_device_id: uuid.UUID | None,
    ) -> WiFiNetwork:
        """Resolve a guest's network: the invite's, else that of the row its token proves.

        An install id or push token alone never admits a guest anywhere: they
        are client claims, so without an invite only a device token counts.
        """
        if details.invite_code:
            return self._invites.redeem(details.invite_code)
        if found is None or not self._identity.continues(found, None, guest_device_id):
            # No BSSID: a refused registration must leave no trace of where it came from.
            logger.warning("Guest registration without an invite rejected")
            raise InviteRequiredError("A guest needs an invite to join a network")
        network = found.wifi_network
        self._networks.adopt_bssid(network, details.wifi_mac, details.network_name)
        return network

    def _place_owned(
        self, user_id: uuid.UUID, found: Device | None, details: DeviceDetails
    ) -> WiFiNetwork:
        """Resolve a signed-in user's network.

        The phone's current network counts only if this user may be in it, so
        a phone taken over from another account leaves that account's network.
        """
        if details.invite_code:
            return self._invites.join_as_user(user_id, details.invite_code)
        if details.new_network:
            # "Use this WiFi as my network": the only way to a further network.
            return self._networks.create_network(
                user_id, details.wifi_mac, details.network_name, auto_created=False
            )
        current = found.wifi_network if found is not None else None
        return self._networks.resolve_for_user(
            user_id, details.wifi_mac, details.network_name, current
        )

    def _settle(self, device: Device, network: WiFiNetwork, mac_address: str) -> None:
        """Put a device in its network: ONLINE if it is on one of its radios, else UNKNOWN.

        An invite admits a phone wherever it is; it reads UNKNOWN until it is home.
        """
        if device.wifi_id is not None and device.wifi_id != network.wifi_id:
            logger.info(f"Device {device.device_id} moved to network {network.wifi_id}")
        device.wifi_id = network.wifi_id
        device.wifi_network = network
        record_presence(self._db, device, mac_address)


def _network_of(device: Device | None) -> set[uuid.UUID]:
    """The network a row is on now, before registration may move it."""
    return {device.wifi_id} if device is not None and device.wifi_id is not None else set()


def _apply_details(device: Device, details: DeviceDetails) -> None:
    """Copy the mutable registration fields onto a device row."""
    device.device_name = details.device_name
    device.device_type = details.device_type
    device.device_os_version = details.device_os_version
    device.push_token = blank_to_none(details.push_token)
    # An older client omits it; keep the stored one rather than erase it.
    if details.install_key is not None:
        device.install_id = details.install_key


def _log_registration(device: Device, kept: Device | None, network: WiFiNetwork) -> None:
    """One INFO line saying what the registration did."""
    action = "Re-registered" if kept is not None else "Registered"
    party = "guest" if device.is_guest else "owned"
    logger.info(f"{action} {party} device {device.device_id} on network {network.wifi_id}")
