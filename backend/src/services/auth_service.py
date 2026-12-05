"""Authentication: accounts, credentials, passwords and preferences.

Tokens and their revocation belong to ``SessionService``; this service calls
it wherever a credential change must end sessions (SEC-004).
"""

import secrets
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.device import Device
from src.models.user import User
from src.services.session_service import (
    IssuedTokens,
    Principal,
    SessionService,
    hash_secret,
)
from src.utils.constants import (
    BCRYPT_ROUNDS,
    MSG_CURRENT_PASSWORD_INCORRECT,
    MSG_PASSWORD_INCORRECT,
    MSG_RESET_LINK_EXPIRED,
    MSG_RESET_LINK_INVALID,
    PASSWORD_RESET_EXPIRE_MINUTES,
    PASSWORD_RESET_TOKEN_BYTES,
    TERMS_VERSION,
)
from src.utils.logger import get_logger

logger = get_logger("auth_service")

# bcrypt raises on input over 72 bytes, while passwords may be 128 characters.
BCRYPT_MAX_BYTES = 72


class EmailTakenError(ValueError):
    """The email address already has an account (VAL_006)."""


class TermsNotAcceptedError(ValueError):
    """The current Terms of Service and Privacy Policy were not accepted (VAL_005)."""


def require_current_terms(terms_version: str | None) -> None:
    """Raise unless the client accepted the current terms; missing and stale are alike.

    Raises:
        TermsNotAcceptedError: If ``terms_version`` is not ``TERMS_VERSION``.
    """
    if terms_version != TERMS_VERSION:
        raise TermsNotAcceptedError("The current terms have not been accepted")


def stamp_current_terms(record: User | Device) -> None:
    """Record on an account, or on a guest device, that the current terms were accepted now."""
    record.terms_version = TERMS_VERSION
    record.terms_accepted_at = datetime.now(timezone.utc)


class AuthService:
    """Owns account creation, credential checking and JWT lifecycle."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db
        self._sessions = SessionService(db)

    def register(self, email: str, password: str, terms_version: str | None) -> uuid.UUID:
        """Create an account that has accepted the current terms and return its ID.

        Raises:
            TermsNotAcceptedError: If ``terms_version`` is not the current one.
            EmailTakenError: If the email is already registered.
        """
        require_current_terms(terms_version)
        normalized_email = email.strip().lower()
        user = User(
            email=normalized_email,
            password_hash=self.hash_password(password),
        )
        stamp_current_terms(user)
        self._db.add(user)
        try:
            # Flush, not commit: get_db owns the transaction boundary.
            self._db.flush()
        except IntegrityError:
            self._db.rollback()
            # Never the address itself: logs outlive accounts (SEC-006). Hence
            # also "from None": the database error quotes the address.
            logger.warning("Registration rejected: the email is already registered")
            raise EmailTakenError("Email already registered") from None

        logger.info(f"Registered user {user.user_id}")
        return user.user_id

    def login(self, email: str, password: str) -> tuple[IssuedTokens, str | None]:
        """Verify credentials and open a session.

        Returns:
            The session's tokens and the terms version the account accepted.

        Raises:
            PermissionError: If the credentials do not match.
        """
        normalized_email = email.strip().lower()
        user = self._db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()

        # Hash anyway for a missing account so timing cannot enumerate emails.
        password_hash = user.password_hash if user else self.hash_password("invalid")
        password_matches = self.verify_password(password, password_hash)

        if user is None or not password_matches:
            # The account, if any, by ID only: never the typed address (SEC-006).
            logger.warning(f"Failed login for {user.user_id if user else 'an unknown address'}")
            raise PermissionError("Invalid email or password")

        logger.info(f"User {user.user_id} logged in")
        return self._sessions.start(user.user_id), user.terms_version

    def start_session(self, user_id: uuid.UUID) -> IssuedTokens:
        """Open a session for an account created a moment ago."""
        return self._sessions.start(user_id)

    def refresh(self, refresh_token: str) -> tuple[IssuedTokens, str | None]:
        """Rotate a refresh token (see ``SessionService.refresh``).

        Returns:
            The new tokens and the terms version the account accepted.
        """
        issued = self._sessions.refresh(refresh_token)
        return issued, self.accepted_terms_version(issued.user_id)

    def verify_token(self, token: str) -> uuid.UUID:
        """The account of a valid access token whose session is still open.

        A deleted account's sessions go with it (cascade), which is what ends
        all of them, not only the one that deleted it (PLAY-050).

        Raises:
            PermissionError: ``TokenExpiredError`` or ``TokenInvalidError``.
        """
        return self._sessions.verify(token).user_id

    def verify_session(self, token: str) -> Principal:
        """Like ``verify_token``, also naming the session."""
        return self._sessions.verify(token)

    def logout(self, token: str, device_id: uuid.UUID | None = None) -> Principal | None:
        """End the token's session; idempotent. Returns its principal if it was open.

        With ``device_id``, the phone signing out also stops being alerted for
        this account (REL-015): its push token is cleared, while the row, its
        install id and its place in the network stay (B2/B3: one install is one
        row). Signing in again re-registers the phone's current token into it.
        A token whose session already ended silences nothing.
        """
        principal = self._sessions.end(token)
        if principal is not None and device_id is not None:
            self._silence_device(principal.user_id, device_id)
        return principal

    def logout_everywhere(self, user_id: uuid.UUID) -> int:
        """End every session of the account; return how many ended."""
        return self._sessions.end_all(user_id)

    def _silence_device(self, user_id: uuid.UUID, device_id: uuid.UUID) -> None:
        """Clear the push token of the caller's own device; anyone else's is left alone."""
        device = self._db.get(Device, device_id)
        if device is None or device.user_id != user_id:
            return
        device.push_token = None
        self._db.flush()
        logger.info(f"Signed-out device {device_id} will no longer be alerted")

    # -- terms and account lifecycle -----------------------------------------

    def accepted_terms_version(self, user_id: uuid.UUID) -> str | None:
        """Return the terms version this user last accepted, or None if never.

        Raises:
            LookupError: If the user no longer exists.
        """
        return self.get_preferences(user_id).terms_version

    def accept_terms(self, user_id: uuid.UUID, terms_version: str | None) -> User:
        """Record that a user accepted the current terms.

        Raises:
            TermsNotAcceptedError: If ``terms_version`` is not the current one.
            LookupError: If the user no longer exists.
        """
        require_current_terms(terms_version)
        user = self.get_preferences(user_id)
        stamp_current_terms(user)
        self._db.flush()
        logger.info(f"User {user_id} accepted terms {TERMS_VERSION}")
        return user

    def delete_account(self, user_id: uuid.UUID, password: str) -> None:
        """Delete an account and everything hanging off it, in this transaction.

        One statement: the database cascades to the networks the user
        administers (their devices, guests' and members' included, invites,
        memberships, BSSIDs, discoveries and alert history), the user's devices
        on other networks, their memberships, invites and the alerts they sent.

        Raises:
            LookupError: If the user no longer exists.
            PermissionError: If ``password`` does not match.
        """
        user = self.get_preferences(user_id)
        if not self.verify_password(password, user.password_hash):
            logger.warning(f"Rejected account deletion for {user_id}: wrong password")
            raise PermissionError(MSG_PASSWORD_INCORRECT)

        self._db.execute(delete(User).where(User.user_id == user_id))
        self._db.flush()
        logger.info(f"Deleted account {user_id} and its data")

    # -- password management ------------------------------------------------

    def change_password(
        self,
        user_id: uuid.UUID,
        current_password: str,
        new_password: str,
        keep_session: uuid.UUID | None = None,
    ) -> bool:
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

        if not self.verify_password(current_password, user.password_hash):
            logger.warning(f"Rejected password change for {user_id}: wrong current password")
            raise PermissionError(MSG_CURRENT_PASSWORD_INCORRECT)

        user.password_hash = self.hash_password(new_password)
        self._sessions.end_all(user_id, keep=keep_session)
        logger.info(f"Password changed for {user_id}")
        return True

    def begin_password_reset(self, email: str) -> tuple[str, str] | None:
        """Issue a single-use reset token for an account.

        Returns:
            The recipient address and raw token, or None for an unknown address.
            Callers must respond identically either way to avoid enumeration.
        """
        normalized_email = email.strip().lower()
        user = self._db.execute(
            select(User).where(User.email == normalized_email)
        ).scalar_one_or_none()
        if user is None:
            logger.info("Password reset requested for an address with no account")
            return None

        raw_token = secrets.token_urlsafe(PASSWORD_RESET_TOKEN_BYTES)
        user.password_reset_token_hash = hash_secret(raw_token)
        user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
            minutes=PASSWORD_RESET_EXPIRE_MINUTES
        )
        self._db.flush()
        logger.info(f"Password reset issued for {user.user_id}")
        return user.email, raw_token

    def reset_password(self, raw_token: str, new_password: str) -> uuid.UUID:
        """Consume a reset token, set a new password and end every session.

        Returns:
            The account whose password was reset.

        Raises:
            PermissionError: If the token is unknown, already used or expired.
        """
        token_hash = hash_secret(raw_token)
        user = self._db.execute(
            select(User).where(User.password_reset_token_hash == token_hash)
        ).scalar_one_or_none()

        if user is None or user.password_reset_expires_at is None:
            raise PermissionError(MSG_RESET_LINK_INVALID)

        expires_at = user.password_reset_expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            raise PermissionError(MSG_RESET_LINK_EXPIRED)

        user.password_hash = self.hash_password(new_password)
        # A reset link works exactly once.
        user.password_reset_token_hash = None
        user.password_reset_expires_at = None
        # Whoever knew the old password is signed out everywhere.
        self._sessions.end_all(user.user_id)
        logger.info(f"Password reset completed for {user.user_id}")
        return user.user_id

    # -- notification preferences -------------------------------------------

    def get_preferences(self, user_id: uuid.UUID) -> User:
        """Return the user row carrying the notification preferences.

        Raises:
            LookupError: If the user no longer exists.
        """
        user = self._db.get(User, user_id)
        if user is None:
            raise LookupError("No such user")
        return user

    def update_preferences(
        self,
        user_id: uuid.UUID,
        notifications_enabled: bool | None = None,
        sound_enabled: bool | None = None,
        vibration_enabled: bool | None = None,
        alert_on_silent: bool | None = None,
    ) -> User:
        """Write only the preferences the client supplied.

        Raises:
            LookupError: If the user no longer exists.
        """
        user = self.get_preferences(user_id)
        if notifications_enabled is not None:
            user.notifications_enabled = notifications_enabled
        if sound_enabled is not None:
            user.sound_enabled = sound_enabled
        if vibration_enabled is not None:
            user.vibration_enabled = vibration_enabled
        if alert_on_silent is not None:
            user.alert_on_silent = alert_on_silent
        self._db.flush()
        logger.info(f"Preferences updated for {user_id}")
        return user

    @staticmethod
    def hash_password(password: str) -> str:
        """Hash a plain-text password with bcrypt."""
        digest = bcrypt.hashpw(
            password.encode("utf-8")[:BCRYPT_MAX_BYTES],
            bcrypt.gensalt(rounds=BCRYPT_ROUNDS),
        )
        return digest.decode("utf-8")

    @staticmethod
    def verify_password(password: str, password_hash: str) -> bool:
        """Check a plain-text password against a bcrypt hash."""
        try:
            return bcrypt.checkpw(
                password.encode("utf-8")[:BCRYPT_MAX_BYTES],
                password_hash.encode("utf-8"),
            )
        except ValueError:
            # A malformed stored hash reads as a wrong password, not a crash.
            return False
