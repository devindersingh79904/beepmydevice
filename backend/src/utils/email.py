"""Password reset email; with no SMTP configured nothing is sent and the link is never logged."""

import smtplib
import ssl
from email.message import EmailMessage

from src.config import settings
from src.utils.logger import get_logger, log_exception

logger = get_logger("email")


RESET_EMAIL_SUBJECT = "Reset your BeepMyDevice password"
# {reset_url} carries the single-use token; {lifetime} is SMTP_LINK_LIFETIME_HINT.
RESET_EMAIL_BODY = (
    "Someone asked to reset the password for this BeepMyDevice account.\n\n"
    "{reset_url}\n\n"
    "The link stops working in {lifetime}. "
    "If this wasn't you, nothing has changed and you can ignore this email."
)


def send_password_reset(recipient: str, reset_url: str) -> bool:
    """Email a password reset link.

    Args:
        recipient: Address to send to.
        reset_url: One-time link, already carrying the reset token.

    Returns:
        True if the message was handed to an SMTP server. False when SMTP is
        not configured or the send failed.
    """
    if not settings.smtp_enabled:
        # Never the link: it carries a working reset token, and logs outlive it.
        logger.warning("SMTP is not configured; a password reset email could not be sent")
        return False
    try:
        _deliver(_reset_message(recipient, reset_url))
    except Exception:  # pylint: disable=broad-exception-caught
        # Degrade to "not sent", never a 500: the caller must respond identically either way.
        # Never the address: logs outlive accounts (SEC-006).
        log_exception(logger, "Could not send the password reset email")
        return False
    logger.info("Password reset email sent")
    return True


def _reset_message(recipient: str, reset_url: str) -> EmailMessage:
    """The reset email, from the configured sender."""
    message = EmailMessage()
    message["Subject"] = RESET_EMAIL_SUBJECT
    message["From"] = settings.SMTP_FROM_ADDRESS
    message["To"] = recipient
    message.set_content(
        RESET_EMAIL_BODY.format(reset_url=reset_url, lifetime=settings.SMTP_LINK_LIFETIME_HINT)
    )
    return message


def _deliver(message: EmailMessage) -> None:
    """Hand one message to the SMTP server, over verified TLS when configured."""
    with smtplib.SMTP(
        settings.SMTP_HOST, settings.SMTP_PORT, timeout=settings.SMTP_TIMEOUT_SECONDS
    ) as server:
        if settings.SMTP_USE_TLS:
            # Without a context STARTTLS checks neither the certificate nor
            # the host name, so anyone on the path could read the link (R-004).
            server.starttls(context=ssl.create_default_context())
        if settings.SMTP_USERNAME:
            server.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
        server.send_message(message)
