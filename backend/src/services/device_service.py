"""Device registration, heartbeat processing and status tracking."""

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from src.config import settings
from src.models.device import Device
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import require_current_terms, stamp_current_terms
from src.services.device_identity import DeviceIdentity
from src.services.invite_service import InviteRequiredError, InviteService
from src.services.membership_service import MembershipService
from src.services.network_service import (
    NetworkService,
    dashboard_network_id,
    is_admin_or_member,
    network_has_bssid,
)
from src.services.session_service import TokenExpiredError, TokenInvalidError
from src.utils.constants import (
    GUEST_TOKEN_EXPIRE_DAYS,
    MSG_NO_NETWORK,
    MSG_NOT_NETWORK_MEMBER,
    OFFLINE_THRESHOLD_SECONDS,
    DeviceStatus,
)
from src.utils.logger import get_logger
from src.utils.validators import blank_to_none, normalize_mac_address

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
    Mirrored in web device.service.ts and frontend helpers.ts.
    """
    return effective_status(device) != DeviceStatus.UNKNOWN.value


def in_network_now(wifi_id: uuid.UUID) -> ColumnElement[bool]:
    """SQL condition for a device that belongs to this network now (D2).

    Excludes only UNKNOWN (left the network). Superseded rows need no filter:
    registration deletes them, and the unique indexes keep them from coming back.
    Shared by the device list and the whole-network alert, so the two agree.
    """
    return (Device.wifi_id == wifi_id) & (Device.status != DeviceStatus.UNKNOWN.value)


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


class DeviceService:
    """Owns the device registry, its liveness state, and guest device tokens."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db
        self._networks = NetworkService(db)
        self._identity = DeviceIdentity(db)
        self._members = MembershipService(db)
        self._invites = InviteService(db, self._members)

    # -- registration -------------------------------------------------------

    def register_device(
        self,
        user_id: uuid.UUID | None,
        device_info: dict[str, Any],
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
            device_info: Keys device_name, device_type, push_token, wifi_mac
                and optionally device_os_version, install_id, network_name,
                invite_code, new_network, terms_version (required of a guest).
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
        mac_address = normalize_mac_address(device_info["wifi_mac"])
        if user_id is None:
            require_current_terms(device_info.get("terms_version"))
        self._identity.lock(device_info)
        found = self._identity.find(user_id, device_info, guest_device_id)
        if user_id is None:
            network = self._place_guest(found, mac_address, device_info, guest_device_id)
        else:
            network = self._place_owned(user_id, found, mac_address, device_info)

        kept = found if self._identity.continues(found, user_id, guest_device_id) else None
        vacated = self._identity.retire(kept, found, device_info) | self._network_of(kept)
        device = self._write(kept, user_id, device_info)
        self._settle(device, network, mac_address)
        vacated |= self._insert_if_new(device, kept)
        self._db.flush()
        logger.info(
            f"{'Re-registered' if kept is not None else 'Registered'} "
            f"{'guest' if user_id is None else 'owned'} device {device.device_id} "
            f"on network {network.wifi_id}"
        )
        vacated.discard(network.wifi_id)
        return Registration(device, self._issue_token_if_guest(device), frozenset(vacated))

    def _insert_if_new(self, device: Device, kept: Device | None) -> set[uuid.UUID]:
        """Insert a fresh row and retire its look-alikes; a kept row is already tracked."""
        if kept is not None:
            return set()
        self._db.add(device)
        self._db.flush()
        return self._identity.retire_lookalikes(device)

    @staticmethod
    def _network_of(device: Device | None) -> set[uuid.UUID]:
        """The network a row is on now, before registration may move it."""
        return {device.wifi_id} if device is not None and device.wifi_id is not None else set()

    def _write(
        self, kept: Device | None, user_id: uuid.UUID | None, device_info: dict[str, Any]
    ) -> Device:
        """Fill in the kept row, or a fresh one for a new party, from the registration."""
        device = kept if kept is not None else Device(user_id=user_id)
        self._apply_device_info(device, device_info)
        if device.is_guest:
            stamp_current_terms(device)
        return device

    def _place_guest(
        self,
        found: Device | None,
        mac_address: str,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None,
    ) -> WiFiNetwork:
        """Resolve a guest's network: the invite's, else that of the row its token proves.

        An install id or push token alone never admits a guest anywhere: they
        are client claims, so without an invite only a device token counts.
        """
        invite_code = device_info.get("invite_code")
        if invite_code:
            return self._invites.redeem(invite_code)
        if found is None or not self._identity.continues(found, None, guest_device_id):
            # No BSSID: a refused registration must leave no trace of where it came from.
            logger.warning("Guest registration without an invite rejected")
            raise InviteRequiredError("A guest needs an invite to join a network")
        network = found.wifi_network
        self._networks.adopt_bssid(network, mac_address, device_info.get("network_name"))
        return network

    def _place_owned(
        self,
        user_id: uuid.UUID,
        found: Device | None,
        mac_address: str,
        device_info: dict[str, Any],
    ) -> WiFiNetwork:
        """Resolve a signed-in user's network.

        The phone's current network counts only if this user may be in it, so
        a phone taken over from another account leaves that account's network.
        """
        network_name = device_info.get("network_name")
        invite_code = device_info.get("invite_code")
        if invite_code:
            return self._invites.join_as_user(user_id, invite_code)
        if device_info.get("new_network"):
            # "Use this WiFi as my network": the only way to a further network.
            return self._networks.create_network(
                user_id, mac_address, network_name, auto_created=False
            )
        current = found.wifi_network if found is not None else None
        return self._networks.resolve_for_user(user_id, mac_address, network_name, current)

    def _settle(self, device: Device, network: WiFiNetwork, mac_address: str) -> None:
        """Put a device in its network: ONLINE if it is on one of its radios, else UNKNOWN.

        An invite admits a phone wherever it is; it reads UNKNOWN until it is home.
        """
        if device.wifi_id is not None and device.wifi_id != network.wifi_id:
            logger.info(f"Device {device.device_id} moved to network {network.wifi_id}")
        device.wifi_id = network.wifi_id
        device.wifi_network = network
        self._record_presence(device, mac_address)

    def _record_presence(self, device: Device, mac_address: str) -> bool:
        """Note where a device was just seen and whether that is home; returns the latter."""
        present = network_has_bssid(self._db, device.wifi_id, mac_address)
        device.status = DeviceStatus.ONLINE.value if present else DeviceStatus.UNKNOWN.value
        device.last_heartbeat = datetime.now(timezone.utc)
        device.last_bssid = normalize_mac_address(mac_address)
        return present

    @staticmethod
    def _apply_device_info(device: Device, device_info: dict[str, Any]) -> None:
        """Copy the mutable registration fields onto a device row."""
        device.device_name = device_info.get("device_name")
        device.device_type = device_info["device_type"]
        device.device_os_version = device_info.get("device_os_version")
        device.push_token = blank_to_none(device_info.get("push_token"))
        # An older client omits it; keep the stored one rather than erase it.
        install_id = blank_to_none(device_info.get("install_id"))
        if install_id is not None:
            device.install_id = install_id

    def _issue_token_if_guest(self, device: Device) -> str | None:
        """Return a device token for a guest, or None for an owned device."""
        if not device.is_guest:
            return None
        return self.create_device_token(device.device_id)

    # -- device tokens ------------------------------------------------------

    @staticmethod
    def create_device_token(device_id: uuid.UUID) -> str:
        """Sign a token authorising only this device's own heartbeat.

        The ``device`` type claim keeps a guest from listing or alerting.
        """
        issued_at = datetime.now(timezone.utc)
        claims = {
            "sub": str(device_id),
            "type": "device",
            "iat": issued_at,
            "exp": issued_at + timedelta(days=GUEST_TOKEN_EXPIRE_DAYS),
        }
        token: str = jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
        return token

    @staticmethod
    def verify_device_token(token: str) -> uuid.UUID:
        """Decode a device token and return the device it is scoped to.

        Raises:
            PermissionError: If the token is expired, malformed, or is not a
                device token.
        """
        try:
            claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        except jwt.ExpiredSignatureError as exc:
            raise TokenExpiredError("Device token has expired") from exc
        except jwt.InvalidTokenError as exc:
            raise TokenInvalidError("Invalid device token") from exc

        if claims.get("type") != "device":
            raise TokenInvalidError("Token is not a device token")

        try:
            return uuid.UUID(claims.get("sub", ""))
        except ValueError as exc:
            raise TokenInvalidError("Token subject is not a device ID") from exc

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
            raise PermissionError("Only the network admin may manage this device")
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
        on_registered_network = self._record_presence(device, wifi_mac)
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
        # One conditional UPDATE (BE-029): a heartbeat committed between a
        # SELECT and a write would otherwise be overwritten with OFFLINE.
        quiet_ids = list(
            self._db.execute(
                update(Device)
                .where(
                    Device.status == DeviceStatus.ONLINE.value,
                    or_(
                        Device.last_heartbeat.is_(None),
                        Device.last_heartbeat < heartbeat_cutoff(),
                    ),
                )
                .values(status=DeviceStatus.OFFLINE.value)
                .returning(Device.device_id)
                .execution_options(synchronize_session=False)
            ).scalars()
        )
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
