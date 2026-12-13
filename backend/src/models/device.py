"""Device model — a registered phone, tablet, laptop or desktop."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.models.checks import one_of
from src.utils.constants import (
    DEVICE_NAME_MAX_LENGTH,
    ENUM_COLUMN_LENGTH,
    INSTALL_ID_MAX_LENGTH,
    MAC_COLUMN_LENGTH,
    MAX_BATTERY_LEVEL,
    OS_VERSION_MAX_LENGTH,
    MIN_BATTERY_LEVEL,
    PUSH_TOKEN_MAX_LENGTH,
    TERMS_VERSION_MAX_LENGTH,
    DeviceStatus,
    DeviceType,
)

if TYPE_CHECKING:
    from src.models.user import User
    from src.models.wifi_network import WiFiNetwork


class Device(Base):
    """A device that can be alerted.

    ``install_id`` is the stable identity: one install is one row, whatever its
    owner or network, because a phone is in one network at a time (D10, B2).
    ``push_token`` rotates, but at any moment it names one app instance, so it
    is unique too. Both are client claims and grant nothing on their own; see
    ``DeviceService.register_device``. A null ``user_id`` means a guest.
    """

    __tablename__ = "devices"
    __table_args__ = (
        Index(
            "uq_devices_install_id",
            "install_id",
            unique=True,
            postgresql_where=text("install_id IS NOT NULL"),
        ),
        Index(
            "uq_devices_push_token",
            "push_token",
            unique=True,
            postgresql_where=text("push_token IS NOT NULL"),
        ),
        # DB-011: UNKNOWN is the alert gate, so a stray value must not get in.
        one_of("status", DeviceStatus, "ck_devices_status"),
        one_of("device_type", DeviceType, "ck_devices_device_type"),
        CheckConstraint(
            f"battery_level BETWEEN {MIN_BATTERY_LEVEL} AND {MAX_BATTERY_LEVEL}",
            name="ck_devices_battery_level",
        ),
    )

    device_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Null for guest devices, which belong to a network but to no account.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Required by POST /devices/register, so NOT NULL here too (DB-014, migration 0016).
    device_name: Mapped[str] = mapped_column(String(DEVICE_NAME_MAX_LENGTH), nullable=False)
    device_type: Mapped[str] = mapped_column(String(ENUM_COLUMN_LENGTH), nullable=False)
    device_os_version: Mapped[str | None] = mapped_column(String(OS_VERSION_MAX_LENGTH))
    push_token: Mapped[str | None] = mapped_column(String(PUSH_TOKEN_MAX_LENGTH))
    install_id: Mapped[str | None] = mapped_column(String(INSTALL_ID_MAX_LENGTH))
    battery_level: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(
        String(ENUM_COLUMN_LENGTH), default=DeviceStatus.OFFLINE.value
    )
    last_heartbeat: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The BSSID of the last registration or heartbeat, so a move between networks
    # can tell at once whether the phone is at its new home.
    last_bssid: Mapped[str | None] = mapped_column(String(MAC_COLUMN_LENGTH))
    # Set for guests only, who accept the terms with no account to record it on (D11).
    terms_version: Mapped[str | None] = mapped_column(String(TERMS_VERSION_MAX_LENGTH))
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    user: Mapped["User | None"] = relationship(back_populates="devices")
    wifi_network: Mapped["WiFiNetwork"] = relationship(back_populates="devices")

    @property
    def is_guest(self) -> bool:
        """True when registered without an account; derived, never stored, so it cannot drift."""
        return self.user_id is None

    def __repr__(self) -> str:
        return f"<Device device_id={self.device_id} name={self.device_name} status={self.status}>"
