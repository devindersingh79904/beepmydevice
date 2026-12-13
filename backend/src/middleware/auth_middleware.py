"""JWT authentication as FastAPI dependencies."""

import uuid
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.services.auth_service import AuthService
from src.services.device_service import DeviceService
from src.services.session_service import Principal, TokenExpiredError, TokenInvalidError
from src.utils.concurrency import run_blocking
from src.utils.constants import AUTH_SCHEME, AUTHORIZATION_HEADER, ErrorCode
from src.utils.logger import get_logger
from src.utils.responses import single_error_response

logger = get_logger("auth_middleware")


def _extract_bearer_token(request: Request) -> str | None:
    """Return the Bearer token from the Authorization header, or None."""
    header = request.headers.get(AUTHORIZATION_HEADER)
    if not header:
        return None

    scheme, _, token = header.partition(" ")
    if scheme.lower() != AUTH_SCHEME.lower() or not token.strip():
        return None
    return token.strip()


def _unauthorized(code: ErrorCode) -> HTTPException:
    """Build a 401 carrying the standard error envelope."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=single_error_response(code, status.HTTP_401_UNAUTHORIZED),
    )


def _forbidden(code: ErrorCode) -> HTTPException:
    """Build a 403 carrying the standard error envelope."""
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=single_error_response(code, status.HTTP_403_FORBIDDEN),
    )


async def get_current_principal(
    request: Request,
    db: Session = Depends(get_db),
) -> Principal:
    """Resolve the authenticated user, and their session, from the Authorization header.

    Raises:
        HTTPException: 401 with AUTH_002 when the access token is expired (the
            client refreshes), or AUTH_003 when it is missing, malformed, or
            its session has ended -- signed out, revoked, or account deleted.
    """
    token = _extract_bearer_token(request)
    if token is None:
        raise _unauthorized(ErrorCode.TOKEN_INVALID)

    service = AuthService(db)
    try:
        return await run_blocking(service.verify_session, token)
    except TokenExpiredError as exc:
        raise _unauthorized(ErrorCode.TOKEN_EXPIRED) from exc
    except TokenInvalidError as exc:
        raise _unauthorized(ErrorCode.TOKEN_INVALID) from exc


async def get_current_user_id(
    request: Request,
    db: Session = Depends(get_db),
) -> uuid.UUID:
    """Resolve the authenticated user; raises as :func:`get_current_principal`."""
    return (await get_current_principal(request, db)).user_id


@dataclass(frozen=True)
class Registrant:
    """Who is registering: a user, or a guest that may have proved which device it is."""

    user_id: uuid.UUID | None
    guest_device_id: uuid.UUID | None = None


async def get_registrant(
    request: Request,
    db: Session = Depends(get_db),
) -> Registrant:
    """Resolve the caller of device registration.

    No token: new guest. Device token: returning guest. Anything else must be a
    valid user token, so a stale session never downgrades a device to a guest.

    Raises:
        HTTPException: 401 with AUTH_002 or AUTH_003 when a user token is
            present but not valid.
    """
    token = _extract_bearer_token(request)
    if token is None:
        return Registrant(user_id=None)
    try:
        return Registrant(user_id=None, guest_device_id=DeviceService.verify_device_token(token))
    except PermissionError:
        pass
    return Registrant(user_id=await get_current_user_id(request, db))


async def require_device_access(
    device_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
) -> None:
    """Authorise the owning user's JWT or this device's own device token.

    A device token is scoped to one device, so a guest cannot act for another.

    Raises:
        HTTPException: 401 with AUTH_003 when neither credential is present or
            valid, or 403 with AUTH_004 when the credential is valid but
            belongs to a different device.
    """
    token = _extract_bearer_token(request)
    if token is None:
        raise _unauthorized(ErrorCode.TOKEN_INVALID)

    # Narrower credential first.
    if _authorize_device_token(token, device_id):
        return
    await _authorize_owning_user(token, device_id, db)


def _authorize_device_token(token: str, device_id: uuid.UUID) -> bool:
    """Return True if a device token authorises this device; False if not a device token.

    Raises:
        HTTPException: 401 when the device token has expired, or 403 when it is
            valid but scoped to a different device.
    """
    try:
        scoped_device_id = DeviceService.verify_device_token(token)
    except TokenExpiredError as exc:
        raise _unauthorized(ErrorCode.TOKEN_EXPIRED) from exc
    except TokenInvalidError:
        return False

    if scoped_device_id != device_id:
        logger.warning(f"Device token for {scoped_device_id} tried to act on {device_id}")
        raise _forbidden(ErrorCode.UNAUTHORIZED)
    return True


async def _authorize_owning_user(token: str, device_id: uuid.UUID, db: Session) -> None:
    """Authorise the device's owner by their user token.

    Raises:
        HTTPException: 401 when the token is invalid or expired, 403 when the
            user does not own this device.
    """
    try:
        user_id = await run_blocking(AuthService(db).verify_token, token)
    except TokenExpiredError as exc:
        raise _unauthorized(ErrorCode.TOKEN_EXPIRED) from exc
    except TokenInvalidError as exc:
        raise _unauthorized(ErrorCode.TOKEN_INVALID) from exc

    try:
        device = await run_blocking(DeviceService(db).get_device, device_id)
    except LookupError as exc:
        # 403, not 404, so device IDs cannot be probed.
        raise _forbidden(ErrorCode.UNAUTHORIZED) from exc

    if device.user_id != user_id:
        logger.warning(f"User {user_id} tried to act on device {device_id} they do not own")
        raise _forbidden(ErrorCode.UNAUTHORIZED)


@dataclass(frozen=True)
class DeviceCaller:
    """Who speaks for a device: a guest by its device token, or a signed-in user."""

    user_id: uuid.UUID | None = None
    token_device_id: uuid.UUID | None = None


async def get_device_caller(
    request: Request,
    db: Session = Depends(get_db),
) -> DeviceCaller:
    """Resolve a device token (guest) or a user token; whether it speaks for a
    given device is the service's question.

    Raises:
        HTTPException: 401 with AUTH_002 when the token has expired, or
            AUTH_003 when it is missing, malformed, or its session has ended.
    """
    token = _extract_bearer_token(request)
    if token is None:
        raise _unauthorized(ErrorCode.TOKEN_INVALID)
    try:
        return DeviceCaller(token_device_id=DeviceService.verify_device_token(token))
    except TokenExpiredError as exc:
        raise _unauthorized(ErrorCode.TOKEN_EXPIRED) from exc
    except TokenInvalidError:
        pass  # Not a device token; a user token, or nothing valid.
    return DeviceCaller(user_id=await get_current_user_id(request, db))


async def get_sending_user_id(
    request: Request,
    db: Session = Depends(get_db),
) -> uuid.UUID:
    """Resolve the user permitted to send alerts.

    A device token gets ALERT_005, not an AUTH_* code, so the app explains
    rather than logging out.

    Raises:
        HTTPException: 403 with ALERT_005 when a device token is presented,
            otherwise whatever :func:`get_current_user_id` raises.
    """
    token = _extract_bearer_token(request)
    if token is not None:
        try:
            DeviceService.verify_device_token(token)
        except PermissionError:
            pass  # Not a device token; fall through to normal user auth.
        else:
            logger.warning("Guest device token attempted to send an alert")
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=single_error_response(
                    ErrorCode.GUEST_CANNOT_SEND, status.HTTP_403_FORBIDDEN
                ),
            )

    return await get_current_user_id(request, db)
