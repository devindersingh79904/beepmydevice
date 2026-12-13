"""Changing and resetting passwords; each ends the sessions that knew the old one (SEC-004).

A reset request costs the same database work whether or not the address has an
account (SEC-007): one UPDATE keyed on the address, which matches a row or
none, and the caller commits either way. The transaction runs with
``synchronous_commit`` off, so the commit does not wait on a WAL flush in
either case -- otherwise only a matching row, which writes WAL, would pay for
an fsync, and the response time would tell the two apart.
"""

import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, text, update
from sqlalchemy.orm import Session

from src.models.user import User
from src.services.passwords import hash_password, verify_password
from src.services.session_service import SessionService, hash_secret
from src.utils.constants import (
    MSG_CURRENT_PASSWORD_INCORRECT,
    MSG_RESET_LINK_EXPIRED,
    MSG_RESET_LINK_INVALID,
    PASSWORD_RESET_EXPIRE_MINUTES,
    PASSWORD_RESET_TOKEN_BYTES,
)
from src.utils.logger import get_logger
from src.utils.validators import normalize_email

logger = get_logger("password_service")


class PasswordService:
    """Owns password changes and the single-use reset link."""

    def __init__(self, db: Session, sessions: SessionService) -> None:
        """Store the injected session and the service that ends sessions."""
        self._db = db
        self._sessions = sessions

    def change_password(
        self,
        user_id: uuid.UUID,
        current_password: str,
        new_password: str,
        keep_session: uuid.UUID | None = None,
    ) -> None:
        """Replace a user's password after checking the current one.

        Requiring the current password stops a stolen token locking the owner out.
        Every other session ends, so one that stole the old password is evicted;
        ``keep_session``, the caller's own, stays signed in.

        Raises:
            LookupError: If the user no longer exists.
            PermissionError: If ``current_password`` does not match.
        """
        user = self._db.get(User, user_id)
        if user is None:
            raise LookupError("No such user")
        if not verify_password(current_password, user.password_hash):
            logger.warning(f"Rejected password change for {user_id}: wrong current password")
            raise PermissionError(MSG_CURRENT_PASSWORD_INCORRECT)
        user.password_hash = hash_password(new_password)
        self._sessions.end_all(user_id, keep=keep_session)
        logger.info(f"Password changed for {user_id}")

    def begin_password_reset(self, email: str) -> tuple[str, str] | None:
        """Issue a single-use reset token for an account.

        The same single UPDATE runs for every address, matching a row or not,
        so the database work does not tell the two apart (SEC-007). It runs
        after ``SET LOCAL synchronous_commit TO OFF``: the commit then does
        not wait on a WAL flush, which only a matching row would need. The
        cost is that a database crash in the next fraction of a second can
        lose the token after its email went out; the link then reads as
        invalid and the person asks for another.

        Returns:
            The recipient address and raw token, or None for an unknown address.
            Callers must respond identically either way to avoid enumeration.
        """
        raw_token = secrets.token_urlsafe(PASSWORD_RESET_TOKEN_BYTES)
        # Transaction-scoped; the request's transaction holds nothing else.
        self._db.execute(text("SET LOCAL synchronous_commit TO OFF"))
        issued = self._db.execute(
            update(User)
            .where(User.email == normalize_email(email))
            .values(
                password_reset_token_hash=hash_secret(raw_token),
                password_reset_expires_at=datetime.now(timezone.utc)
                + timedelta(minutes=PASSWORD_RESET_EXPIRE_MINUTES),
            )
            .returning(User.user_id, User.email)
            .execution_options(synchronize_session=False)
        ).one_or_none()
        if issued is None:
            logger.info("Password reset requested for an address with no account")
            return None
        logger.info(f"Password reset issued for {issued.user_id}")
        return issued.email, raw_token

    def reset_password(self, raw_token: str, new_password: str) -> uuid.UUID:
        """Consume a reset token, set a new password and end every session.

        Returns:
            The account whose password was reset.

        Raises:
            PermissionError: If the token is unknown, already used or expired.
        """
        user = self._db.execute(
            select(User).where(User.password_reset_token_hash == hash_secret(raw_token))
        ).scalar_one_or_none()
        if user is None or user.password_reset_expires_at is None:
            raise PermissionError(MSG_RESET_LINK_INVALID)
        if _aware(user.password_reset_expires_at) < datetime.now(timezone.utc):
            raise PermissionError(MSG_RESET_LINK_EXPIRED)
        user.password_hash = hash_password(new_password)
        # A reset link works exactly once.
        user.password_reset_token_hash = None
        user.password_reset_expires_at = None
        # Whoever knew the old password is signed out everywhere.
        self._sessions.end_all(user.user_id)
        logger.info(f"Password reset completed for {user.user_id}")
        return user.user_id


def _aware(moment: datetime) -> datetime:
    """Treat a naive timestamp as UTC."""
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
