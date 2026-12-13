"""WiFi network model — the alert group boundary."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, ColumnElement, DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.utils.constants import (
    MAC_COLUMN_LENGTH,
    NETWORK_NAME_MAX_LENGTH,
    SSID_MAX_LENGTH,
)

if TYPE_CHECKING:
    from src.models.user import User
    from src.models.device import Device
    from src.models.discovered_device import DiscoveredDevice


class WiFiNetwork(Base):
    """A home network: devices may be alerted together only if they share a ``wifi_id``.

    Identified by its admin plus its BSSID, never by the BSSID alone: a BSSID is
    broadcast in every beacon, so whoever reports it first must gain nothing.
    ``mac_address`` is the first BSSID seen; every BSSID, that one included, is a
    row of ``network_bssids``.
    """

    __tablename__ = "wifi_networks"
    __table_args__ = (
        UniqueConstraint("user_id", "mac_address", name="uq_wifi_networks_user_mac"),
        # Target of network_bssids' composite key, which pins a BSSID to its admin.
        UniqueConstraint("wifi_id", "user_id", name="uq_wifi_networks_id_user"),
    )

    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The SSID the phones report. BSSID adoption matches on it, so it is never
    # renamed; the admin's own name for the network is display_name (FEAT-009).
    network_name: Mapped[str | None] = mapped_column(String(SSID_MAX_LENGTH))
    display_name: Mapped[str | None] = mapped_column(String(NETWORK_NAME_MAX_LENGTH))
    # True when registration made it for a user with no network (D10); False when
    # the user chose "Use this WiFi as my network". Redeeming an invite removes
    # an automatic network that is left with nobody in it, never a chosen one.
    auto_created: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    mac_address: Mapped[str] = mapped_column(String(MAC_COLUMN_LENGTH), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped["User"] = relationship(back_populates="wifi_networks")
    devices: Mapped[list["Device"]] = relationship(
        back_populates="wifi_network", cascade="all, delete-orphan"
    )
    discovered_devices: Mapped[list["DiscoveredDevice"]] = relationship(
        back_populates="wifi_network", cascade="all, delete-orphan"
    )

    @hybrid_property
    def label(self) -> str | None:
        """The network's human name: the admin's ``display_name``, else the SSID.

        Every response that names a network to a person uses this, so a rename
        shows wherever the network is named. Fields documented as the SSID read
        ``network_name`` itself. Usable in queries, as ``COALESCE``.
        """
        return self.display_name if self.display_name is not None else self.network_name

    @label.inplace.expression
    @classmethod
    def _label_expression(cls) -> ColumnElement[str | None]:
        """``label`` in SQL: ``COALESCE(display_name, network_name)``."""
        return func.coalesce(cls.display_name, cls.network_name)

    def __repr__(self) -> str:
        return f"<WiFiNetwork wifi_id={self.wifi_id} name={self.network_name}>"
