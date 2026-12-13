"""Alert endpoints: /alerts/*."""

import uuid
from functools import partial
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.middleware.auth_middleware import (
    DeviceCaller,
    get_current_user_id,
    get_device_caller,
    get_sending_user_id,
)
from src.schemas.alert import (
    AlertDeliveryStatus,
    AlertLogResponse,
    AlertReceiptRequest,
    AlertReceiptResponse,
    SendAlertRequest,
    SendAlertResponse,
)
from src.middleware.rate_limit import limit_by_ip
from src.services.alert_service import (
    AlertService,
    DifferentNetworksError,
    NotNetworkMemberError,
    SettledAlert,
    StoredDelivery,
)
from src.services.notification_service import NotificationService, PushOutcome, PushTarget
from src.utils.concurrency import gather_with_limit, run_blocking
from src.utils.constants import (
    ALERT_RECEIPT_IP_LIMIT,
    DEFAULT_PAGE_SIZE,
    ERROR_MESSAGES,
    MAX_PAGE_SIZE,
    MIN_PAGE_NUMBER,
    MSG_ALERT_NOT_DELIVERED,
    MSG_ALERT_RECEIVED,
    MSG_ALERT_SENT,
    PUSH_MAX_CONCURRENT_SENDS,
    AlertStatus,
    DeliveryStatus,
    ErrorCode,
)
from src.utils.logger import get_logger
from src.utils.responses import build_pagination, single_error_response, success_response

logger = get_logger("alert_routes")

router = APIRouter(prefix="/alerts", tags=["Alerts"])


def _alert_error(code: ErrorCode, status_code: int, message: str) -> HTTPException:
    """Build an alert failure carrying the standard error envelope."""
    return HTTPException(
        status_code=status_code,
        detail=single_error_response(code, status_code, message=message),
    )


@router.post("/send")
async def send_alert(
    payload: SendAlertRequest,
    user_id: uuid.UUID = Depends(get_sending_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Beep the target devices; authorization is all-or-nothing, delivery per-device.

    The alert and a PENDING delivery per target are written and committed
    before any push, so each push carries the ``alert_id`` and a phone that
    answers at once finds its row (FEAT-004). The push fan-out runs in worker
    threads, so it gets plain ``PushTarget`` values and a session-less
    notifier: a Session is not thread-safe (R-005), and no connection is held
    across the network calls (each target takes up to
    ``PUSH_TARGET_WORST_CASE_SECONDS``).
    """
    service = AlertService(db)
    alert_id, targets = await _authorize_and_open(service, user_id, payload.device_ids)
    await run_blocking(db.commit)

    sender = NotificationService()  # no session: it runs in the fan-out threads
    results = await gather_with_limit(
        [partial(sender.send_alert_to, target, alert_id) for target in targets],
        PUSH_MAX_CONCURRENT_SENDS,
    )
    await _clear_disowned_tokens(NotificationService(db), targets, results)
    settled = await run_blocking(
        service.record_outcomes,
        alert_id,
        {target.device_id: outcome for target, outcome in zip(targets, results)},
    )

    response = SendAlertResponse(
        alert_id=alert_id,
        status=settled.status,
        delivery_status=_deliveries(targets, settled),
    )
    return success_response(response.model_dump(mode="json"), message=_send_message(settled))


def _send_message(settled: SettledAlert) -> str:
    """Say what happened: sent, refused by every owner's settings, or not delivered."""
    if settled.status is not AlertStatus.FAILED:
        return MSG_ALERT_SENT
    statuses = [delivery.status for delivery in settled.deliveries.values()]
    if statuses and all(status_ is DeliveryStatus.SUPPRESSED for status_ in statuses):
        return ERROR_MESSAGES[ErrorCode.NOTIFICATIONS_OFF]
    return MSG_ALERT_NOT_DELIVERED


async def _authorize_and_open(
    service: AlertService, user_id: uuid.UUID, device_ids: list[uuid.UUID]
) -> tuple[uuid.UUID, list[PushTarget]]:
    """Run the three checks, write the alert, and snapshot each target for the fan-out."""

    def resolve() -> tuple[uuid.UUID, list[PushTarget]]:
        wifi_id, devices = service.resolve_targets(user_id, device_ids)
        alert_id = service.open_alert(user_id, wifi_id, [device.device_id for device in devices])
        return alert_id, [PushTarget.for_device(device) for device in devices]

    try:
        return await run_blocking(resolve)
    except DifferentNetworksError as exc:
        raise _alert_error(
            ErrorCode.DIFFERENT_WIFI_NETWORKS, status.HTTP_400_BAD_REQUEST, str(exc)
        ) from exc
    except NotNetworkMemberError as exc:
        raise _alert_error(
            ErrorCode.PERMISSION_DENIED, status.HTTP_403_FORBIDDEN, str(exc)
        ) from exc
    except ValueError as exc:
        raise _alert_error(
            ErrorCode.NO_TARGET_DEVICES, status.HTTP_400_BAD_REQUEST, str(exc)
        ) from exc


async def _clear_disowned_tokens(
    notifier: NotificationService, targets: list[PushTarget], results: list[PushOutcome]
) -> None:
    """Clear tokens the provider disowned, one at a time; they can never work again."""
    for target, outcome in zip(targets, results):
        if outcome is PushOutcome.TOKEN_INVALID and target.push_token:
            await run_blocking(notifier.handle_notification_failure, target.device_id)


def _deliveries(targets: list[PushTarget], settled: SettledAlert) -> list[AlertDeliveryStatus]:
    """The response's per-device lines, in target order, exactly as stored.

    A target deleted while its push was in flight took its delivery row with
    it (ON DELETE CASCADE) and is left out, so every line still matches the
    history and the overall ``status``.
    """
    return [
        _delivery(target, settled.deliveries[target.device_id])
        for target in targets
        if target.device_id in settled.deliveries
    ]


def _delivery(target: PushTarget, stored: StoredDelivery) -> AlertDeliveryStatus:
    """One device's line in the response, as stored: SENT, RECEIVED (the phone
    answered before the provider), FAILED with why, or SUPPRESSED (ALERT_006)."""
    return AlertDeliveryStatus(
        device_id=target.device_id,
        device_name=target.device_name,
        status=stored.status,
        error_code=stored.error_code,
    )


@router.post("/{alert_id}/received", dependencies=[Depends(limit_by_ip(ALERT_RECEIPT_IP_LIMIT))])
async def acknowledge_alert(
    alert_id: uuid.UUID,
    payload: AlertReceiptRequest,
    caller: DeviceCaller = Depends(get_device_caller),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Record that the target device received an alert push (FEAT-004).

    Called by the app when the push arrives, in every app state. Authorised by
    that device's own device token (a guest) or its owner's user token; any
    other caller, and an alert that did not target the device, get ALERT_007.
    Idempotent: a repeat answers 200 with ``recorded`` false. Counted per
    address (ALERT_RECEIPT_IP_LIMIT) before the token is checked.
    """
    recorded = await _record_receipt(AlertService(db), alert_id, payload.device_id, caller)
    receipt = AlertReceiptResponse(
        alert_id=alert_id, device_id=payload.device_id, recorded=recorded
    )
    return success_response(receipt.model_dump(mode="json"), message=MSG_ALERT_RECEIVED)


async def _record_receipt(
    service: AlertService, alert_id: uuid.UUID, device_id: uuid.UUID, caller: DeviceCaller
) -> bool:
    """Acknowledge the alert for this device, mapping refusals to ALERT_007 / ALERT_008."""
    acknowledge = partial(
        service.acknowledge,
        alert_id,
        device_id,
        user_id=caller.user_id,
        token_device_id=caller.token_device_id,
    )
    try:
        return await run_blocking(acknowledge)
    except LookupError as exc:
        raise _alert_error(
            ErrorCode.ALERT_NOT_FOUND,
            status.HTTP_404_NOT_FOUND,
            ERROR_MESSAGES[ErrorCode.ALERT_NOT_FOUND],
        ) from exc
    except ValueError as exc:
        raise _alert_error(
            ErrorCode.ALERT_NOT_DELIVERED,
            status.HTTP_409_CONFLICT,
            ERROR_MESSAGES[ErrorCode.ALERT_NOT_DELIVERED],
        ) from exc


@router.get("/logs")
async def get_alert_logs(
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List the caller past alerts, newest first."""
    service = AlertService(db)
    alerts, total = await run_blocking(service.get_alert_logs, user_id, page, limit)

    return success_response(
        [AlertLogResponse.model_validate(alert).model_dump(mode="json") for alert in alerts],
        message="Alert history retrieved",
        pagination=build_pagination(total, page, limit),
    )


@router.get("/logs/device/{device_id}")
async def get_device_alert_logs(
    device_id: uuid.UUID,
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List the alerts that targeted one device; scoped by network membership, so guests work."""
    service = AlertService(db)
    try:
        alerts, total = await run_blocking(
            service.get_device_alert_logs, user_id, device_id, page, limit
        )
    except LookupError as exc:
        raise _alert_error(
            ErrorCode.DEVICE_NOT_FOUND, status.HTTP_404_NOT_FOUND, "Device not found"
        ) from exc
    except PermissionError as exc:
        raise _alert_error(ErrorCode.UNAUTHORIZED, status.HTTP_403_FORBIDDEN, str(exc)) from exc

    return success_response(
        [AlertLogResponse.model_validate(alert).model_dump(mode="json") for alert in alerts],
        message="Device alert history retrieved",
        pagination=build_pagination(total, page, limit),
    )
