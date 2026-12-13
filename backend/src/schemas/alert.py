"""Request and response contracts for alert endpoints."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from src.utils.constants import MAX_ALERT_TARGETS, AlertStatus, DeliveryStatus


class SendAlertRequest(BaseModel):
    """Body of POST /alerts/send; empty device_ids means every device on the network."""

    device_ids: list[uuid.UUID] = Field(default_factory=list, max_length=MAX_ALERT_TARGETS)


class AlertDeliveryStatus(BaseModel):
    """Per-device outcome of one alert, as POST /alerts/send reports it: the
    stored delivery row, so it always agrees with the history.

    ``status`` is SENT (the provider accepted it), RECEIVED (the phone
    acknowledged before the provider answered), FAILED or SUPPRESSED (the
    owner turned notifications off; ``error_code`` ALERT_006).
    """

    device_id: uuid.UUID
    device_name: str | None
    status: DeliveryStatus
    error_code: str | None = None


class SendAlertResponse(BaseModel):
    """Result of POST /alerts/send."""

    alert_id: uuid.UUID
    status: AlertStatus
    delivery_status: list[AlertDeliveryStatus]


class AlertReceiptRequest(BaseModel):
    """Body of POST /alerts/{alert_id}/received: the ``device_id`` from the push payload."""

    device_id: uuid.UUID


class AlertReceiptResponse(BaseModel):
    """Result of POST /alerts/{alert_id}/received; ``recorded`` is false on a repeat."""

    alert_id: uuid.UUID
    device_id: uuid.UUID
    recorded: bool


class AlertDeliveryResponse(BaseModel):
    """One target's delivery within a logged alert (FEAT-005)."""

    model_config = {"from_attributes": True}

    device_id: uuid.UUID
    status: DeliveryStatus
    error_code: str | None
    received_at: datetime | None


class AlertLogResponse(BaseModel):
    """One row from the alert history.

    ``deliveries`` is empty for alerts sent before per-target records existed.
    """

    model_config = {"from_attributes": True}

    alert_id: uuid.UUID
    target_devices: list[str]
    status: AlertStatus
    created_at: datetime
    deliveries: list[AlertDeliveryResponse] = Field(default_factory=list)
