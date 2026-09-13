"""Device model — a registered phone, tablet, laptop or desktop."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.utils.constants import DeviceStatus

if TYPE_CHECKING:
    from src.models.user import User
    from src.models.wifi_network import WiFiNetwork


class Device(Base):
    """A device that can be alerted.

    ``push_token`` rotates, so it is never an identifier; ``install_id`` is the stable one,
    but as a client claim it grants nothing. A null ``user_id`` means a guest.
    """

    __tablename__ = "devices"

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
    device_name: Mapped[str | None] = mapped_column(String(255))
    device_type: Mapped[str] = mapped_column(String(50), nullable=False)
    device_os_version: Mapped[str | None] = mapped_column(String(50))
    push_token: Mapped[str | None] = mapped_column(String(500))
    install_id: Mapped[str | None] = mapped_column(String(255), index=True)
    battery_level: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(50), default=DeviceStatus.OFFLINE.value)
    last_heartbeat: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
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
