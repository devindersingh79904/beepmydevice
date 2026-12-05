"""Authentication endpoints: /auth/*.

Every path that ends sessions -- sign-out, sign-out everywhere, a password
change or reset, account deletion -- commits first and then closes the
sockets those sessions opened, so a reconnect cannot slip in between (SEC-015).
"""

import uuid
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from src.config import settings
from src.database import get_db
from src.middleware.auth_middleware import get_current_principal, get_current_user_id
from src.middleware.rate_limit import client_ip, enforce, limit_by_ip, limiter, require_allowance
from src.routes.websocket import manager
from src.schemas.user import (
    AuthTokenResponse,
    ChangePasswordRequest,
    DeleteAccountRequest,
    ForgotPasswordRequest,
    LogoutRequest,
    NotificationPreferences,
    RefreshRequest,
    ResetPasswordRequest,
    TermsAcceptanceRequest,
    TermsAcceptanceResponse,
    UserLoginRequest,
    UserRegisterRequest,
)
from src.services.auth_service import AuthService, EmailTakenError, TermsNotAcceptedError
from src.services.session_service import IssuedTokens, Principal, TokenExpiredError
from src.utils.email import send_password_reset
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    AUTH_SCHEME,
    AUTHORIZATION_HEADER,
    FORGOT_PASSWORD_EMAIL_LIMIT,
    FORGOT_PASSWORD_IP_LIMIT,
    LOGIN_FAILURE_LIMIT,
    LOGIN_IP_LIMIT,
    MSG_ACCOUNT_DELETED,
    MSG_CURRENT_PASSWORD_INCORRECT,
    MSG_LOGGED_IN,
    MSG_LOGGED_OUT,
    MSG_LOGGED_OUT_EVERYWHERE,
    MSG_PASSWORD_CHANGED,
    MSG_PASSWORD_INCORRECT,
    MSG_PASSWORD_RESET,
    MSG_REGISTERED,
    MSG_RESET_LINK_SENT,
    MSG_SESSION_REFRESHED,
    MSG_TERMS_ACCEPTED,
    REFRESH_IP_LIMIT,
    REGISTER_IP_LIMIT,
    RESET_PASSWORD_IP_LIMIT,
    TERMS_VERSION,
    ErrorCode,
)
from src.utils.logger import get_logger
from src.utils.responses import single_error_response, success_response

logger = get_logger("auth_routes")

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _token_payload(issued: IssuedTokens, terms_version: str | None) -> dict[str, Any]:
    """Build the credentials block returned by register, login and refresh."""
    return AuthTokenResponse(
        user_id=issued.user_id,
        token=issued.access_token,
        expires_at=issued.access_expires_at,
        refresh_token=issued.refresh_token,
        refresh_expires_at=issued.refresh_expires_at,
        terms_version=terms_version,
    ).model_dump(mode="json")


def _normalized(email: str) -> str:
    """The form an address is stored and counted in."""
    return email.strip().lower()


def terms_not_accepted() -> HTTPException:
    """422 VAL_005 on terms_version: the current terms were not accepted."""
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=single_error_response(
            ErrorCode.TERMS_NOT_ACCEPTED,
            status.HTTP_422_UNPROCESSABLE_CONTENT,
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


def _session_error(code: ErrorCode) -> HTTPException:
    """401 with a session code: AUTH_002 (refresh or sign in again) or AUTH_003."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=single_error_response(code, status.HTTP_401_UNAUTHORIZED),
    )


def _user_gone() -> HTTPException:
    """401 AUTH_003 for a valid token whose account no longer exists."""
    return _session_error(ErrorCode.TOKEN_INVALID)


def _wrong_password(field: str, message: str) -> HTTPException:
    """401 AUTH_001 on a password field: a banner, never the end of the session (D4)."""
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=single_error_response(
            ErrorCode.INVALID_CREDENTIALS,
            status.HTTP_401_UNAUTHORIZED,
            field=field,
            message=message,
        ),
    )


async def _commit(db: Session) -> None:
    """Commit now: before closing sockets, or before answering with an error that
    must not roll back an ended session."""
    await run_blocking(db.commit)


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(limit_by_ip(REGISTER_IP_LIMIT))],
)
async def register(
    payload: UserRegisterRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create an account that accepts the current terms, and sign it in.

    A taken address is a VAL_006 field error (BE-019, D4). That tells a caller
    the address has an account; with no email verification yet, that is the
    accepted cost of sign-up (SEC-007), bounded by REGISTER_IP_LIMIT.
    """
    service = AuthService(db)
    try:
        user_id = await run_blocking(
            service.register, payload.email, payload.password, payload.terms_version
        )
    except TermsNotAcceptedError as exc:
        raise terms_not_accepted() from exc
    except EmailTakenError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=single_error_response(
                ErrorCode.EMAIL_ALREADY_REGISTERED, status.HTTP_409_CONFLICT, field="email"
            ),
        ) from exc

    issued = await run_blocking(service.start_session, user_id)
    return success_response(
        _token_payload(issued, TERMS_VERSION),
        message=MSG_REGISTERED,
        status_code=status.HTTP_201_CREATED,
    )


@router.post("/login", dependencies=[Depends(limit_by_ip(LOGIN_IP_LIMIT))])
async def login(
    request: Request,
    payload: UserLoginRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Exchange credentials for an access token and a refresh token.

    Failures back off per account *and* address (LOGIN_FAILURE_LIMIT), so
    guessing slows down while nobody elsewhere can lock the owner out.
    """
    failures_key = f"{_normalized(payload.email)}|{client_ip(request)}"
    require_allowance(LOGIN_FAILURE_LIMIT, failures_key)
    try:
        issued, terms_version = await run_blocking(
            AuthService(db).login, payload.email, payload.password
        )
    except PermissionError as exc:
        limiter.record(LOGIN_FAILURE_LIMIT, failures_key)
        # Unknown email and wrong password look identical, to prevent enumeration.
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=single_error_response(
                ErrorCode.INVALID_CREDENTIALS, status.HTTP_401_UNAUTHORIZED
            ),
        ) from exc

    limiter.clear(LOGIN_FAILURE_LIMIT, failures_key)
    return success_response(_token_payload(issued, terms_version), message=MSG_LOGGED_IN)


@router.post("/refresh", dependencies=[Depends(limit_by_ip(REFRESH_IP_LIMIT))])
async def refresh(
    payload: RefreshRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Trade a refresh token for new access and refresh tokens (FEAT-003).

    The presented refresh token stops working. Presenting it again ends the
    session for whoever holds its successor too (reuse detection); its sockets
    close at the next periodic check. 401 AUTH_002 when the session went
    unused too long, AUTH_003 when it has ended or the token is not valid:
    either way the client signs in again.
    """
    try:
        issued, terms_version = await run_blocking(AuthService(db).refresh, payload.refresh_token)
    except PermissionError as exc:
        # The service may have ended the session; that must outlive this error.
        await _commit(db)
        expired = isinstance(exc, TokenExpiredError)
        raise _session_error(
            ErrorCode.TOKEN_EXPIRED if expired else ErrorCode.TOKEN_INVALID
        ) from exc
    return success_response(_token_payload(issued, terms_version), message=MSG_SESSION_REFRESHED)


@router.post("/logout")
async def logout(
    request: Request,
    payload: LogoutRequest | None = Body(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """End the caller's session; idempotent, so no token is not an error.

    A ``device_id`` in the body names the phone signing out, which then stops
    receiving this account's alerts (REL-015).
    """
    token = _presented_token(request)
    if token is None:
        return success_response({}, message=MSG_LOGGED_OUT)

    device_id = payload.device_id if payload is not None else None
    ended = await run_blocking(AuthService(db).logout, token, device_id)
    if ended is not None:
        await _commit(db)
        await manager.close_sessions({ended.session_id})
    return success_response({}, message=MSG_LOGGED_OUT)


@router.post("/logout-all")
async def logout_all(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """End every session of the caller's account, this one included."""
    await run_blocking(AuthService(db).logout_everywhere, user_id)
    await _commit(db)
    await manager.close_user(user_id)
    return success_response({}, message=MSG_LOGGED_OUT_EVERYWHERE)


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
        raise _wrong_password("password", MSG_PASSWORD_INCORRECT) from exc
    except LookupError as exc:
        raise _user_gone() from exc
    # Its sessions went with it (cascade); its open status sockets end too (PLAY-054).
    await _commit(db)
    await manager.close_user(user_id)
    return success_response({}, message=MSG_ACCOUNT_DELETED)


@router.put("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    principal: Principal = Depends(get_current_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Replace the caller's password, which requires the current one.

    Every other session of the account ends and its sockets close; the
    caller's own session stays signed in.
    """
    service = AuthService(db)
    try:
        await run_blocking(
            service.change_password,
            principal.user_id,
            payload.current_password,
            payload.new_password,
            principal.session_id,
        )
    except PermissionError as exc:
        raise _wrong_password("current_password", MSG_CURRENT_PASSWORD_INCORRECT) from exc
    except LookupError as exc:
        raise _user_gone() from exc

    await _commit(db)
    await manager.close_user(principal.user_id, keep_session=principal.session_id)
    return success_response({}, message=MSG_PASSWORD_CHANGED)


@router.post("/forgot-password", dependencies=[Depends(limit_by_ip(FORGOT_PASSWORD_IP_LIMIT))])
async def forgot_password(
    payload: ForgotPasswordRequest,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Email a single-use reset link; always the same answer, to prevent enumeration.

    The email goes out after the response (SEC-007): an SMTP round trip only
    for addresses with an account would otherwise show in the response time.
    FORGOT_PASSWORD_EMAIL_LIMIT counts every address alike, known or not.
    """
    enforce(FORGOT_PASSWORD_EMAIL_LIMIT, _normalized(payload.email))
    issued = await run_blocking(AuthService(db).begin_password_reset, payload.email)

    if issued is not None:
        recipient, raw_token = issued
        # Committed before the link can arrive anywhere.
        await _commit(db)
        reset_url = f"{settings.PASSWORD_RESET_URL_BASE}?token={raw_token}"
        # A plain function: Starlette runs it in its thread pool, off the event loop.
        background.add_task(send_password_reset, recipient, reset_url)

    return success_response({}, message=MSG_RESET_LINK_SENT)


@router.post("/reset-password", dependencies=[Depends(limit_by_ip(RESET_PASSWORD_IP_LIMIT))])
async def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Consume a reset token, set a new password and end every session of the account."""
    service = AuthService(db)
    try:
        user_id = await run_blocking(service.reset_password, payload.token, payload.new_password)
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

    await _commit(db)
    await manager.close_user(user_id)
    return success_response({}, message=MSG_PASSWORD_RESET)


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
