"""Alert log model: an audit record of every alert, and of each target's delivery."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.models.checks import one_of
from src.utils.constants import (
    ENUM_COLUMN_LENGTH,
    AlertStatus,
    DeliveryStatus,
)

# The width of alert_deliveries.status and .error_code.
DELIVERY_STATUS_MAX_LENGTH = 20
ERROR_CODE_MAX_LENGTH = 20


class AlertLog(Base):
    """One alert send, retained for auditing.

    Uses the PostgreSQL ARRAY, not the generic one: only it implements ``contains`` (``@>``).
    The GIN index serves that ``@>`` and, with the ``wifi_id`` index, a
    device's history (R-011). Rows past ALERT_LOG_RETENTION_DAYS are pruned,
    and their deliveries with them.
    """

    __tablename__ = "alert_logs"
    __table_args__ = (
        Index("ix_alert_logs_target_devices", "target_devices", postgresql_using="gin"),
        # GET /alerts/logs: one sender's alerts, newest first, in one index scan (DB-010).
        # It also serves the sender's foreign key, so that column needs no index of its own.
        Index("ix_alert_logs_sender_created", "sender_user_id", text("created_at DESC")),
        one_of("status", AlertStatus, "ck_alert_logs_status"),
    )

    alert_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Cascades, so deleting an account or a network can never fail on its history.
    sender_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=False,
    )
    wifi_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("wifi_networks.wifi_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    target_devices: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    status: Mapped[str] = mapped_column(String(ENUM_COLUMN_LENGTH), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )

    # Rows are removed by the database's ON DELETE CASCADE, not one by one.
    deliveries: Mapped[list["AlertDelivery"]] = relationship(
        back_populates="alert", passive_deletes=True, order_by="AlertDelivery.device_id"
    )

    def __repr__(self) -> str:
        return f"<AlertLog alert_id={self.alert_id} status={self.status}>"


class AlertDelivery(Base):
    """One target of one alert: what became of the push to it (FEAT-004, FEAT-005).

    Written before the push, as PENDING, so the ``alert_id`` can travel in the
    payload and a phone that answers faster than the provider still finds its
    row. Deleted with its alert, and with its device: ``target_devices`` keeps
    the bare ID for the history of a removed device. The partial index serves
    the periodic sweep for PENDING rows a lost send left behind, without
    reading every delivery ever written.
    """

    __tablename__ = "alert_deliveries"
    __table_args__ = (
        one_of("status", DeliveryStatus, "ck_alert_deliveries_status"),
        Index(
            "ix_alert_deliveries_pending",
            "alert_id",
            postgresql_where=text(f"status = '{DeliveryStatus.PENDING.value}'"),
        ),
    )

    alert_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("alert_logs.alert_id", ondelete="CASCADE"),
        primary_key=True,
    )
    device_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("devices.device_id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    )
    status: Mapped[str] = mapped_column(String(DELIVERY_STATUS_MAX_LENGTH), nullable=False)
    # Why it was not delivered, from the ErrorCode vocabulary; null when it was.
    error_code: Mapped[str | None] = mapped_column(String(ERROR_CODE_MAX_LENGTH))
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    alert: Mapped[AlertLog] = relationship(back_populates="deliveries")

    def __repr__(self) -> str:
        return f"<AlertDelivery alert_id={self.alert_id} device_id={self.device_id} {self.status}>"
