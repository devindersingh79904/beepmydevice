"""Alert log model — an audit record of every alert attempt."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.database import Base


class AlertLog(Base):
    """One alert send, retained for auditing.

    Uses the PostgreSQL ARRAY, not the generic one: only it implements ``contains`` (``@>``).
    """

    __tablename__ = "alert_logs"

    alert_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Cascades, so deleting an account or a network can never fail on its history.
    sender_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"), nullable=False
    )
    target_devices: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )

    def __repr__(self) -> str:
        return f"<AlertLog alert_id={self.alert_id} status={self.status}>"
