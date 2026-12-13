"""Push delivery: picks the provider by device type, retries, and clears dead tokens.

The providers themselves are adapters of their own (QUAL-011): ``fcm_sender``
for Android and the desktops, ``apns_sender`` for iOS.
"""

import time
import uuid

from sqlalchemy.orm import Session

from src.models.device import Device
from src.services.apns_sender import send_apns_message
from src.services.fcm_sender import send_firebase_message
from src.services.push_types import AlertStyle, PushOutcome, PushTarget
from src.utils.constants import (
    ALERT_DATA_ALERT_ID,
    ALERT_DATA_DEVICE_ID,
    ALERT_NOTIFICATION_BODY,
    ALERT_NOTIFICATION_TITLE,
    PUSH_MAX_RETRIES,
    PUSH_RETRY_BACKOFF_SECONDS,
    DeviceStatus,
    DeviceType,
)
from src.utils.logger import get_logger

logger = get_logger("notification_service")

# Desktop clients register through Firebase too.
FIREBASE_DEVICE_TYPES = frozenset(
    {DeviceType.ANDROID.value, DeviceType.WINDOWS.value, DeviceType.MACOS.value}
)

__all__ = ["AlertStyle", "NotificationService", "PushOutcome", "PushTarget"]


class NotificationService:
    """Sends alerts to devices and keeps their push tokens honest.

    Every send blocks; call through ``run_blocking`` or ``gather_with_limit``.
    """

    def __init__(self, db: Session | None = None) -> None:
        """Store the session; only the token-maintenance method needs one."""
        self._db = db

    def send(
        self,
        device_type: str,
        push_token: str,
        title: str,
        body: str,
        style: AlertStyle | None = None,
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
        if device_type in FIREBASE_DEVICE_TYPES:
            return self.send_firebase_message(push_token, title, body, style, context=context)
        logger.error(f"No push provider for device type {device_type}")
        return PushOutcome.TOKEN_INVALID

    def send_firebase_message(  # pylint: disable=too-many-arguments
        self,
        push_token: str,
        title: str,
        body: str,
        style: AlertStyle | None = None,
        *,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        """Send through FCM (``fcm_sender``); a method, so tests can stand in for it."""
        return send_firebase_message(push_token, title, body, style, context=context)

    def send_apns_message(  # pylint: disable=too-many-arguments
        self,
        push_token: str,
        title: str,
        body: str,
        style: AlertStyle | None = None,
        *,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        """Send through APNs (``apns_sender``); a method, so tests can stand in for it."""
        return send_apns_message(push_token, title, body, style, context=context)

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
        context = {ALERT_DATA_ALERT_ID: str(alert_id), ALERT_DATA_DEVICE_ID: str(target.device_id)}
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
            _back_off(target.device_id, attempt)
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


def _back_off(device_id: uuid.UUID, attempt: int) -> None:
    """Wait before the next attempt, linearly longer each time; none after the last."""
    remaining = PUSH_MAX_RETRIES - attempt - 1
    if not remaining:
        return
    delay = PUSH_RETRY_BACKOFF_SECONDS * (attempt + 1)
    logger.info(f"Retrying push to {device_id} in {delay}s ({remaining} attempt(s) left)")
    # Runs in a worker thread via gather_with_limit, never the event loop.
    time.sleep(delay)
