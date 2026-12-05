"""Sessions: access and refresh tokens, and every way of ending them (SEC-004, FEAT-003).

A sign-in opens one ``auth_sessions`` row. The access token is a short-lived
JWT that names the row (``sid``); verification checks the row still exists,
so deleting it revokes the session at once, for every process and across a
restart. The refresh token is ``<session_id>.<secret>``; only the SHA-256 of
the current secret is stored, and each refresh replaces it. Presenting any
other secret for a live session means a refresh token was copied, so the
session is ended for both holders (reuse detection).
"""

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from jose import ExpiredSignatureError, JWTError, jwt
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from src.config import settings
from src.models.auth_session import AuthSession
from src.utils.constants import REFRESH_TOKEN_BYTES, REFRESH_TOKEN_SEPARATOR, USER_TOKEN_TYPE
from src.utils.logger import get_logger

logger = get_logger("session_service")


class TokenExpiredError(PermissionError):
    """A validly signed token has expired (AUTH_002, vs AUTH_003 for a bad one)."""


class TokenInvalidError(PermissionError):
    """A token was missing, malformed, revoked, or of the wrong type."""


@dataclass(frozen=True)
class Principal:
    """Who a valid access token speaks for: an account, through one session."""

    user_id: uuid.UUID
    session_id: uuid.UUID


@dataclass(frozen=True)
class IssuedTokens:
    """A fresh access token and refresh token for one session."""

    user_id: uuid.UUID
    session_id: uuid.UUID
    access_token: str
    access_expires_at: datetime
    refresh_token: str
    refresh_expires_at: datetime


def hash_secret(secret: str) -> str:
    """SHA-256 hex of a random secret, the form stored and looked up."""
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(moment: datetime) -> datetime:
    """Treat a naive timestamp as UTC."""
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)


def _decode(token: str, verify_exp: bool = True) -> dict[str, Any]:
    """Check a user token's signature (and expiry) and return its claims.

    Raises:
        TokenExpiredError: If it has expired and ``verify_exp`` is set.
        TokenInvalidError: If it is malformed, unsigned, or not a user token.
    """
    try:
        claims: dict[str, Any] = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            options={"verify_exp": verify_exp},
        )
    except ExpiredSignatureError as exc:
        raise TokenExpiredError("Token has expired") from exc
    except JWTError as exc:
        raise TokenInvalidError("Invalid token") from exc
    # A device token authorises only its own heartbeat.
    if claims.get("type") != USER_TOKEN_TYPE:
        raise TokenInvalidError("Token is not a user token")
    return claims


def _principal(claims: dict[str, Any]) -> Principal:
    """The account and session a user token names.

    Raises:
        TokenInvalidError: If either is missing or not a UUID; tokens issued
            before sessions existed carry no ``sid`` and end here.
    """
    try:
        return Principal(user_id=uuid.UUID(claims["sub"]), session_id=uuid.UUID(claims["sid"]))
    except (KeyError, TypeError, ValueError) as exc:
        raise TokenInvalidError("Token does not name a session") from exc


def _split_refresh_token(refresh_token: str) -> tuple[uuid.UUID, str]:
    """The session ID and secret of a refresh token.

    Raises:
        TokenInvalidError: If it is not of the form ``<session_id>.<secret>``.
    """
    session_part, _, secret = refresh_token.partition(REFRESH_TOKEN_SEPARATOR)
    try:
        return uuid.UUID(session_part), secret
    except ValueError as exc:
        raise TokenInvalidError("Malformed refresh token") from exc


class SessionService:
    """Opens, verifies, rotates and ends sessions."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def start(self, user_id: uuid.UUID) -> IssuedTokens:
        """Open a session for an account that just proved who it is."""
        self._purge_expired()
        session = AuthSession(user_id=user_id, refresh_token_hash="", expires_at=_now())
        self._db.add(session)
        self._db.flush()
        logger.info(f"Session {session.session_id} opened for user {user_id}")
        return self._issue(session)

    def verify(self, token: str) -> Principal:
        """The principal of a valid access token whose session is still open.

        Raises:
            TokenExpiredError: If the access token has expired (refresh it).
            TokenInvalidError: If it is malformed or its session has ended,
                including by the account's deletion.
        """
        principal = _principal(_decode(token))
        session = self._db.get(AuthSession, principal.session_id)
        if session is None or session.user_id != principal.user_id:
            raise TokenInvalidError("Session has ended")
        if _aware(session.expires_at) <= _now():
            raise TokenInvalidError("Session has expired")
        return principal

    def refresh(self, refresh_token: str) -> IssuedTokens:
        """Rotate a refresh token: new access and refresh tokens, the old secret dead.

        Raises:
            TokenExpiredError: If the session went unused past its lifetime.
            TokenInvalidError: If the token is malformed, its session has
                ended, or it is a superseded secret (the session then ends).
        """
        session_id, secret = _split_refresh_token(refresh_token)
        # Locked, so two refreshes of one token cannot both succeed.
        session = self._db.get(AuthSession, session_id, with_for_update=True)
        if session is None:
            raise TokenInvalidError("Session has ended")
        if _aware(session.expires_at) <= _now():
            self._delete(session)
            raise TokenExpiredError("Session has expired")
        if not hmac.compare_digest(session.refresh_token_hash, hash_secret(secret)):
            logger.warning(f"Refresh token reused for session {session_id}; ending it")
            self._delete(session)
            raise TokenInvalidError("Refresh token was already used")
        return self._issue(session)

    def end(self, token: str) -> Principal | None:
        """Sign one session out; idempotent. Returns its principal if it was open.

        An expired access token still ends its session: its signature is checked,
        its expiry is not, so a sign-out after a long pause is not a no-op.
        """
        try:
            principal = _principal(_decode(token, verify_exp=False))
        except TokenInvalidError:
            return None
        session = self._db.get(AuthSession, principal.session_id)
        if session is None or session.user_id != principal.user_id:
            return None
        self._delete(session)
        logger.info(f"Session {principal.session_id} signed out")
        return principal

    def end_all(self, user_id: uuid.UUID, keep: uuid.UUID | None = None) -> int:
        """End every session of an account, except ``keep``; return how many ended."""
        statement = delete(AuthSession).where(AuthSession.user_id == user_id)
        if keep is not None:
            statement = statement.where(AuthSession.session_id != keep)
        ended = self._db.execute(statement).rowcount
        self._db.flush()
        logger.info(f"Ended {ended} session(s) of user {user_id}")
        return int(ended)

    def open_session_ids(self, session_ids: set[uuid.UUID]) -> set[uuid.UUID]:
        """Which of these sessions are still open (for the WebSocket recheck)."""
        if not session_ids:
            return set()
        rows = self._db.execute(
            select(AuthSession.session_id).where(
                AuthSession.session_id.in_(session_ids), AuthSession.expires_at > _now()
            )
        )
        return set(rows.scalars())

    def _issue(self, session: AuthSession) -> IssuedTokens:
        """Give a session a new refresh secret, push out its expiry, sign an access token."""
        now = _now()
        secret = secrets.token_urlsafe(REFRESH_TOKEN_BYTES)
        session.refresh_token_hash = hash_secret(secret)
        session.expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
        self._db.flush()
        access_expires_at = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        return IssuedTokens(
            user_id=session.user_id,
            session_id=session.session_id,
            access_token=self._sign(session, now, access_expires_at),
            access_expires_at=access_expires_at,
            refresh_token=f"{session.session_id}{REFRESH_TOKEN_SEPARATOR}{secret}",
            refresh_expires_at=session.expires_at,
        )

    @staticmethod
    def _sign(session: AuthSession, issued_at: datetime, expires_at: datetime) -> str:
        """An access token for one session."""
        claims = {
            "sub": str(session.user_id),
            "sid": str(session.session_id),
            "type": USER_TOKEN_TYPE,
            "jti": str(uuid.uuid4()),
            "iat": issued_at,
            "exp": expires_at,
        }
        token: str = jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
        return token

    def _delete(self, session: AuthSession) -> None:
        self._db.delete(session)
        self._db.flush()

    def _purge_expired(self) -> None:
        """Drop sessions that went unused past their lifetime, everyone's."""
        self._db.execute(delete(AuthSession).where(AuthSession.expires_at <= _now()))
