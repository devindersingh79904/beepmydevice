"""Guest device tokens: a credential that authorises one device's own heartbeat only.

The ``device`` type claim is what keeps a guest from listing devices or sending
alerts: every other endpoint demands a ``user`` token.
"""

import uuid
from datetime import datetime, timedelta, timezone

import jwt

from src.config import settings
from src.services.session_service import TokenExpiredError, TokenInvalidError
from src.utils.constants import DEVICE_TOKEN_TYPE, GUEST_TOKEN_EXPIRE_DAYS


def create_device_token(device_id: uuid.UUID) -> str:
    """Sign a token authorising only this device's own heartbeat."""
    issued_at = datetime.now(timezone.utc)
    claims = {
        "sub": str(device_id),
        "type": DEVICE_TOKEN_TYPE,
        "iat": issued_at,
        "exp": issued_at + timedelta(days=GUEST_TOKEN_EXPIRE_DAYS),
    }
    token: str = jwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return token


def verify_device_token(token: str) -> uuid.UUID:
    """Decode a device token and return the device it is scoped to.

    Raises:
        TokenExpiredError: If it has expired.
        TokenInvalidError: If it is malformed or is not a device token.
    """
    try:
        claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as exc:
        raise TokenExpiredError("Device token has expired") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenInvalidError("Invalid device token") from exc
    if claims.get("type") != DEVICE_TOKEN_TYPE:
        raise TokenInvalidError("Token is not a device token")
    try:
        return uuid.UUID(claims.get("sub", ""))
    except ValueError as exc:
        raise TokenInvalidError("Token subject is not a device ID") from exc
