"""Authentication endpoints: /auth/*.

Every path that ends sessions -- sign-out, sign-out everywhere, a password
change or reset, account deletion -- commits first and then closes the
sockets those sessions opened, so a reconnect cannot slip in between (SEC-015).
"""

import uuid
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from src.config import settings
from src.database import get_db
from src.middleware.auth_middleware import (
    extract_bearer_token,
    get_current_principal,
    get_current_user_id,
)
from src.middleware.rate_limit import client_ip, enforce, limit_by_ip, limiter, require_allowance
from src.utils.errors import api_error
from src.routes.websocket import manager
from src.schemas.user import (
    AuthTokenResponse,
    ChangePasswordRequest,
    DeleteAccountRequest,
    ForgotPasswordRequest,
    LogoutRequest,
    NotificationPreferences,
    ProfileResponse,
    ProfileUpdateRequest,
    RefreshRequest,
    ResetPasswordRequest,
    TermsAcceptanceRequest,
    TermsAcceptanceResponse,
    UserLoginRequest,
    UserRegisterRequest,
)
from src.services.auth_service import (
    EmailTakenError,
    TermsNotAcceptedError,
    get_profile as fetch_profile,
    update_profile as save_profile,
)
from src.services.factories import auth_service, password_service
from src.services.session_service import IssuedTokens, Principal, TokenExpiredError
from src.utils.email import send_password_reset
from src.utils.concurrency import detached_work, run_blocking
from src.utils.constants import (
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
    MSG_PREFERENCES_RETRIEVED,
    MSG_PREFERENCES_UPDATED,
    MSG_PROFILE_RETRIEVED,
    MSG_PROFILE_UPDATED,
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
from src.utils.responses import success_response
from src.utils.validators import normalize_email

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


def terms_not_accepted() -> HTTPException:
    """422 VAL_005 on terms_version: the current terms were not accepted."""
    return api_error(
        ErrorCode.TERMS_NOT_ACCEPTED,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        field="terms_version",
    )


def _session_error(code: ErrorCode) -> HTTPException:
    """401 with a session code: AUTH_002 (refresh or sign in again) or AUTH_003."""
    return api_error(code, status.HTTP_401_UNAUTHORIZED)


def _user_gone() -> HTTPException:
    """401 AUTH_003 for a valid token whose account no longer exists."""
    return _session_error(ErrorCode.TOKEN_INVALID)


def _wrong_password(field: str, message: str) -> HTTPException:
    """401 AUTH_001 on a password field: a banner, never the end of the session (D4)."""
    return api_error(
        ErrorCode.INVALID_CREDENTIALS, status.HTTP_401_UNAUTHORIZED, field=field, message=message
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Create an account that accepts the current terms, and sign it in.

    A taken address is a VAL_006 field error (BE-019, D4). That tells a caller
    the address has an account; with no email verification yet, that is the
    accepted cost of sign-up (SEC-007), bounded by REGISTER_IP_LIMIT.
    """
    service = auth_service(db)
    try:
        user_id = await run_blocking(
            service.register, payload.email, payload.password, payload.terms_version
        )
    except TermsNotAcceptedError as exc:
        raise terms_not_accepted() from exc
    except EmailTakenError as exc:
        raise api_error(
            ErrorCode.EMAIL_ALREADY_REGISTERED, status.HTTP_409_CONFLICT, field="email"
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Exchange credentials for an access token and a refresh token.

    Failures back off per account *and* address (LOGIN_FAILURE_LIMIT), so
    guessing slows down while nobody elsewhere can lock the owner out.
    """
    failures_key = f"{normalize_email(payload.email)}|{client_ip(request)}"
    require_allowance(LOGIN_FAILURE_LIMIT, failures_key)
    try:
        issued, terms_version = await run_blocking(
            auth_service(db).login, payload.email, payload.password
        )
    except PermissionError as exc:
        limiter.record(LOGIN_FAILURE_LIMIT, failures_key)
        # Unknown email and wrong password look identical, to prevent enumeration.
        raise api_error(ErrorCode.INVALID_CREDENTIALS, status.HTTP_401_UNAUTHORIZED) from exc

    limiter.clear(LOGIN_FAILURE_LIMIT, failures_key)
    return success_response(_token_payload(issued, terms_version), message=MSG_LOGGED_IN)


@router.post("/refresh", dependencies=[Depends(limit_by_ip(REFRESH_IP_LIMIT))])
async def refresh(
    payload: RefreshRequest,
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Trade a refresh token for new access and refresh tokens (FEAT-003).

    The presented refresh token stops working. Presenting it again within
    REFRESH_REUSE_GRACE_SECONDS returns the same new pair (a retry after a
    lost response); any later reuse ends the session for whoever holds its
    successor too (reuse detection), and its sockets close at the next
    periodic check. 401 AUTH_002 when the session went unused too long,
    AUTH_003 when it has ended or the token is not valid: either way the
    client signs in again.
    """
    try:
        issued, terms_version = await run_blocking(auth_service(db).refresh, payload.refresh_token)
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """End the caller's session; idempotent, so no token is not an error.

    A ``device_id`` in the body names the phone signing out, which then stops
    receiving this account's alerts (REL-015).
    """
    token = extract_bearer_token(request)
    if token is None:
        return success_response({}, message=MSG_LOGGED_OUT)

    device_id = payload.device_id if payload is not None else None
    ended = await run_blocking(auth_service(db).logout, token, device_id)
    if ended is not None:
        await _commit(db)
        await manager.close_sessions({ended.session_id})
    return success_response({}, message=MSG_LOGGED_OUT)


@router.post("/logout-all")
async def logout_all(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """End every session of the caller's account, this one included."""
    await run_blocking(auth_service(db).logout_everywhere, user_id)
    await _commit(db)
    await manager.close_user(user_id)
    return success_response({}, message=MSG_LOGGED_OUT_EVERYWHERE)


@router.post("/terms")
async def accept_terms(
    payload: TermsAcceptanceRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Record that the caller accepted the current Terms of Service and Privacy Policy."""
    try:
        user = await run_blocking(auth_service(db).accept_terms, user_id, payload.terms_version)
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Delete the caller's account and all its data; every token of it stops working."""
    try:
        await run_blocking(auth_service(db).delete_account, user_id, payload.password)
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Replace the caller's password, which requires the current one.

    Every other session of the account ends and its sockets close; the
    caller's own session stays signed in.
    """
    try:
        await run_blocking(
            password_service(db).change_password,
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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Email a single-use reset link; always the same answer, to prevent enumeration.

    Known and unknown addresses cost the same (SEC-007): the same statements
    and a commit either way, the commit not waiting on a WAL flush for either
    (``synchronous_commit`` off for this transaction), and the email is a
    detached job (``detached_work``) that neither this response nor the next
    request on the connection waits for. FORGOT_PASSWORD_EMAIL_LIMIT counts
    every address alike, known or not.
    """
    enforce(FORGOT_PASSWORD_EMAIL_LIMIT, normalize_email(payload.email))
    issued = await run_blocking(password_service(db).begin_password_reset, payload.email)
    # Committed before the link can arrive anywhere; for an unknown address too.
    await _commit(db)
    if issued is not None:
        recipient, raw_token = issued
        reset_url = f"{settings.PASSWORD_RESET_URL_BASE}?token={raw_token}"
        detached_work.start("password-reset-email", send_password_reset, recipient, reset_url)
    return success_response({}, message=MSG_RESET_LINK_SENT)


@router.post("/reset-password", dependencies=[Depends(limit_by_ip(RESET_PASSWORD_IP_LIMIT))])
async def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Consume a reset token, set a new password and end every session of the account."""
    try:
        user_id = await run_blocking(
            password_service(db).reset_password, payload.token, payload.new_password
        )
    except PermissionError as exc:
        # The service's message says which: not valid, or expired (MSG_RESET_LINK_*).
        raise api_error(
            ErrorCode.TOKEN_INVALID, status.HTTP_400_BAD_REQUEST, field="token", message=str(exc)
        ) from exc

    await _commit(db)
    await manager.close_user(user_id)
    return success_response({}, message=MSG_PASSWORD_RESET)


@router.get("/preferences")
async def get_preferences(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Return the caller's notification preferences."""
    user = await run_blocking(auth_service(db).get_preferences, user_id)
    return success_response(
        NotificationPreferences.model_validate(user).model_dump(mode="json"),
        message=MSG_PREFERENCES_RETRIEVED,
    )


@router.put("/preferences")
async def update_preferences(
    payload: NotificationPreferences,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Update only the notification preferences present in the body."""
    user = await run_blocking(
        auth_service(db).update_preferences,
        user_id,
        payload.notifications_enabled,
        payload.sound_enabled,
        payload.vibration_enabled,
        payload.alert_on_silent,
    )
    return success_response(
        NotificationPreferences.model_validate(user).model_dump(mode="json"),
        message=MSG_PREFERENCES_UPDATED,
    )


@router.get("/profile")
async def get_profile(
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Return the caller's profile."""
    user = await run_blocking(fetch_profile, db, user_id)
    return success_response(
        ProfileResponse.model_validate(user).model_dump(mode="json"),
        message=MSG_PROFILE_RETRIEVED,
    )


@router.patch("/profile")
async def update_profile(
    payload: ProfileUpdateRequest,
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Update the caller's display name."""
    user = await run_blocking(save_profile, db, user_id, payload.display_name)
    return success_response(
        ProfileResponse.model_validate(user).model_dump(mode="json"),
        message=MSG_PROFILE_UPDATED,
    )
