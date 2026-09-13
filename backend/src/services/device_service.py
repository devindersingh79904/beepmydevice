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
from src.models.wifi_alias import WiFiAlias
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import TokenExpiredError, TokenInvalidError
from src.utils.constants import (
    GUEST_TOKEN_EXPIRE_DAYS,
    OFFLINE_THRESHOLD_SECONDS,
    DeviceStatus,
)
from src.utils.logger import get_logger
from src.utils.validators import normalize_mac_address, normalize_ssid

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


def owned_network_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    """Return the most recently claimed network this user administers."""
    return db.execute(
        select(WiFiNetwork.wifi_id)
        .where(WiFiNetwork.user_id == user_id)
        .order_by(WiFiNetwork.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()


def current_network_id(db: Session, user_id: uuid.UUID) -> uuid.UUID | None:
    """Return the administered network the user's devices last heartbeated on.

    Falls back to the newest owned one. Shared by device list, alerts and discovery.
    """
    active = db.execute(
        select(Device.wifi_id)
        .join(WiFiNetwork, WiFiNetwork.wifi_id == Device.wifi_id)
        .where(Device.user_id == user_id, WiFiNetwork.user_id == user_id)
        .order_by(Device.last_heartbeat.desc().nullslast())
        .limit(1)
    ).scalar_one_or_none()
    return active if active is not None else owned_network_id(db, user_id)


def network_for_mac(db: Session, mac_address: str) -> WiFiNetwork | None:
    """Return the network a BSSID belongs to, whether as its first MAC or an alias."""
    normalized = normalize_mac_address(mac_address)
    network = db.execute(
        select(WiFiNetwork).where(WiFiNetwork.mac_address == normalized)
    ).scalar_one_or_none()
    if network is not None:
        return network
    alias = db.get(WiFiAlias, normalized)
    return alias.wifi_network if alias is not None else None


class DeviceService:
    """Owns the device registry, its liveness state, and guest device tokens."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    # -- registration -------------------------------------------------------

    def register_device(
        self,
        user_id: uuid.UUID | None,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None = None,
    ) -> tuple[uuid.UUID, str | None]:
        """Register a device, or update and move the row it already has.

        Args:
            user_id: Owner of the device, or None to register a guest.
            device_info: Keys device_name, device_type, push_token, wifi_mac
                and optionally device_os_version, install_id, network_name.
            guest_device_id: From a presented device token; lets a guest keep
                its row when it changes BSSID.

        Returns:
            The device ID, and a device token for a guest (None when owned).

        Raises:
            LookupError: If a guest names a WiFi MAC that belongs to no network.
        """
        mac_address = normalize_mac_address(device_info["wifi_mac"])
        network = network_for_mac(self._db, mac_address)
        existing = self._find_reregistration(network, user_id, device_info, guest_device_id)
        if network is None:
            network = self._adopt_or_create_network(
                user_id, mac_address, device_info.get("network_name"), existing
            )

        if existing is not None:
            self._apply_device_info(existing, device_info)
            self._rejoin(existing, network)
            self._db.flush()
            logger.info(f"Device {existing.device_id} re-registered")
            return existing.device_id, self._issue_token_if_guest(existing)

        device = Device(
            user_id=user_id,
            wifi_id=network.wifi_id,
            status=DeviceStatus.ONLINE.value,
            last_heartbeat=datetime.now(timezone.utc),
        )
        self._apply_device_info(device, device_info)
        self._db.add(device)
        self._db.flush()

        logger.info(
            f"Registered {'guest' if user_id is None else 'owned'} device {device.device_id} "
            f"on network {network.wifi_id}"
        )
        return device.device_id, self._issue_token_if_guest(device)

    def _adopt_or_create_network(
        self,
        user_id: uuid.UUID | None,
        mac_address: str,
        network_name: str | None,
        existing: Device | None,
    ) -> WiFiNetwork:
        """Resolve an unclaimed BSSID: alias it (same SSID) or create a network.

        Raises:
            LookupError: If a guest names a BSSID that cannot be adopted; a
                guest never creates a network, since nobody could administer it.
        """
        if existing is not None and self._same_ssid(existing.wifi_network, network_name):
            network = existing.wifi_network
            self._db.add(WiFiAlias(mac_address=mac_address, wifi_id=network.wifi_id))
            self._db.flush()
            logger.info(f"Added BSSID {mac_address} to network {network.wifi_id}")
            return network

        if user_id is None:
            logger.warning(f"Guest registration rejected for unclaimed network {mac_address}")
            raise LookupError("No account has claimed this WiFi network")

        network = WiFiNetwork(
            user_id=user_id,
            mac_address=mac_address,
            network_name=normalize_ssid(network_name),
        )
        self._db.add(network)
        self._db.flush()
        logger.info(f"Created network {network.wifi_id} for {mac_address}")
        return network

    @staticmethod
    def _same_ssid(network: WiFiNetwork, network_name: str | None) -> bool:
        """True when both SSIDs are known and equal."""
        reported = normalize_ssid(network_name)
        return reported is not None and reported == normalize_ssid(network.network_name)

    def _find_reregistration(
        self,
        network: WiFiNetwork | None,
        user_id: uuid.UUID | None,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None,
    ) -> Device | None:
        """Return the existing row this registration should update, if any.

        Order: guest device token, then install_id (any network if owned, same
        network if guest), then non-empty push token. Ownership is matched in
        SQL so an owned row never becomes a guest or the reverse.
        """
        ownership = Device.user_id.is_(None) if user_id is None else Device.user_id == user_id
        install_id = device_info.get("install_id")

        found = None
        if user_id is None and guest_device_id is not None:
            found = self._newest(Device.device_id == guest_device_id, ownership)
        if found is None and install_id:
            found = self._find_by_install(network, user_id, install_id, ownership)
        if found is None:
            found = self._find_by_push_token(
                network, device_info["push_token"], ownership, install_id
            )
        return found

    def _find_by_install(
        self,
        network: WiFiNetwork | None,
        user_id: uuid.UUID | None,
        install_id: str,
        ownership: ColumnElement[bool],
    ) -> Device | None:
        """Match on install id: globally for an owned device, per network for a guest."""
        if user_id is not None:
            return self._newest(Device.install_id == install_id, ownership)
        if network is None:
            return None
        return self._newest(
            Device.install_id == install_id, ownership, Device.wifi_id == network.wifi_id
        )

    def _find_by_push_token(
        self,
        network: WiFiNetwork | None,
        push_token: str,
        ownership: ColumnElement[bool],
        install_id: str | None,
    ) -> Device | None:
        """Match on push token within the network, for rows older clients wrote."""
        if network is None or not push_token:
            return None
        conditions = [Device.wifi_id == network.wifi_id, Device.push_token == push_token, ownership]
        if install_id:
            # A row with a different install id is a different phone.
            conditions.append(Device.install_id.is_(None))
        return self._newest(*conditions)

    def _newest(self, *conditions: ColumnElement[bool]) -> Device | None:
        """The most recently created device row matching every condition."""
        return self._db.execute(
            select(Device).where(*conditions).order_by(Device.created_at.desc()).limit(1)
        ).scalar_one_or_none()

    @staticmethod
    def _rejoin(device: Device, network: WiFiNetwork) -> None:
        """Move a returning device to the registering network and mark it ONLINE.

        Only registration may move a device; a heartbeat never does.
        """
        if device.wifi_id != network.wifi_id:
            logger.info(f"Device {device.device_id} rejoined on network {network.wifi_id}")
            device.wifi_id = network.wifi_id
            device.wifi_network = network
        device.status = DeviceStatus.ONLINE.value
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

        ONLINE if wifi_mac is any BSSID of the device's network, otherwise
        UNKNOWN -- which makes the device unalertable.
        """
        device = self.get_device(device_id)
        reported = network_for_mac(self._db, wifi_mac)

        on_registered_network = reported is not None and reported.wifi_id == device.wifi_id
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

    def remove_device(self, device_id: uuid.UUID) -> bool:
        """Delete a device and its stored push token."""
        device = self.get_device(device_id)
        self._db.delete(device)
        self._db.flush()
        logger.info(f"Removed device {device_id}")
        return True
