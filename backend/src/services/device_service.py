"""Device registration, heartbeat processing and status tracking."""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from jose import ExpiredSignatureError, JWTError, jwt
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from src.config import settings
from src.models.device import Device
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import TokenExpiredError, TokenInvalidError
from src.services.invite_service import InviteRequiredError, InviteService
from src.services.membership_service import MembershipService
from src.services.network_service import NetworkService, current_network_id, network_has_bssid
from src.utils.constants import (
    GUEST_TOKEN_EXPIRE_DAYS,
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

    Mirrored in web device.service.ts and frontend helpers.ts.
    """
    return effective_status(device) != DeviceStatus.UNKNOWN.value


class DeviceService:
    """Owns the device registry, its liveness state, and guest device tokens."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db
        self._networks = NetworkService(db)
        self._members = MembershipService(db)
        self._invites = InviteService(db, self._members)

    # -- registration -------------------------------------------------------

    def register_device(
        self,
        user_id: uuid.UUID | None,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None = None,
    ) -> tuple[Device, str | None]:
        """Register a device, or update and place the row it already has.

        A guest needs an invite, or its own device token for a row that still
        exists. A signed-in user's device stays in the network it belongs to
        (D10): only an invite, or ``new_network``, moves it to another.

        Args:
            user_id: Owner of the device, or None to register a guest.
            device_info: Keys device_name, device_type, push_token, wifi_mac
                and optionally device_os_version, install_id, network_name,
                invite_code, new_network.
            guest_device_id: From a presented device token; the only thing that
                lets a guest keep its row.

        Returns:
            The device, and a device token for a guest (None when owned).

        Raises:
            InviteRequiredError: If a guest has neither an invite nor a row.
            InvalidInviteError: If the invite code cannot be redeemed.
        """
        mac_address = normalize_mac_address(device_info["wifi_mac"])
        if user_id is None:
            existing, network = self._place_guest(mac_address, device_info, guest_device_id)
        else:
            existing, network = self._place_owned(user_id, mac_address, device_info)

        device = existing if existing is not None else Device(user_id=user_id)
        self._apply_device_info(device, device_info)
        self._settle(device, network, mac_address)
        if existing is None:
            self._db.add(device)
        self._db.flush()
        logger.info(
            f"{'Re-registered' if existing is not None else 'Registered'} "
            f"{'guest' if user_id is None else 'owned'} device {device.device_id} "
            f"on network {network.wifi_id}"
        )
        return device, self._issue_token_if_guest(device)

    def _place_guest(
        self,
        mac_address: str,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None,
    ) -> tuple[Device | None, WiFiNetwork]:
        """Resolve a guest's row and network.

        Only the device token finds an existing row: an install id is a client
        claim, so matching on it would let one guest take over another's row.
        """
        existing = self._db.get(Device, guest_device_id) if guest_device_id else None
        if existing is not None and not existing.is_guest:
            existing = None
        invite_code = device_info.get("invite_code")
        if invite_code:
            return existing, self._invites.redeem(invite_code)
        if existing is None:
            logger.warning(f"Guest registration without an invite rejected at {mac_address}")
            raise InviteRequiredError("A guest needs an invite to join a network")
        network = existing.wifi_network
        self._networks.adopt_bssid(network, mac_address, device_info.get("network_name"))
        return existing, network

    def _place_owned(
        self, user_id: uuid.UUID, mac_address: str, device_info: dict[str, Any]
    ) -> tuple[Device | None, WiFiNetwork]:
        """Resolve a signed-in user's row and network."""
        existing = self._find_owned(user_id, device_info)
        invite_code = device_info.get("invite_code")
        network_name = device_info.get("network_name")
        if invite_code:
            return existing, self._invites.join_as_user(user_id, invite_code)
        if device_info.get("new_network"):
            # "Use this WiFi as my network": the only way to a further network.
            network = self._networks.create_network(
                user_id, mac_address, network_name, auto_created=False
            )
            return existing, network
        current = existing.wifi_network if existing is not None else None
        return existing, self._networks.resolve_for_user(
            user_id, mac_address, network_name, current
        )

    def _find_owned(self, user_id: uuid.UUID, device_info: dict[str, Any]) -> Device | None:
        """Return this user's row for this phone: by install id, else by push token.

        Only the user's own rows are searched, so an owned row never becomes
        a guest or someone else's.
        """
        install_id = device_info.get("install_id")
        if install_id:
            found = self._newest(Device.user_id == user_id, Device.install_id == install_id)
            if found is not None:
                return found
        push_token = device_info["push_token"]
        if not push_token:
            return None
        conditions = [Device.user_id == user_id, Device.push_token == push_token]
        if install_id:
            # A row with a different install id is a different phone.
            conditions.append(Device.install_id.is_(None))
        return self._newest(*conditions)

    def _newest(self, *conditions: ColumnElement[bool]) -> Device | None:
        """The most recently created device row matching every condition."""
        return self._db.execute(
            select(Device).where(*conditions).order_by(Device.created_at.desc()).limit(1)
        ).scalar_one_or_none()

    def _settle(self, device: Device, network: WiFiNetwork, mac_address: str) -> None:
        """Put a device in its network: ONLINE if it is on one of its radios, else UNKNOWN.

        An invite admits a phone wherever it is; it reads UNKNOWN until it is home.
        """
        if device.wifi_id is not None and device.wifi_id != network.wifi_id:
            logger.info(f"Device {device.device_id} moved to network {network.wifi_id}")
        device.wifi_id = network.wifi_id
        device.wifi_network = network
        present = network_has_bssid(self._db, network.wifi_id, mac_address)
        device.status = DeviceStatus.ONLINE.value if present else DeviceStatus.UNKNOWN.value
        device.last_heartbeat = datetime.now(timezone.utc)

    @staticmethod
    def _apply_device_info(device: Device, device_info: dict[str, Any]) -> None:
        """Copy the mutable registration fields onto a device row."""
        device.device_name = device_info.get("device_name")
        device.device_type = device_info["device_type"]
        device.device_os_version = device_info.get("device_os_version")
        device.push_token = device_info["push_token"]
        # An older client omits it; keep the stored one rather than erase it.
        if device_info.get("install_id"):
            device.install_id = device_info["install_id"]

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
        except ExpiredSignatureError as exc:
            raise TokenExpiredError("Device token has expired") from exc
        except JWTError as exc:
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
        """List every device on one network, guests included, paginated.

        Callers must already have confirmed the user administers the network.

        Returns:
            The page of devices and the total count before pagination.
        """
        total = self._db.execute(
            select(func.count()).select_from(Device).where(Device.wifi_id == wifi_id)
        ).scalar_one()

        status_rank = case(
            (Device.status == DeviceStatus.ONLINE.value, 0),
            (Device.status == DeviceStatus.UNKNOWN.value, 1),
            else_=2,
        )
        devices = list(
            self._db.execute(
                select(Device)
                .where(Device.wifi_id == wifi_id)
                .order_by(status_rank, Device.device_name, Device.device_id)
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

    def get_current_wifi_id(self, user_id: uuid.UUID) -> uuid.UUID:
        """Return the network this user is currently administering.

        Raises:
            LookupError: If the user administers no network.
        """
        wifi_id = current_network_id(self._db, user_id)
        if wifi_id is None:
            raise LookupError("User has no registered network")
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
        on_registered_network = network_has_bssid(self._db, device.wifi_id, wifi_mac)
        device.status = (
            DeviceStatus.ONLINE.value if on_registered_network else DeviceStatus.UNKNOWN.value
        )
        device.last_heartbeat = datetime.now(timezone.utc)
        if battery_level is not None:
            device.battery_level = battery_level
        self._db.flush()

        if not on_registered_network:
            logger.warning(
                f"Device {device_id} reported MAC {normalize_mac_address(wifi_mac)} outside "
                f"network {device.wifi_id}; marked UNKNOWN and no longer alertable"
            )
        return True

    def set_offline(self, device_id: uuid.UUID) -> bool:
        """Mark a device offline after it misses its heartbeat window."""
        device = self.get_device(device_id)
        device.status = DeviceStatus.OFFLINE.value
        self._db.flush()
        logger.info(f"Device {device_id} marked offline")
        return True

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
