"""Auth session model — one sign-in, the unit every revocation acts on (SEC-004)."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.database import Base
from src.utils.constants import TOKEN_HASH_LENGTH


class AuthSession(Base):
    """A signed-in session of one account, on one phone or browser.

    Every access token names its row, and every request checks the row still
    exists, so deleting it ends the session at once, in every process and after
    a restart. Sign-out deletes one row; sign-out everywhere, a password change
    (all but the caller's) or reset, reuse of a superseded refresh token (outside
    the grace window) and
    account deletion (by cascade) delete several.
    """

    __tablename__ = "auth_sessions"

    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # SHA-256 of the current refresh secret; a leaked table hands out no sessions.
    refresh_token_hash: Mapped[str] = mapped_column(String(TOKEN_HASH_LENGTH), nullable=False)
    # The secret the last rotation replaced, and when (FEAT-003): presented again
    # within REFRESH_REUSE_GRACE_SECONDS it is a retry whose response was lost.
    previous_token_hash: Mapped[str | None] = mapped_column(String(TOKEN_HASH_LENGTH))
    rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Pushed out by every refresh: the session ends after this long unused.
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    def __repr__(self) -> str:
        return f"<AuthSession session_id={self.session_id} user_id={self.user_id}>"
