"""Authentication endpoints: /auth/*."""

import uuid
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from src.config import settings
from src.database import get_db
from src.middleware.auth_middleware import get_current_user_id
from src.routes.websocket import manager
from src.schemas.user import (
    AuthTokenResponse,
    ChangePasswordRequest,
    DeleteAccountRequest,
    ForgotPasswordRequest,
    LogoutRequest,
    NotificationPreferences,
    ResetPasswordRequest,
    TermsAcceptanceRequest,
    TermsAcceptanceResponse,
    UserLoginRequest,
    UserRegisterRequest,
)
from src.services.auth_service import AuthService, TermsNotAcceptedError
from src.utils.email import send_password_reset
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    AUTH_SCHEME,
    AUTHORIZATION_HEADER,
    MSG_ACCOUNT_DELETED,
    MSG_LOGGED_OUT,
    MSG_PASSWORD_INCORRECT,
    MSG_TERMS_ACCEPTED,
    TERMS_VERSION,
    ErrorCode,
)
from src.utils.logger import get_logger
from src.utils.responses import single_error_response, success_response

logger = get_logger("auth_routes")

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _token_payload(
    service: AuthService, user_id: Any, token: str, terms_version: str | None
) -> dict[str, Any]:
    """Build the credentials block returned by register and login."""
    return AuthTokenResponse(
        user_id=user_id,
        token=token,
        expires_at=service.token_expires_at(),
        terms_version=terms_version,
    ).model_dump(mode="json")


def terms_not_accepted() -> HTTPException:
    """422 VAL_005 on terms_version: the current terms were not accepted."""
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail=single_error_response(
            ErrorCode.TERMS_NOT_ACCEPTED,
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            field="terms_version",
        ),
    )


def _presented_token(request: Request) -> str | None:
    """Return the bearer token on the request, or None."""
    header = request.headers.get(AUTHORIZATION_HEADER, "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() == AUTH_SCHEME.lower() and token.strip():
        return token.strip()
    return None


def _user_gone() -> HTTPException:
    """401 AUTH_003 for a valid token whose account no longer exists."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=single_error_response(ErrorCode.TOKEN_INVALID, status.HTTP_401_UNAUTHORIZED),
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    payload: UserRegisterRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create an account that accepts the current terms, and return a token."""
    service = AuthService(db)
    try:
        user_id = await run_blocking(
            service.register, payload.email, payload.password, payload.terms_version
        )
    except TermsNotAcceptedError as exc:
        raise terms_not_accepted() from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=single_error_response(
                ErrorCode.INVALID_CREDENTIALS,
                status.HTTP_409_CONFLICT,
                field="email",
                message="That email address is already registered",
            ),
        ) from exc

    token = await run_blocking(service.create_token, user_id)
    return success_response(
        _token_payload(service, user_id, token, TERMS_VERSION),
        message="Registration successful",
        status_code=status.HTTP_201_CREATED,
    )


@router.post("/login")
async def login(
    payload: UserLoginRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Exchange credentials for a JWT."""
    service = AuthService(db)
    try:
        token = await run_blocking(service.login, payload.email, payload.password)
    except PermissionError as exc:
        # Unknown email and wrong password look identical, to prevent enumeration.
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=single_error_response(
                ErrorCode.INVALID_CREDENTIALS, status.HTTP_401_UNAUTHORIZED
            ),
        ) from exc

    user_id = await run_blocking(service.verify_token, token)
    terms_version = await run_blocking(service.accepted_terms_version, user_id)
    return success_response(
        _token_payload(service, user_id, token, terms_version),
        message="Login successful",
    )


@router.post("/logout")
async def logout(
    request: Request,
    payload: LogoutRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Invalidate the caller token; idempotent, so no token is not an error.

    A ``device_id`` in the body names the phone signing out, which then stops
    receiving this account's alerts (REL-015).
    """
    token = _presented_token(request)
    if token is not None:
        device_id = payload.device_id if payload is not None else None
        await run_blocking(AuthService(db).logout, token, device_id)

    return success_response({}, message=MSG_LOGGED_OUT)


@router.post("/terms")
async def accept_terms(
    payload: TermsAcceptanceRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record that the caller accepted the current Terms of Service and Privacy Policy."""
    try:
        user = await run_blocking(AuthService(db).accept_terms, user_id, payload.terms_version)
    except TermsNotAcceptedError as exc:
        raise terms_not_accepted() from exc
    except LookupError as exc:
        raise _user_gone() from exc

    return success_response(
        TermsAcceptanceResponse.model_validate(user).model_dump(mode="json"),
        message=MSG_TERMS_ACCEPTED,
    )


@router.delete("/account")
async def delete_account(
    payload: DeleteAccountRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Delete the caller's account and all its data; every token of it stops working."""
    service = AuthService(db)
    try:
        await run_blocking(service.delete_account, user_id, payload.password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=single_error_response(
                ErrorCode.INVALID_CREDENTIALS,
                status.HTTP_401_UNAUTHORIZED,
                field="password",
                message=MSG_PASSWORD_INCORRECT,
            ),
        ) from exc
    except LookupError as exc:
        raise _user_gone() from exc
    # Its other sessions' tokens already fail; its open status sockets end too (PLAY-054).
    await manager.close_user(user_id)
    return success_response({}, message=MSG_ACCOUNT_DELETED)


@router.put("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Replace the caller's password, which requires the current one."""
    service = AuthService(db)
    try:
        await run_blocking(
            service.change_password,
            user_id,
            payload.current_password,
            payload.new_password,
        )
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=single_error_response(
                ErrorCode.INVALID_CREDENTIALS,
                status.HTTP_401_UNAUTHORIZED,
                field="current_password",
                message="Current password is incorrect",
            ),
        ) from exc
    except LookupError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=single_error_response(ErrorCode.TOKEN_INVALID, status.HTTP_401_UNAUTHORIZED),
        ) from exc

    return success_response({}, message="Password changed")


@router.post("/forgot-password")
async def forgot_password(
    payload: ForgotPasswordRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Email a single-use reset link; always succeeds, to prevent enumeration."""
    service = AuthService(db)
    issued = await run_blocking(service.begin_password_reset, payload.email)

    if issued is not None:
        recipient, raw_token = issued
        reset_url = f"{settings.PASSWORD_RESET_URL_BASE}?token={raw_token}"
        await run_blocking(send_password_reset, recipient, reset_url)

    return success_response(
        {}, message="If that address has an account, a reset link is on its way"
    )


@router.post("/reset-password")
async def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Consume a reset token and set a new password."""
    service = AuthService(db)
    try:
        await run_blocking(service.reset_password, payload.token, payload.new_password)
    except PermissionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=single_error_response(
                ErrorCode.TOKEN_INVALID,
                status.HTTP_400_BAD_REQUEST,
                field="token",
                message=str(exc),
            ),
        ) from exc

    return success_response({}, message="Password reset")


@router.get("/preferences")
async def get_preferences(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return the caller's notification preferences."""
    user = await run_blocking(AuthService(db).get_preferences, user_id)
    return success_response(
        NotificationPreferences.model_validate(user).model_dump(mode="json"),
        message="Preferences retrieved",
    )


@router.put("/preferences")
async def update_preferences(
    payload: NotificationPreferences,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update only the notification preferences present in the body."""
    user = await run_blocking(
        AuthService(db).update_preferences,
        user_id,
        payload.notifications_enabled,
        payload.sound_enabled,
        payload.vibration_enabled,
        payload.alert_on_silent,
    )
    return success_response(
        NotificationPreferences.model_validate(user).model_dump(mode="json"),
        message="Preferences updated",
    )
