"""Request and response contracts for authentication endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from src.utils.constants import (
    DISPLAY_NAME_MAX_LENGTH,
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH,
    PASSWORD_RESET_TOKEN_MAX_LENGTH,
    REFRESH_TOKEN_MAX_LENGTH,
)
from src.utils.validators import blank_to_none


class UserRegisterRequest(BaseModel):
    """Body of POST /auth/register."""

    email: EmailStr
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)
    # Optional here so that missing and stale both answer VAL_005, never VAL_001.
    terms_version: str | None = None


class UserLoginRequest(BaseModel):
    """Body of POST /auth/login."""

    email: EmailStr
    # No minimum: a wrong password answers AUTH_001, never a hint about the rules.
    password: str = Field(max_length=MAX_PASSWORD_LENGTH)


class UserResponse(BaseModel):
    """Public view of an account. Never includes the password hash."""

    model_config = {"from_attributes": True}

    user_id: uuid.UUID
    email: EmailStr
    created_at: datetime


class AuthTokenResponse(BaseModel):
    """Issued credentials returned by register, login and refresh.

    ``token`` is the short-lived access token; ``refresh_token`` renews it once
    at POST /auth/refresh and is then replaced by the one that call returns.
    """

    user_id: uuid.UUID
    token: str
    token_type: str = "Bearer"
    expires_at: datetime
    refresh_token: str
    refresh_expires_at: datetime
    # The terms version this account last accepted; a client re-prompts when it differs.
    terms_version: str | None = None


class RefreshRequest(BaseModel):
    """Body of POST /auth/refresh."""

    refresh_token: str = Field(min_length=1, max_length=REFRESH_TOKEN_MAX_LENGTH)


class TermsAcceptanceRequest(BaseModel):
    """Body of POST /auth/terms."""

    terms_version: str | None = None


class TermsAcceptanceResponse(BaseModel):
    """Result of POST /auth/terms."""

    model_config = {"from_attributes": True}

    terms_version: str
    terms_accepted_at: datetime


class LogoutRequest(BaseModel):
    """Optional body of POST /auth/logout: the phone signing out, so it stops being alerted."""

    device_id: uuid.UUID | None = None


class DeleteAccountRequest(BaseModel):
    """Body of DELETE /auth/account; the password guards against a stolen token."""

    password: str = Field(max_length=MAX_PASSWORD_LENGTH)


class ChangePasswordRequest(BaseModel):
    """Body of PUT /auth/change-password."""

    current_password: str = Field(max_length=MAX_PASSWORD_LENGTH)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)


class ForgotPasswordRequest(BaseModel):
    """Body of POST /auth/forgot-password."""

    email: EmailStr


class ResetPasswordRequest(BaseModel):
    """Body of POST /auth/reset-password."""

    token: str = Field(max_length=PASSWORD_RESET_TOKEN_MAX_LENGTH)
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)


class NotificationPreferences(BaseModel):
    """Notification settings for GET and PUT /auth/preferences; omitted fields are kept."""

    model_config = {"from_attributes": True}

    notifications_enabled: bool | None = None
    sound_enabled: bool | None = None
    vibration_enabled: bool | None = None
    alert_on_silent: bool | None = None


class ProfileUpdateRequest(BaseModel):
    """Body of PATCH /auth/profile."""

    display_name: str | None = Field(default=None, max_length=DISPLAY_NAME_MAX_LENGTH)

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, value: str | None) -> str | None:
        """Trim whitespace and turn an empty string into None."""
        cleaned = blank_to_none(value)
        return cleaned.strip() if cleaned is not None else None


class ProfileResponse(BaseModel):
    """Profile view returned by GET and PATCH /auth/profile."""

    model_config = {"from_attributes": True}

    user_id: uuid.UUID
    email: EmailStr
    display_name: str | None = None
