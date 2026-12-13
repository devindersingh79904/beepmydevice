"""Discovered device model — something seen on the WiFi, not registered to it."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.models.checks import one_of
from src.utils.constants import (
    DEVICE_NAME_MAX_LENGTH,
    DISCOVERY_SOURCE_LENGTH,
    ENUM_COLUMN_LENGTH,
    IP_ADDRESS_MAX_LENGTH,
    DiscoverySource,
)

if TYPE_CHECKING:
    from src.models.wifi_network import WiFiNetwork


class DiscoveredDevice(Base):
    """Something a phone saw on the network: an observation with no push token, never alertable.

    The scan runs on a phone; the server cannot see the home network. Keyed by
    ``(wifi_id, ip_address)`` because a MAC is unobtainable (Android blocks the ARP table).
    """

    __tablename__ = "discovered_devices"
    __table_args__ = (
        UniqueConstraint("wifi_id", "ip_address", name="uq_discovered_wifi_ip"),
        one_of("discovered_via", DiscoverySource, "ck_discovered_devices_discovered_via"),
    )

    discovered_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    ip_address: Mapped[str] = mapped_column(String(IP_ADDRESS_MAX_LENGTH), nullable=False)
    device_name: Mapped[str | None] = mapped_column(String(DEVICE_NAME_MAX_LENGTH))
    device_type: Mapped[str | None] = mapped_column(String(ENUM_COLUMN_LENGTH))
    discovered_via: Mapped[str] = mapped_column(String(DISCOVERY_SOURCE_LENGTH), nullable=False)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    wifi_network: Mapped["WiFiNetwork"] = relationship(back_populates="discovered_devices")

    def __repr__(self) -> str:
        return f"<DiscoveredDevice ip={self.ip_address} name={self.device_name}>"
