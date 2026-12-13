"""Android (and desktop) pushes through Firebase Cloud Messaging.

Pylint disables: the SDK is optional so imported lazily; a provider failure
must degrade to "not reached", never fail the alert; the Firebase app is a
process-wide cache.
"""

# pylint: disable=import-outside-toplevel,broad-exception-caught
# pylint: disable=global-statement,invalid-name

from typing import Any

from src.config import settings
from src.services.push_types import AlertStyle, PushOutcome
from src.utils.constants import ALERT_DATA_TYPE, ALERT_PUSH_TTL_SECONDS, PUSH_TIMEOUT_SECONDS
from src.utils.logger import get_logger, log_exception

logger = get_logger("fcm_sender")

# Firebase refuses a second initialize_app(), so one handle per process.
_firebase_app = None

# FCM answers a malformed token with a plain INVALID_ARGUMENT, the same error as
# a malformed payload. It names the token in its message ("The registration
# token is not a valid FCM registration token") or as a field violation.
FCM_INVALID_TOKEN_MARKER = "registration token"
FCM_TOKEN_FIELD = "message.token"
FCM_TOKEN_URI = "https://oauth2.googleapis.com/token"
FCM_PRIORITY_HIGH = "high"


def send_firebase_message(
    push_token: str,
    title: str,
    body: str,
    style: AlertStyle | None = None,
    *,
    context: dict[str, str] | None = None,
) -> PushOutcome:
    """Send an Android alert through Firebase Cloud Messaging, data-only.

    A notification block would let the system draw the alert itself while the
    app is in the background: once, for about two seconds, with no Stop action.
    Data-only, the app's message handler (registered in index.js, so it also
    runs when the app was killed) posts a ringing notification that repeats
    until stopped, the same in every app state. High priority is what lets that
    handler run on a dozing phone.
    """
    if not settings.firebase_enabled:
        logger.warning("Firebase is not configured; dropping Android push")
        return PushOutcome.NOT_CONFIGURED

    from firebase_admin import exceptions, messaging

    try:
        message = _message(push_token, title, body, style or AlertStyle(), context or {})
        messaging.send(message, app=_firebase())
        return PushOutcome.DELIVERED
    except (messaging.UnregisteredError, messaging.SenderIdMismatchError):
        logger.warning(f"Firebase rejected token {push_token[:12]} as dead")
        return PushOutcome.TOKEN_INVALID
    except exceptions.InvalidArgumentError as exc:
        return classify_invalid_argument(exc, push_token)
    except Exception:
        log_exception(logger, "Firebase push failed", token=push_token[:12])
        return PushOutcome.TRANSIENT_FAILURE


def _message(
    push_token: str, title: str, body: str, style: AlertStyle, context: dict[str, str]
) -> Any:
    """The data-only, high-priority FCM message of one alert."""
    from firebase_admin import messaging

    return messaging.Message(
        token=push_token,
        data={**context, "type": ALERT_DATA_TYPE, "title": title, "body": body, **style.as_data()},
        android=messaging.AndroidConfig(priority=FCM_PRIORITY_HIGH, ttl=ALERT_PUSH_TTL_SECONDS),
    )


def classify_invalid_argument(exc: Exception, push_token: str) -> PushOutcome:
    """A token FCM calls invalid is dead (clear it); any other 400 is a refused request."""
    if FCM_INVALID_TOKEN_MARKER in str(exc).lower() or FCM_TOKEN_FIELD in _fcm_fields(exc):
        logger.warning(f"Firebase rejected token {push_token[:12]} as not a registration token")
        return PushOutcome.TOKEN_INVALID
    logger.error(f"Firebase refused the push to {push_token[:12]} as invalid: {exc}")
    return PushOutcome.REJECTED


def _fcm_fields(exc: Exception) -> set[str]:
    """The fields an FCM 400 names in its google.rpc.BadRequest details, if any."""
    response = getattr(exc, "http_response", None)
    if response is None:
        return set()
    try:
        details = response.json().get("error", {}).get("details", [])
    except ValueError:
        return set()
    return {
        violation.get("field", "")
        for detail in details
        for violation in detail.get("fieldViolations", [])
    }


def _firebase() -> object:
    """Return the process-wide Firebase app, initialising it on first use."""
    global _firebase_app
    if _firebase_app is not None:
        return _firebase_app

    import firebase_admin
    from firebase_admin import credentials

    certificate = credentials.Certificate(_service_account())
    # The SDK's own default is 120 s per request; PUSH_TARGET_WORST_CASE_SECONDS assumes ours.
    _firebase_app = firebase_admin.initialize_app(
        certificate, options={"httpTimeout": PUSH_TIMEOUT_SECONDS}
    )
    return _firebase_app


def _service_account() -> dict[str, str]:
    """The service-account credentials Firebase is initialised with, from settings."""
    return {
        "type": "service_account",
        "project_id": settings.FIREBASE_PROJECT_ID,
        "private_key_id": settings.FIREBASE_PRIVATE_KEY_ID,
        # The key arrives from the environment with literal \n escapes.
        "private_key": settings.FIREBASE_PRIVATE_KEY.replace("\\n", "\n"),
        "client_email": settings.FIREBASE_CLIENT_EMAIL,
        "token_uri": FCM_TOKEN_URI,
    }
