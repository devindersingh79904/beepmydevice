"""User model — an account that owns WiFi networks and devices."""

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, DateTime, Index, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.database import Base
from src.utils.constants import (
    DISPLAY_NAME_MAX_LENGTH,
    EMAIL_MAX_LENGTH,
    PASSWORD_HASH_MAX_LENGTH,
    TERMS_VERSION_MAX_LENGTH,
    TOKEN_HASH_LENGTH,
)

if TYPE_CHECKING:
    from src.models.device import Device
    from src.models.wifi_network import WiFiNetwork


class User(Base):
    """A registered account; the owner of a WiFi network is its admin."""

    __tablename__ = "users"
    # The service lowercases emails; this makes the database refuse a case variant too (DB-012).
    __table_args__ = (Index("uq_users_email_lower", text("lower(email)"), unique=True),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    email: Mapped[str] = mapped_column(
        String(EMAIL_MAX_LENGTH), unique=True, nullable=False, index=True
    )
    display_name: Mapped[str | None] = mapped_column(String(DISPLAY_NAME_MAX_LENGTH))
    password_hash: Mapped[str] = mapped_column(String(PASSWORD_HASH_MAX_LENGTH), nullable=False)

    # Consulted before pushing to this user's devices; guest devices have no owner, so none apply.
    notifications_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    sound_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    vibration_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )

    # Selects the Android notification channel; a channel's audio is fixed at creation.
    alert_on_silent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    # The Terms of Service / Privacy Policy version last accepted, and when (D11).
    terms_version: Mapped[str | None] = mapped_column(String(TERMS_VERSION_MAX_LENGTH))
    terms_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # Hashed so a leaked database hands out no working reset links; cleared on use.
    password_reset_token_hash: Mapped[str | None] = mapped_column(String(TOKEN_HASH_LENGTH))
    password_reset_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    wifi_networks: Mapped[list["WiFiNetwork"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    devices: Mapped[list["Device"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        # No email: a repr can end up in a log line (SEC-006).
        return f"<User user_id={self.user_id}>"
