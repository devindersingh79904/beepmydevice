"""Authentication: registration, login, token issue and verification."""

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
from jose import ExpiredSignatureError, JWTError, jwt
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.config import settings
from src.models.device import Device
from src.models.user import User
from src.utils.constants import (
    BCRYPT_ROUNDS,
    PASSWORD_RESET_EXPIRE_MINUTES,
    PASSWORD_RESET_TOKEN_BYTES,
    TERMS_VERSION,
)
from src.utils.logger import get_logger

logger = get_logger("auth_service")

# bcrypt raises on input over 72 bytes, while passwords may be 128 characters.
BCRYPT_MAX_BYTES = 72

# Revoked token IDs, per-process and lost on restart (Redis in Phase 2).
# Correct only while the API runs a single worker.
_revoked_token_ids: set[str] = set()


class TokenExpiredError(PermissionError):
    """A validly signed token has expired (AUTH_002, vs AUTH_003 for a bad one)."""


class TokenInvalidError(PermissionError):
    """A token was missing, malformed, revoked, or of the wrong type."""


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


def verify_user_token(token: str) -> uuid.UUID:
    """Decode a user JWT and return its subject.

    Module-level so the WebSocket handshake can verify without a DB session.

    Raises:
        PermissionError: If the token is expired, malformed, revoked, or is a
            device token rather than a user token.
    """
    try:
        claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except ExpiredSignatureError as exc:
        raise TokenExpiredError("Token has expired") from exc
    except JWTError as exc:
        raise TokenInvalidError("Invalid token") from exc

    # A device token authorises only its own heartbeat.
    if claims.get("type") != "user":
        raise TokenInvalidError("Token is not a user token")

    if claims.get("jti") in _revoked_token_ids:
        raise TokenInvalidError("Token has been revoked")

    subject = claims.get("sub")
    if not subject:
        raise TokenInvalidError("Token carries no subject")

    try:
        return uuid.UUID(subject)
    except ValueError as exc:
        raise TokenInvalidError("Token subject is not a user ID") from exc


class AuthService:
    """Owns account creation, credential checking and JWT lifecycle."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def register(self, email: str, password: str, terms_version: str | None) -> uuid.UUID:
        """Create an account that has accepted the current terms and return its ID.

        Raises:
            TermsNotAcceptedError: If ``terms_version`` is not the current one.
            ValueError: If the email is already registered.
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
        except IntegrityError as exc:
            self._db.rollback()
            logger.warning(f"Registration rejected, email already exists: {normalized_email}")
            raise ValueError("Email already registered") from exc

        logger.info(f"Registered user {user.user_id}")
        return user.user_id

    def login(self, email: str, password: str) -> str:
        """Verify credentials and return a signed JWT.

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
            logger.warning(f"Failed login for {normalized_email}")
            raise PermissionError("Invalid email or password")

        logger.info(f"User {user.user_id} logged in")
        return self.create_token(user.user_id)

    def create_token(self, user_id: uuid.UUID) -> str:
        """Sign a JWT identifying one user."""
        issued_at = datetime.now(timezone.utc)
        expires_at = issued_at + timedelta(days=settings.ACCESS_TOKEN_EXPIRE_DAYS)
        claims = {
            "sub": str(user_id),
            "type": "user",
            "jti": str(uuid.uuid4()),
            "iat": issued_at,
            "exp": expires_at,
        }
        token: str = jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
        return token

    @staticmethod
    def token_expires_at() -> datetime:
        """Return the expiry a token issued right now would carry."""
        return datetime.now(timezone.utc) + timedelta(days=settings.ACCESS_TOKEN_EXPIRE_DAYS)

    def verify_token(self, token: str) -> uuid.UUID:
        """Decode a JWT and return the user it identifies, who must still exist.

        The existence check is what ends every session of a deleted account,
        not only the one that deleted it (PLAY-050).

        Raises:
            PermissionError: If the token is expired, malformed or unsigned, or
                its account has been deleted.
        """
        user_id = verify_user_token(token)
        if self._db.get(User, user_id) is None:
            raise TokenInvalidError("Token belongs to a deleted account")
        return user_id

    def logout(self, token: str, device_id: uuid.UUID | None = None) -> bool:
        """Invalidate a token; True once it can no longer authenticate.

        With ``device_id``, the phone signing out also stops being alerted for
        this account (REL-015): its push token is cleared, while the row, its
        install id and its place in the network stay (B2/B3: one install is one
        row). Signing in again re-registers the phone's current token into it.
        """
        try:
            claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        except JWTError:
            # Already unusable.
            return True

        token_id = claims.get("jti")
        is_live_user_token = claims.get("type") == "user" and token_id not in _revoked_token_ids
        if device_id is not None and is_live_user_token:
            self._silence_device(str(claims.get("sub")), device_id)
        if token_id:
            _revoked_token_ids.add(token_id)
        logger.info("Token revoked")
        return True

    def _silence_device(self, user_id: str, device_id: uuid.UUID) -> None:
        """Clear the push token of the caller's own device; anyone else's is left alone."""
        device = self._db.get(Device, device_id)
        if device is None or str(device.user_id) != user_id:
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
            raise PermissionError("Password is incorrect")

        self._db.execute(delete(User).where(User.user_id == user_id))
        self._db.flush()
        logger.info(f"Deleted account {user_id} and its data")

    # -- password management ------------------------------------------------

    def change_password(
        self,
        user_id: uuid.UUID,
        current_password: str,
        new_password: str,
    ) -> bool:
        """Replace a user's password after checking the current one.

        Requiring the current password stops a stolen token locking the owner out.

        Raises:
            LookupError: If the user no longer exists.
            PermissionError: If ``current_password`` does not match.
        """
        user = self._db.get(User, user_id)
        if user is None:
            raise LookupError("No such user")

        if not self.verify_password(current_password, user.password_hash):
            logger.warning(f"Rejected password change for {user_id}: wrong current password")
            raise PermissionError("Current password is incorrect")

        user.password_hash = self.hash_password(new_password)
        self._db.flush()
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
            logger.info(f"Password reset requested for unknown address {normalized_email}")
            return None

        raw_token = secrets.token_urlsafe(PASSWORD_RESET_TOKEN_BYTES)
        user.password_reset_token_hash = self._hash_reset_token(raw_token)
        user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
            minutes=PASSWORD_RESET_EXPIRE_MINUTES
        )
        self._db.flush()
        logger.info(f"Password reset issued for {user.user_id}")
        return user.email, raw_token

    def reset_password(self, raw_token: str, new_password: str) -> bool:
        """Consume a reset token and set a new password.

        Raises:
            PermissionError: If the token is unknown, already used or expired.
        """
        token_hash = self._hash_reset_token(raw_token)
        user = self._db.execute(
            select(User).where(User.password_reset_token_hash == token_hash)
        ).scalar_one_or_none()

        if user is None or user.password_reset_expires_at is None:
            raise PermissionError("This reset link is not valid")

        expires_at = user.password_reset_expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at < datetime.now(timezone.utc):
            raise PermissionError("This reset link has expired")

        user.password_hash = self.hash_password(new_password)
        # A reset link works exactly once.
        user.password_reset_token_hash = None
        user.password_reset_expires_at = None
        self._db.flush()
        logger.info(f"Password reset completed for {user.user_id}")
        return True

    @staticmethod
    def _hash_reset_token(raw_token: str) -> str:
        """Hash a reset token with SHA-256 (random input, and looked up by hash)."""
        return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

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
