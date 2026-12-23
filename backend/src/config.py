"""Environment-driven configuration; nothing else should read ``os.environ``."""

import ipaddress
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from src.utils.constants import (
    CORS_FORBIDDEN_HOSTS,
    CORS_WILDCARD,
    ACCESS_TOKEN_EXPIRE_MINUTES as DEFAULT_ACCESS_MINUTES,
    DEBUG_LOG_LEVEL,
    DEFAULT_MIN_APP_VERSION,
    MIN_SECRET_KEY_BYTES,
    REFRESH_TOKEN_EXPIRE_DAYS as DEFAULT_REFRESH_DAYS,
    SEMVER_CORE_PATTERN,
    Environment,
)

BASE_DIR: Path = Path(__file__).resolve().parent.parent

# uvicorn also accepts a unix socket literal in FORWARDED_ALLOW_IPS.
UNIX_SOCKET_PREFIX = "unix:"

# Hosting panels hand out the first; SQLAlchemy 2.0 loads only the second.
POSTGRES_ALIAS_SCHEME = "postgres://"
POSTGRES_SCHEME = "postgresql://"


class Settings(BaseSettings):
    """Validated application settings sourced from the environment / .env file."""

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
        # A validation error otherwise repeats the input it rejected, which for
        # a model-level check is the whole settings dict (DATABASE_URL,
        # SECRET_KEY, FIREBASE_PRIVATE_KEY): straight into the deploy log.
        hide_input_in_errors=True,
    )

    # --- Database ----------------------------------------------------------
    DATABASE_URL: str
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_POOL_TIMEOUT: int = 30
    DB_POOL_RECYCLE: int = 3600
    DB_ECHO: bool = False

    # --- Authentication ----------------------------------------------------
    SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = DEFAULT_ACCESS_MINUTES
    # A session's idle lifetime; every refresh renews it (D5: 7 days).
    REFRESH_TOKEN_EXPIRE_DAYS: int = DEFAULT_REFRESH_DAYS

    # --- Firebase Cloud Messaging (Android) --------------------------------
    FIREBASE_PROJECT_ID: str = ""
    FIREBASE_PRIVATE_KEY_ID: str = ""
    FIREBASE_PRIVATE_KEY: str = ""
    FIREBASE_CLIENT_EMAIL: str = ""

    # --- Apple Push Notification service (iOS) -----------------------------
    APPLE_TEAM_ID: str = ""
    APPLE_KEY_ID: str = ""
    APPLE_KEY_PATH: str = ""
    APPLE_BUNDLE_ID: str = "com.beepmydevice.app"
    APPLE_USE_SANDBOX: bool = True

    # --- Transactional email (password reset) ------------------------------
    # Required in production unless ALLOW_MISSING_SMTP. With no host no reset
    # email is sent (and the link is never logged).
    SMTP_HOST: str = ""
    # Lets production start before a mail provider is chosen. Until SMTP is set,
    # nobody who forgets a password can get back in (DEP-021).
    ALLOW_MISSING_SMTP: bool = False
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USE_TLS: bool = True
    SMTP_FROM_ADDRESS: str = "no-reply@beepmydevice.com"
    SMTP_TIMEOUT_SECONDS: int = 10
    SMTP_LINK_LIFETIME_HINT: str = "an hour"
    # Served by the web dashboard's /reset-password page; there is no app deep link.
    PASSWORD_RESET_URL_BASE: str = "https://app.beepmydevice.com/reset-password"

    # --- Server ------------------------------------------------------------
    SERVER_HOST: str = "0.0.0.0"
    SERVER_PORT: int = 8000
    DEBUG: bool = False
    REDIS_URL: str = ""
    # Defaults to production, the safe side: it refuses to boot half-configured
    # (see production_must_be_complete). Development and test set it explicitly;
    # any value outside Environment refuses to start.
    ENVIRONMENT: Environment = Environment.PRODUCTION

    # --- Logging -----------------------------------------------------------
    LOG_LEVEL: str = "INFO"
    # Empty: stdout only, which containers and platforms collect (DEP-008). A
    # path adds a rotating file beside it.
    LOG_FILE_PATH: str = ""

    # --- CORS --------------------------------------------------------------
    CORS_ORIGINS: list[str] = Field(default_factory=list)

    # --- Clients -----------------------------------------------------------
    # The oldest app version this API still serves (PLAY-045), MAJOR.MINOR.PATCH.
    # Returned by POST /devices/register as min_app_version; an older app asks
    # its user to update. Raise it with a breaking API change.
    MIN_APP_VERSION: str = DEFAULT_MIN_APP_VERSION

    # --- Proxies (R-012, SEC-019) ------------------------------------------
    # Read by uvicorn itself (--proxy-headers): the peers whose X-Forwarded-For
    # it believes, as addresses or CIDRs, comma separated. Declared here only
    # so a value uvicorn would misread, or "*" in production, refuses to boot.
    FORWARDED_ALLOW_IPS: str = "127.0.0.1"

    @field_validator("DATABASE_URL")
    @classmethod
    def database_url_scheme_must_load(cls, value: str) -> str:
        """Accept a panel's ``postgres://`` URL as ``postgresql://`` (DEP-022)."""
        if value.startswith(POSTGRES_ALIAS_SCHEME):
            return POSTGRES_SCHEME + value.removeprefix(POSTGRES_ALIAS_SCHEME)
        return value

    @field_validator("MIN_APP_VERSION")
    @classmethod
    def min_app_version_must_be_semver(cls, value: str) -> str:
        """Refuse anything but MAJOR.MINOR.PATCH, which the apps compare part by part."""
        if not re.fullmatch(SEMVER_CORE_PATTERN, value):
            raise ValueError("MIN_APP_VERSION must be MAJOR.MINOR.PATCH, e.g. 1.2.0")
        return value

    @field_validator("FORWARDED_ALLOW_IPS")
    @classmethod
    def forwarded_allow_ips_must_parse(cls, value: str) -> str:
        """Every entry an address, a network or a unix socket; or the wildcard on its own."""
        entries = [entry.strip() for entry in value.split(",") if entry.strip()]
        if entries == [CORS_WILDCARD]:
            return value
        for entry in entries:
            if entry.startswith(UNIX_SOCKET_PREFIX):
                continue
            try:
                ipaddress.ip_network(entry, strict=False)
            except ValueError as exc:
                raise ValueError(
                    f"FORWARDED_ALLOW_IPS entry {entry!r} is not an address or CIDR"
                ) from exc
        return value

    @field_validator("SECRET_KEY")
    @classmethod
    def secret_key_must_be_changed(cls, value: str) -> str:
        """Refuse to start with the placeholder key from .env.example."""
        if value.startswith("your-super-secret-key"):
            raise ValueError(
                "SECRET_KEY is still the .env.example placeholder. "
                'Generate one: python -c "import secrets; '
                'print(secrets.token_urlsafe(64))"'
            )
        return value

    @model_validator(mode="after")
    def production_must_be_complete(self) -> "Settings":
        """Refuse to boot production unable to push, to send mail securely, or to keep tokens safe.

        The message names every missing piece, never a secret value.
        """
        if not self.is_production:
            return self
        problems = production_problems(self)
        if problems:
            raise ValueError("ENVIRONMENT=production refuses to start: " + "; ".join(problems))
        return self

    @staticmethod
    def _configured(*values: str) -> bool:
        """True only when every value is present and none is a .env.example placeholder.

        Markers match anywhere: the key placeholder is a PEM envelope around YOUR_KEY_HERE.
        """
        markers = ("your-", "your_", "yourkey", "xxxxx", "changeme", "placeholder", "<")
        return all(
            value and not any(marker in value.lower() for marker in markers) for value in values
        )

    @property
    def is_production(self) -> bool:
        """True when running against the production environment."""
        return self.ENVIRONMENT is Environment.PRODUCTION

    @property
    def firebase_enabled(self) -> bool:
        """True when enough Firebase credentials are present to send Android push."""
        return self._configured(self.FIREBASE_PROJECT_ID, self.FIREBASE_PRIVATE_KEY)

    @property
    def smtp_enabled(self) -> bool:
        """True when enough SMTP settings are present to actually send mail."""
        return self._configured(self.SMTP_HOST, self.SMTP_FROM_ADDRESS)

    @property
    def apns_enabled(self) -> bool:
        """True when enough Apple credentials are present to send iOS push."""
        return self._configured(self.APPLE_TEAM_ID, self.APPLE_KEY_ID, self.APPLE_KEY_PATH)


def production_problems(config: Settings) -> list[str]:
    """List what production needs and this configuration lacks; never a secret value."""
    problems = [message for failed, message in _production_checks(config) if failed]
    if CORS_WILDCARD in config.FORWARDED_ALLOW_IPS:
        # Anyone could then name their own address and dodge every per-IP limit.
        problems.append("FORWARDED_ALLOW_IPS is '*'; name the proxy's address or network")
    rejected = list(filter(_is_dev_origin, config.CORS_ORIGINS))
    if rejected:
        problems.append(f"CORS_ORIGINS has origins not allowed in production: {rejected}")
    return problems


def _production_checks(config: Settings) -> tuple[tuple[bool, str], ...]:
    """Each production requirement as (failed, what to fix)."""
    return _service_checks(config) + _hardening_checks(config)


def _service_checks(config: Settings) -> tuple[tuple[bool, str], ...]:
    """Push and mail must be configured, and mail encrypted."""
    return (
        (
            not config.firebase_enabled,
            "Firebase is not configured (FIREBASE_PROJECT_ID, FIREBASE_PRIVATE_KEY)",
        ),
        (
            not config.smtp_enabled and not config.ALLOW_MISSING_SMTP,
            "SMTP is not configured (SMTP_HOST, SMTP_FROM_ADDRESS)",
        ),
        # A reset link is a working credential; it must not cross the wire in clear.
        (not config.SMTP_USE_TLS, "SMTP_USE_TLS is false; reset links would travel unencrypted"),
    )


def _hardening_checks(config: Settings) -> tuple[tuple[bool, str], ...]:
    """A strong key, no debug logging, and production APNs."""
    return (
        (
            len(config.SECRET_KEY.encode("utf-8")) < MIN_SECRET_KEY_BYTES,
            f"SECRET_KEY is shorter than {MIN_SECRET_KEY_BYTES} bytes",
        ),
        (
            config.LOG_LEVEL.upper() == DEBUG_LOG_LEVEL,
            "LOG_LEVEL is DEBUG, which logs request detail; use INFO or higher",
        ),
        # Only once APNs is configured: release iOS builds hold production
        # tokens, which the sandbox rejects, so every iOS alert would fail.
        (
            config.apns_enabled and config.APPLE_USE_SANDBOX,
            "APPLE_USE_SANDBOX is true with APNs configured; set it to false",
        ),
    )


def _is_dev_origin(origin: str) -> bool:
    """True for a wildcard or for an origin on the developer's own machine."""
    if CORS_WILDCARD in origin:
        return True
    return (urlparse(origin).hostname or "").lower() in CORS_FORBIDDEN_HOSTS


@lru_cache
def get_settings() -> Settings:
    """Return the cached settings; tests can call ``get_settings.cache_clear()``."""
    return Settings()  # type: ignore[call-arg]  # populated from the environment


settings: Settings = get_settings()
