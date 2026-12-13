"""Values shared by the push adapters and the alert fan-out: style, outcome, target."""

import uuid
from dataclasses import dataclass
from enum import Enum

from src.models.device import Device
from src.models.user import User


def flag(value: bool) -> str:
    """FCM data values are strings; a JSON boolean does not survive the trip."""
    return "true" if value else "false"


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
            "sound": flag(self.sound),
            "vibration": flag(self.vibration),
            "alert_on_silent": flag(self.on_silent),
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
    device_name: str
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
