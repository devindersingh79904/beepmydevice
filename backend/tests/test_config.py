"""Settings: production refuses to boot half-configured (PLAY-012, SEC-005, SEC-017, DEP-006)."""

from typing import Any

import pytest
from pydantic import ValidationError

from src.config import Settings
from src.utils.constants import MIN_SECRET_KEY_BYTES, Environment

STRONG_KEY = "k" * MIN_SECRET_KEY_BYTES


def _settings(**overrides: Any) -> Settings:
    """Build production settings that pass every check, then apply the overrides."""
    values: dict[str, Any] = {
        "DATABASE_URL": "postgresql://user:pass@db:5432/app",
        "SECRET_KEY": STRONG_KEY,
        "ENVIRONMENT": Environment.PRODUCTION.value,
        "FIREBASE_PROJECT_ID": "a-real-project",
        "FIREBASE_PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----",
        "SMTP_HOST": "smtp.mail.test",
        "SMTP_FROM_ADDRESS": "no-reply@mail.test",
        "CORS_ORIGINS": ["https://app.mail.test"],
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


def _refusal(**overrides: Any) -> str:
    """The message production gives for these overrides."""
    with pytest.raises(ValidationError) as caught:
        _settings(**overrides)
    return str(caught.value)


class TestProductionBootChecks:
    """ENVIRONMENT=production refuses to start without what a release needs."""

    def test_a_complete_production_configuration_boots(self) -> None:
        assert _settings().is_production

    def test_environment_defaults_to_production(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.delenv("ENVIRONMENT", raising=False)
        values = {"DATABASE_URL": "postgresql://u:p@db/app", "SECRET_KEY": STRONG_KEY}

        with pytest.raises(ValidationError, match="ENVIRONMENT=production refuses to start"):
            Settings(_env_file=None, **values)  # type: ignore[call-arg]

    def test_development_skips_the_checks(self) -> None:
        settings = _settings(
            ENVIRONMENT="development",
            FIREBASE_PROJECT_ID="",
            SMTP_HOST="",
            SECRET_KEY="short",
            CORS_ORIGINS=["*"],
        )

        assert not settings.is_production

    def test_refuses_without_firebase(self) -> None:
        assert "Firebase is not configured" in _refusal(FIREBASE_PROJECT_ID="your-project-id")

    def test_refuses_without_smtp(self) -> None:
        assert "SMTP is not configured" in _refusal(SMTP_HOST="")

    def test_refuses_a_short_secret_key_without_echoing_it(self) -> None:
        short = "s3cr3t-but-too-short"

        message = _refusal(SECRET_KEY=short)

        assert f"shorter than {MIN_SECRET_KEY_BYTES} bytes" in message
        assert short not in message

    @pytest.mark.parametrize(
        "origin",
        ["*", "http://localhost:3000", "http://127.0.0.1:8081", "http://0.0.0.0:8000"],
    )
    def test_refuses_development_cors_origins(self, origin: str) -> None:
        message = _refusal(CORS_ORIGINS=["https://app.mail.test", origin])

        assert "CORS_ORIGINS" in message
        assert origin in message

    @pytest.mark.parametrize("level", ["DEBUG", "debug"])
    def test_refuses_debug_logging(self, level: str) -> None:
        assert "LOG_LEVEL is DEBUG" in _refusal(LOG_LEVEL=level)

    def test_refuses_sandbox_apns_once_apns_is_configured(self) -> None:
        apns = {"APPLE_TEAM_ID": "TEAM123456", "APPLE_KEY_ID": "KEY1234567"}

        message = _refusal(**apns, APPLE_KEY_PATH="/run/secrets/apns.p8", APPLE_USE_SANDBOX=True)

        assert "APPLE_USE_SANDBOX" in message
        assert _settings(**apns, APPLE_KEY_PATH="/run/secrets/apns.p8", APPLE_USE_SANDBOX=False)

    def test_sandbox_default_is_harmless_while_apns_is_unconfigured(self) -> None:
        assert _settings(APPLE_USE_SANDBOX=True).is_production

    def test_logs_to_stdout_only_by_default(self) -> None:
        """DEP-008: a file inside a container grows unseen and is lost on redeploy."""
        assert _settings().LOG_FILE_PATH == ""

    def test_names_every_problem_at_once(self) -> None:
        message = _refusal(SMTP_HOST="", SECRET_KEY="short")

        assert "SMTP" in message and "SECRET_KEY" in message


class TestEnvironmentValues:
    """PLAY-051: only known environments boot, so a typo cannot skip the checks."""

    @pytest.mark.parametrize("value", ["prod", "staging", "Production ", "PRODUCTION", ""])
    def test_refuses_an_unknown_environment(self, value: str) -> None:
        with pytest.raises(ValidationError, match="ENVIRONMENT"):
            _settings(ENVIRONMENT=value)

    @pytest.mark.parametrize("environment", [Environment.DEVELOPMENT, Environment.TEST])
    def test_development_and_test_are_not_production(self, environment: Environment) -> None:
        assert not _settings(ENVIRONMENT=environment.value).is_production
