"""iOS pushes through Apple's APNs HTTP/2 API with .p8 token authentication.

Pylint disables: a provider failure must degrade to "not reached", never fail
the alert; the provider token is a process-wide cache.
"""

# pylint: disable=broad-exception-caught,global-statement,invalid-name

import time
from pathlib import Path
from urllib.parse import quote

import httpx
import jwt

from src.config import settings
from src.services.push_types import AlertStyle, PushOutcome
from src.utils.constants import ALERT_DATA_TYPE, ALERT_PUSH_TTL_SECONDS, PUSH_TIMEOUT_SECONDS
from src.utils.logger import get_logger, log_exception
from src.utils.validators import APNS_TOKEN_PATTERN

logger = get_logger("apns_sender")

# A token minted for sandbox is rejected by production and vice versa.
APNS_PRODUCTION_HOST = "https://api.push.apple.com"
APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com"

# Apple rejects tokens older than an hour and rate-limits minting to 20 minutes.
APNS_TOKEN_LIFETIME_SECONDS = 45 * 60
APNS_PRIORITY_IMMEDIATE = "10"
APNS_SIGNING_ALGORITHM = "ES256"

# Must be in the app bundle; same asset Android plays from res/raw.
APNS_CRITICAL_SOUND = "alert.wav"
HTTP_OK = 200

# APNs replies that mean the token will never work again.
APNS_GONE = 410
APNS_DEAD_TOKEN_REASONS = {"BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"}

# Cached (token, minted_at) for the process.
_apns_token: tuple[str, float] | None = None


def send_apns_message(
    push_token: str,
    title: str,
    body: str,
    style: AlertStyle | None = None,
    *,
    context: dict[str, str] | None = None,
) -> PushOutcome:
    """Send an iOS notification through APNs.

    Silent override uses a critical alert, which needs an Apple-granted
    entitlement; without it iOS silently downgrades, so DELIVERED does not
    prove the phone was audible.
    """
    if not settings.apns_enabled:
        logger.warning("APNs is not configured; dropping iOS push")
        return PushOutcome.NOT_CONFIGURED
    # It becomes a URL path segment (SEC-016); APNs would answer BadDeviceToken.
    if not APNS_TOKEN_PATTERN.fullmatch(push_token):
        logger.warning(f"Refusing APNs token {push_token[:12]}: not hex")
        return PushOutcome.TOKEN_INVALID
    try:
        provider_token = _apns_provider_token()
    except Exception:
        log_exception(logger, "Could not mint APNs provider token")
        return PushOutcome.TRANSIENT_FAILURE
    payload = apns_payload(title, body, style or AlertStyle(), context or {})
    return _post(push_token, provider_token, payload)


def apns_payload(
    title: str, body: str, style: AlertStyle, context: dict[str, str]
) -> dict[str, object]:
    """The APNs body of one alert: critical when it must ring through silent mode."""
    sound: dict[str, object] | str = "default"
    if style.on_silent:
        sound = {"critical": 1, "name": APNS_CRITICAL_SOUND, "volume": 1.0}
    return {
        **context,
        "aps": {
            "alert": {"title": title, "body": body},
            "sound": sound,
            "content-available": 1,
            "interruption-level": "critical" if style.on_silent else "time-sensitive",
        },
        "type": ALERT_DATA_TYPE,
    }


def _post(push_token: str, provider_token: str, payload: dict[str, object]) -> PushOutcome:
    """POST one push over HTTP/2 (APNs accepts nothing else) and classify the reply."""
    host = APNS_SANDBOX_HOST if settings.APPLE_USE_SANDBOX else APNS_PRODUCTION_HOST
    headers = {
        "authorization": f"bearer {provider_token}",
        "apns-topic": settings.APPLE_BUNDLE_ID,
        "apns-push-type": "alert",
        "apns-priority": APNS_PRIORITY_IMMEDIATE,
        # Epoch seconds after which APNs stops trying to deliver.
        "apns-expiration": str(int(time.time()) + ALERT_PUSH_TTL_SECONDS),
    }
    try:
        with httpx.Client(http2=True, timeout=PUSH_TIMEOUT_SECONDS) as client:
            url = f"{host}/3/device/{quote(push_token, safe='')}"
            response = client.post(url, json=payload, headers=headers)
    except Exception:
        log_exception(logger, "APNs push failed", token=push_token[:12])
        return PushOutcome.TRANSIENT_FAILURE
    return classify_apns_response(response, push_token)


def classify_apns_response(response: httpx.Response, push_token: str) -> PushOutcome:
    """Turn an APNs reply into an outcome: dead token vs try-again."""
    if response.status_code == HTTP_OK:
        return PushOutcome.DELIVERED
    try:
        reason = response.json().get("reason", "")
    except Exception:
        reason = ""
    if response.status_code == APNS_GONE or reason in APNS_DEAD_TOKEN_REASONS:
        logger.warning(f"APNs rejected token {push_token[:12]} as dead: {reason}")
        return PushOutcome.TOKEN_INVALID
    logger.warning(f"APNs rejected push to {push_token[:12]}: {response.status_code} {reason}")
    return PushOutcome.TRANSIENT_FAILURE


def _apns_provider_token() -> str:
    """Return a signed APNs provider token, minting one when stale."""
    global _apns_token
    now = time.time()
    if _apns_token is not None and now - _apns_token[1] < APNS_TOKEN_LIFETIME_SECONDS:
        return _apns_token[0]
    signing_key = Path(settings.APPLE_KEY_PATH).read_text(encoding="utf-8")
    token: str = jwt.encode(
        {"iss": settings.APPLE_TEAM_ID, "iat": int(now)},
        signing_key,
        algorithm=APNS_SIGNING_ALGORITHM,
        headers={"kid": settings.APPLE_KEY_ID},
    )
    _apns_token = (token, now)
    return token
