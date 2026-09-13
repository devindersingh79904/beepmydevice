"""WiFi network model — the alert group boundary."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base

if TYPE_CHECKING:
    from src.models.user import User
    from src.models.device import Device
    from src.models.discovered_device import DiscoveredDevice
    from src.models.wifi_alias import WiFiAlias


class WiFiNetwork(Base):
    """A home network: devices may be alerted together only if they share a ``wifi_id``.

    ``mac_address`` is the first BSSID seen; any others are in ``aliases``.
    """

    __tablename__ = "wifi_networks"

    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    network_name: Mapped[str | None] = mapped_column(String(255))
    mac_address: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship(back_populates="wifi_networks")
    devices: Mapped[list["Device"]] = relationship(
        back_populates="wifi_network", cascade="all, delete-orphan"
    )
    discovered_devices: Mapped[list["DiscoveredDevice"]] = relationship(
        back_populates="wifi_network", cascade="all, delete-orphan"
    )
    aliases: Mapped[list["WiFiAlias"]] = relationship(
        back_populates="wifi_network", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<WiFiNetwork wifi_id={self.wifi_id} name={self.network_name}>"
