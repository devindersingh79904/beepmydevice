"""WiFi alias model — another BSSID of a network that already exists."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base

if TYPE_CHECKING:
    from src.models.wifi_network import WiFiNetwork


class WiFiAlias(Base):
    """A further BSSID of one network: the other band of a dual-band router, or a mesh node."""

    __tablename__ = "wifi_aliases"

    mac_address: Mapped[str] = mapped_column(String(255), primary_key=True)
    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    wifi_network: Mapped["WiFiNetwork"] = relationship(back_populates="aliases")

    def __repr__(self) -> str:
        return f"<WiFiAlias mac={self.mac_address} wifi_id={self.wifi_id}>"
