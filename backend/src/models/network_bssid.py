"""Network BSSID model — every radio of a network, its first one included."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKeyConstraint, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.database import Base
from src.utils.constants import (
    MAC_COLUMN_LENGTH,
)


class NetworkBssid(Base):
    """One BSSID of one network: the router's first band, its second, or a mesh node.

    Keyed by ``(user_id, mac_address)``, so a BSSID maps to at most one network per
    admin, across first MACs and aliases alike. Another admin may hold the same
    BSSID in a network of their own; that grants them nothing over this one.
    ``user_id`` is pinned to the network's admin by the composite foreign key.
    """

    __tablename__ = "network_bssids"
    __table_args__ = (
        ForeignKeyConstraint(
            ["wifi_id", "user_id"],
            ["wifi_networks.wifi_id", "wifi_networks.user_id"],
            ondelete="CASCADE",
            name="fk_network_bssids_network",
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    mac_address: Mapped[str] = mapped_column(String(MAC_COLUMN_LENGTH), primary_key=True)
    wifi_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<NetworkBssid mac={self.mac_address} wifi_id={self.wifi_id}>"
