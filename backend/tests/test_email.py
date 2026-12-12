"""The password reset email verifies the SMTP server's certificate (R-004)."""

import ssl
from unittest.mock import MagicMock

import pytest

from src.utils import email as email_module


@pytest.fixture
def smtp(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    """Configure SMTP with TLS and replace smtplib.SMTP with a mock."""
    for name, value in {
        "SMTP_HOST": "smtp.mail.test",
        "SMTP_FROM_ADDRESS": "no-reply@mail.test",
        "SMTP_USE_TLS": True,
        "SMTP_USERNAME": "",
    }.items():
        monkeypatch.setattr(email_module.settings, name, value)
    factory = MagicMock()
    monkeypatch.setattr(email_module.smtplib, "SMTP", factory)
    return factory


class TestStartTls:
    """STARTTLS without a context checks neither the certificate nor the host name."""

    def test_starttls_verifies_certificate_and_hostname(self, smtp: MagicMock) -> None:
        assert email_module.send_password_reset("a@example.com", "https://x.test/r?t=1")

        server = smtp.return_value.__enter__.return_value
        server.starttls.assert_called_once()
        context = server.starttls.call_args.kwargs.get("context")
        assert isinstance(context, ssl.SSLContext)
        assert context.check_hostname is True
        assert context.verify_mode == ssl.CERT_REQUIRED
        server.send_message.assert_called_once()
