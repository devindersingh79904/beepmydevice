"""Network member model — an account admitted to someone else's network by invite."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.database import Base


class NetworkMember(Base):
    """A signed-in user whose devices may join a network they do not administer.

    Only an invite creates a row. The admin removing the member, the member
    leaving, or the admin removing one of the member's devices deletes it,
    together with the member's devices on that network.
    """

    __tablename__ = "network_members"

    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    def __repr__(self) -> str:
        return f"<NetworkMember wifi_id={self.wifi_id} user_id={self.user_id}>"
