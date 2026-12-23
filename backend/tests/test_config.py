"""Settings: production refuses to boot half-configured (PLAY-012, SEC-005, SEC-017, DEP-006)."""

import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from src.config import Settings
from src.utils.constants import DEFAULT_MIN_APP_VERSION, MIN_SECRET_KEY_BYTES, Environment

STRONG_KEY = "k" * MIN_SECRET_KEY_BYTES
BACKEND_DIR = Path(__file__).resolve().parent.parent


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


class TestDatabaseUrl:
    """DEP-022: a hosting panel's URL works exactly as pasted."""

    def test_the_postgres_alias_becomes_a_loadable_scheme(self) -> None:
        url = _settings(DATABASE_URL="postgres://u:p@db:5433/app?sslmode=disable").DATABASE_URL

        assert url == "postgresql://u:p@db:5433/app?sslmode=disable"

    @pytest.mark.parametrize(
        "url", ["postgresql://u:postgres://@db/app", "postgresql+psycopg2://u:p@db/app"]
    )
    def test_any_other_url_is_unchanged(self, url: str) -> None:
        assert _settings(DATABASE_URL=url).DATABASE_URL == url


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

    def test_missing_smtp_can_be_allowed_on_its_own(self) -> None:
        """DEP-021: the switch excuses the missing host and nothing else."""
        assert not _settings(SMTP_HOST="", ALLOW_MISSING_SMTP=True).smtp_enabled
        assert "SMTP_USE_TLS is false" in _refusal(ALLOW_MISSING_SMTP=True, SMTP_USE_TLS=False)
        assert "Firebase" in _refusal(ALLOW_MISSING_SMTP=True, FIREBASE_PROJECT_ID="")

    def test_refuses_smtp_without_tls(self) -> None:
        """R-004: a reset link sent in clear text is a working credential on the wire."""
        assert "SMTP_USE_TLS is false" in _refusal(SMTP_USE_TLS=False)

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


SECRETS = {
    "DATABASE_URL": "postgresql://app:DBPW-LEAK@db:5432/app",
    "SECRET_KEY": "SECRET-KEY-LEAK-" + "k" * MIN_SECRET_KEY_BYTES,
    "FIREBASE_PRIVATE_KEY": "-----BEGIN PRIVATE KEY-----FBKEY-LEAK-----END PRIVATE KEY-----",
    "SMTP_PASSWORD": "SMTPPW-LEAK",
}
LEAK_MARKERS = ("DBPW-LEAK", "SECRET-KEY-LEAK", "FBKEY-LEAK", "SMTPPW-LEAK")


class TestErrorsKeepSecretsOut:
    """DEP-020: a refusal names the problems and never repeats the input it rejected."""

    def test_production_refusal_omits_every_input_value(self) -> None:
        # SMTP_PASSWORD last and DATABASE_URL first: the ends pydantic would show.
        message = _refusal(
            DATABASE_URL=SECRETS["DATABASE_URL"],
            SMTP_HOST="",
            **{key: value for key, value in SECRETS.items() if key != "DATABASE_URL"},
            CORS_ORIGINS=["http://localhost:3000"],
        )

        assert "SMTP is not configured" in message
        assert "CORS_ORIGINS has origins not allowed in production" in message
        assert "input_value" not in message
        assert not [marker for marker in LEAK_MARKERS if marker in message]

    def test_field_refusal_omits_the_rejected_value(self) -> None:
        placeholder = "your-super-secret-key-SECRET-KEY-LEAK"

        message = _refusal(SECRET_KEY=placeholder)

        assert ".env.example placeholder" in message
        assert "SECRET-KEY-LEAK" not in message


class TestCheckConfigEntryPoint:
    """``python -m src.check_config``: the entrypoint's one-shot check, no database."""

    @staticmethod
    def _run(**overrides: str) -> subprocess.CompletedProcess[str]:
        env = {**os.environ, **_valid_env(), **overrides}
        return subprocess.run(
            [sys.executable, "-m", "src.check_config"],
            cwd=BACKEND_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

    def test_invalid_production_settings_exit_1_with_one_clean_line(self) -> None:
        result = self._run(SMTP_HOST="")

        assert result.returncode == 1
        assert result.stderr.strip().splitlines() == [
            "Value error, ENVIRONMENT=production refuses to start: "
            "SMTP is not configured (SMTP_HOST, SMTP_FROM_ADDRESS)"
        ]
        assert not [marker for marker in LEAK_MARKERS if marker in result.stderr + result.stdout]

    def test_field_errors_name_the_field(self) -> None:
        result = self._run(DB_POOL_SIZE="not-a-number")

        assert result.returncode == 1
        assert result.stderr.startswith("DB_POOL_SIZE: ")
        assert "Traceback" not in result.stderr

    def test_valid_settings_exit_0_silently(self) -> None:
        result = self._run()

        assert (result.returncode, result.stdout, result.stderr) == (0, "", "")


def _valid_env() -> dict[str, str]:
    """A complete production environment, carrying the leak markers as its secrets."""
    return {
        **SECRETS,
        "ENVIRONMENT": Environment.PRODUCTION.value,
        "FIREBASE_PROJECT_ID": "a-real-project",
        "SMTP_HOST": "smtp.mail.test",
        "SMTP_FROM_ADDRESS": "no-reply@mail.test",
        "CORS_ORIGINS": '["https://app.mail.test"]',
        "LOG_LEVEL": "INFO",
        "APPLE_TEAM_ID": "",
    }


class TestMinAppVersion:
    """PLAY-045: the oldest app version served is a MAJOR.MINOR.PATCH string."""

    def test_defaults_to_the_first_release(self) -> None:
        assert _settings().MIN_APP_VERSION == DEFAULT_MIN_APP_VERSION

    @pytest.mark.parametrize("version", ["1.0.0", "2.13.0", "10.0.1"])
    def test_accepts_semver(self, version: str) -> None:
        assert _settings(MIN_APP_VERSION=version).MIN_APP_VERSION == version

    @pytest.mark.parametrize("version", ["1.0", "v1.0.0", "1.0.0-beta", "01.0.0", "", "1.0.0\n"])
    def test_refuses_anything_else(self, version: str) -> None:
        assert "MIN_APP_VERSION" in _refusal(MIN_APP_VERSION=version)


class TestForwardedAllowIps:
    """R-012: whose X-Forwarded-For uvicorn believes; a typo or '*' must not boot production."""

    @pytest.mark.parametrize(
        "value", ["127.0.0.1", "172.28.0.0/24, 10.10.0.0/16", "fd00::/8", "unix:/tmp/a.sock"]
    )
    def test_accepts_addresses_and_networks(self, value: str) -> None:
        assert _settings(FORWARDED_ALLOW_IPS=value).FORWARDED_ALLOW_IPS == value

    @pytest.mark.parametrize("value", ["172.28.0.0/33", "proxy.internal", "10.0.0.1,*"])
    def test_refuses_what_is_not_an_address(self, value: str) -> None:
        assert "FORWARDED_ALLOW_IPS" in _refusal(FORWARDED_ALLOW_IPS=value)

    def test_production_refuses_the_wildcard(self) -> None:
        assert "FORWARDED_ALLOW_IPS is '*'" in _refusal(FORWARDED_ALLOW_IPS="*")

    def test_development_allows_the_wildcard(self) -> None:
        assert _settings(ENVIRONMENT="development", FORWARDED_ALLOW_IPS="*")
