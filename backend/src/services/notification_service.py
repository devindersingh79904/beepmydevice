"""Push delivery via Firebase Cloud Messaging and Apple APNs.

Pylint disables: provider SDKs are optional so imported lazily; a provider
failure must degrade to "not reached", never fail the alert; the Firebase app
and APNs token are process-wide caches.
"""

# pylint: disable=import-outside-toplevel,broad-exception-caught
# pylint: disable=global-statement,invalid-name

import time
import uuid
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from urllib.parse import quote

import httpx
import jwt
from sqlalchemy.orm import Session

from src.config import settings
from src.models.device import Device
from src.models.user import User
from src.utils.constants import (
    ALERT_DATA_ALERT_ID,
    ALERT_DATA_DEVICE_ID,
    ALERT_DATA_TYPE,
    ALERT_PUSH_TTL_SECONDS,
    ALERT_NOTIFICATION_BODY,
    ALERT_NOTIFICATION_TITLE,
    PUSH_MAX_RETRIES,
    PUSH_RETRY_BACKOFF_SECONDS,
    PUSH_TIMEOUT_SECONDS,
    DeviceStatus,
    DeviceType,
)
from src.utils.logger import get_logger, log_exception
from src.utils.validators import APNS_TOKEN_PATTERN

logger = get_logger("notification_service")

# Firebase refuses a second initialize_app(), so one handle per process.
_firebase_app = None

# A token minted for sandbox is rejected by production and vice versa.
APNS_PRODUCTION_HOST = "https://api.push.apple.com"
APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com"

# Apple rejects tokens older than an hour and rate-limits minting to 20 minutes.
APNS_TOKEN_LIFETIME_SECONDS = 45 * 60
APNS_PRIORITY_IMMEDIATE = "10"

# Must be in the app bundle; same asset Android plays from res/raw.
APNS_CRITICAL_SOUND = "alert.wav"
HTTP_OK = 200

# Cached (token, minted_at) for the process.
_apns_token: tuple[str, float] | None = None

# APNs replies that mean the token will never work again.
APNS_GONE = 410
APNS_DEAD_TOKEN_REASONS = {"BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"}

# FCM answers a malformed token with a plain INVALID_ARGUMENT, the same error as
# a malformed payload. It names the token in its message ("The registration
# token is not a valid FCM registration token") or as a field violation.
FCM_INVALID_TOKEN_MARKER = "registration token"
FCM_TOKEN_FIELD = "message.token"


@dataclass(frozen=True)
class AlertStyle:
    """How one alert presents on the receiving device; carried in the payload.

    On Android all three govern every delivery, in every app state: the app
    posts the alert itself and picks the notification channel from them
    (``sound`` off: silent channel; ``on_silent``: alarm stream; ``vibration``).
    """

    sound: bool = True
    vibration: bool = True
    on_silent: bool = False

    def as_data(self) -> dict[str, str]:
        """Render for an FCM data block, whose values must be strings."""
        return {
            "sound": _flag(self.sound),
            "vibration": _flag(self.vibration),
            "alert_on_silent": _flag(self.on_silent),
        }

    @classmethod
    def for_owner(cls, owner: User | None) -> "AlertStyle":
        """Read the owner's preferences; a guest gets the default style."""
        if owner is None:
            return cls()
        return cls(
            sound=owner.sound_enabled,
            vibration=owner.vibration_enabled,
            on_silent=owner.alert_on_silent,
        )


def _flag(value: bool) -> str:
    """FCM data values are strings; a JSON boolean does not survive the trip."""
    return "true" if value else "false"


class PushOutcome(str, Enum):
    """Why a push did or did not land; only transient failures retry."""

    DELIVERED = "DELIVERED"
    TOKEN_INVALID = "TOKEN_INVALID"
    TRANSIENT_FAILURE = "TRANSIENT_FAILURE"
    # Owner turned notifications off. Must not be TOKEN_INVALID, which clears
    # the push token and would stop delivery after they turn it back on.
    SUPPRESSED = "SUPPRESSED"
    # The provider has no credentials on this server. Retrying cannot help, and
    # the token is not at fault, so it is neither retried nor cleared (R-016).
    NOT_CONFIGURED = "NOT_CONFIGURED"
    # The provider refused the request itself (a 400 not about the token).
    # Resending the same request cannot help, and the token is not at fault.
    REJECTED = "REJECTED"


@dataclass(frozen=True)
class PushTarget:
    """One device's push, worked out before the fan-out (R-005).

    Plain values only: the fan-out runs in worker threads, and a SQLAlchemy
    Session (with every object it loaded) belongs to one thread at a time.
    Build these with :meth:`for_device` on the request side, then hand only
    these to the threads.
    """

    device_id: uuid.UUID
    device_name: str | None
    device_type: str
    push_token: str
    style: AlertStyle
    # Owner turned notifications off; a guest has no owner and is never suppressed.
    suppressed: bool

    @classmethod
    def for_device(cls, device: Device) -> "PushTarget":
        """Snapshot a device and its owner's preferences; reads ORM state, so not in a worker."""
        owner = device.user
        return cls(
            device_id=device.device_id,
            device_name=device.device_name,
            device_type=device.device_type,
            push_token=device.push_token or "",
            style=AlertStyle.for_owner(owner),
            suppressed=owner is not None and not owner.notifications_enabled,
        )


def _classify_fcm_invalid_argument(exc: Exception, push_token: str) -> PushOutcome:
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


class NotificationService:
    """Adapter over the two push providers, chosen by device type.

    Every method blocks; call through ``run_blocking`` or ``gather_with_limit``.
    """

    def __init__(self, db: Session | None = None) -> None:
        """Store the session; only the token-maintenance methods need one."""
        self._db = db

    def send(
        self,
        device_type: str,
        push_token: str,
        title: str,
        body: str,
        style: "AlertStyle | None" = None,
        *,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        """Dispatch to the provider matching the device type.

        ``context`` is appended to the payload as plain string keys, beside
        ``type``: the alert and device IDs the app acknowledges with.
        """
        if not push_token:
            logger.warning("Cannot send push: device has no token")
            return PushOutcome.TOKEN_INVALID

        if device_type == DeviceType.IOS.value:
            return self.send_apns_message(push_token, title, body, style, context=context)
        if device_type in {
            DeviceType.ANDROID.value,
            DeviceType.WINDOWS.value,
            DeviceType.MACOS.value,
        }:
            # Desktop clients register through Firebase too.
            return self.send_firebase_message(push_token, title, body, style, context=context)

        logger.error(f"No push provider for device type {device_type}")
        return PushOutcome.TOKEN_INVALID

    def send_firebase_message(
        self,
        push_token: str,
        title: str,
        body: str,
        style: "AlertStyle | None" = None,
        *,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        """Send an Android alert through Firebase Cloud Messaging, data-only.

        A notification block would let the system draw the alert itself while
        the app is in the background: once, for about two seconds, with no Stop
        action. Data-only, the app's message handler (registered in index.js, so
        it also runs when the app was killed) posts a ringing notification that
        repeats until stopped, the same in every app state. High priority is what
        lets that handler run on a dozing phone.
        """
        if not settings.firebase_enabled:
            logger.warning("Firebase is not configured; dropping Android push")
            return PushOutcome.NOT_CONFIGURED

        from firebase_admin import exceptions, messaging

        style = style or AlertStyle()
        try:
            message = messaging.Message(
                token=push_token,
                data={
                    **(context or {}),
                    "type": ALERT_DATA_TYPE,
                    "title": title,
                    "body": body,
                    **style.as_data(),
                },
                android=messaging.AndroidConfig(priority="high", ttl=ALERT_PUSH_TTL_SECONDS),
            )
            messaging.send(message, app=self._firebase())
            return PushOutcome.DELIVERED
        except (messaging.UnregisteredError, messaging.SenderIdMismatchError):
            logger.warning(f"Firebase rejected token {push_token[:12]} as dead")
            return PushOutcome.TOKEN_INVALID
        except exceptions.InvalidArgumentError as exc:
            return _classify_fcm_invalid_argument(exc, push_token)
        except Exception:
            log_exception(logger, "Firebase push failed", token=push_token[:12])
            return PushOutcome.TRANSIENT_FAILURE

    def send_apns_message(
        self,
        push_token: str,
        title: str,
        body: str,
        style: "AlertStyle | None" = None,
        *,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        """Send an iOS notification through APNs using .p8 token authentication.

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

        host = APNS_SANDBOX_HOST if settings.APPLE_USE_SANDBOX else APNS_PRODUCTION_HOST
        try:
            provider_token = self._apns_provider_token()
        except Exception:
            log_exception(logger, "Could not mint APNs provider token")
            return PushOutcome.TRANSIENT_FAILURE

        style = style or AlertStyle()
        sound: dict[str, object] | str = "default"
        if style.on_silent:
            sound = {"critical": 1, "name": APNS_CRITICAL_SOUND, "volume": 1.0}

        payload: dict[str, object] = {
            **(context or {}),
            "aps": {
                "alert": {"title": title, "body": body},
                "sound": sound,
                "content-available": 1,
                "interruption-level": "critical" if style.on_silent else "time-sensitive",
            },
            "type": ALERT_DATA_TYPE,
        }

        try:
            # APNs is HTTP/2 only.
            with httpx.Client(http2=True, timeout=PUSH_TIMEOUT_SECONDS) as client:
                response = client.post(
                    f"{host}/3/device/{quote(push_token, safe='')}",
                    json=payload,
                    headers={
                        "authorization": f"bearer {provider_token}",
                        "apns-topic": settings.APPLE_BUNDLE_ID,
                        "apns-push-type": "alert",
                        "apns-priority": APNS_PRIORITY_IMMEDIATE,
                        # Epoch seconds after which APNs stops trying to deliver.
                        "apns-expiration": str(int(time.time()) + ALERT_PUSH_TTL_SECONDS),
                    },
                )
        except Exception:
            log_exception(logger, "APNs push failed", token=push_token[:12])
            return PushOutcome.TRANSIENT_FAILURE

        return self._classify_apns_response(response, push_token)

    @staticmethod
    def _classify_apns_response(response: httpx.Response, push_token: str) -> PushOutcome:
        """Turn an APNs reply into an outcome: dead token vs try-again."""
        if response.status_code == HTTP_OK:
            return PushOutcome.DELIVERED

        try:
            reason = response.json().get("reason", "")
        except Exception:  # pylint: disable=broad-exception-caught
            reason = ""

        if response.status_code == APNS_GONE or reason in APNS_DEAD_TOKEN_REASONS:
            logger.warning(f"APNs rejected token {push_token[:12]} as dead: {reason}")
            return PushOutcome.TOKEN_INVALID

        logger.warning(f"APNs rejected push to {push_token[:12]}: {response.status_code} {reason}")
        return PushOutcome.TRANSIENT_FAILURE

    @staticmethod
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
            algorithm="ES256",
            headers={"kid": settings.APPLE_KEY_ID},
        )
        _apns_token = (token, now)
        return token

    def send_alert_to(self, target: PushTarget, alert_id: uuid.UUID) -> PushOutcome:
        """Send the standard alert to one device, honouring owner preferences.

        The payload names ``alert_id`` and the target's ``device_id``, which
        the app sends back to POST /alerts/{alert_id}/received (FEAT-004).

        Touches no session and no ORM object, so it is safe in a worker thread
        (R-005). Only a transient failure retries, with linear backoff; a
        rejected token or an unconfigured provider never does. One call takes
        at most ``PUSH_TARGET_WORST_CASE_SECONDS``.
        """
        if target.suppressed:
            logger.info(f"Skipping push to {target.device_id}: owner has notifications off")
            return PushOutcome.SUPPRESSED

        context = {
            ALERT_DATA_ALERT_ID: str(alert_id),
            ALERT_DATA_DEVICE_ID: str(target.device_id),
        }
        outcome = PushOutcome.TRANSIENT_FAILURE
        for attempt in range(PUSH_MAX_RETRIES):
            outcome = self.send(
                target.device_type,
                target.push_token,
                ALERT_NOTIFICATION_TITLE,
                ALERT_NOTIFICATION_BODY,
                target.style,
                context=context,
            )
            if outcome is not PushOutcome.TRANSIENT_FAILURE:
                return outcome

            remaining = PUSH_MAX_RETRIES - attempt - 1
            if remaining:
                delay = PUSH_RETRY_BACKOFF_SECONDS * (attempt + 1)
                logger.info(
                    f"Retrying push to {target.device_id} in {delay}s "
                    f"({remaining} attempt(s) left)"
                )
                # Runs in a worker thread via gather_with_limit, never the event loop.
                time.sleep(delay)

        return outcome

    def handle_notification_failure(self, device_id: uuid.UUID) -> bool:
        """Clear a dead push token and mark the device offline."""
        if self._db is None:
            raise RuntimeError("NotificationService needs a session to clear a token")

        device = self._db.get(Device, device_id)
        if device is None:
            return False

        device.push_token = None
        device.status = DeviceStatus.OFFLINE.value
        self._db.flush()
        logger.info(f"Cleared stale push token for device {device_id}")
        return True

    @staticmethod
    def _firebase() -> object:
        """Return the process-wide Firebase app, initialising it on first use."""
        global _firebase_app
        if _firebase_app is not None:
            return _firebase_app

        import firebase_admin
        from firebase_admin import credentials

        certificate = credentials.Certificate(
            {
                "type": "service_account",
                "project_id": settings.FIREBASE_PROJECT_ID,
                "private_key_id": settings.FIREBASE_PRIVATE_KEY_ID,
                # The key arrives from the environment with literal \n escapes.
                "private_key": settings.FIREBASE_PRIVATE_KEY.replace("\\n", "\n"),
                "client_email": settings.FIREBASE_CLIENT_EMAIL,
                "token_uri": "https://oauth2.googleapis.com/token",
            }
        )
        # The SDK's own default is 120 s per request; PUSH_TARGET_WORST_CASE_SECONDS assumes ours.
        _firebase_app = firebase_admin.initialize_app(
            certificate, options={"httpTimeout": PUSH_TIMEOUT_SECONDS}
        )
        return _firebase_app
