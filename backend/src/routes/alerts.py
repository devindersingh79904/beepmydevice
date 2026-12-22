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
from src.utils.errors import api_error
from src.services.alert_history import AlertHistoryService
from src.services.alert_ledger import SettledAlert, StoredDelivery
from src.services.alert_receipts import AlertReceiptService
from src.services.alert_service import (
    DifferentNetworksError,
    NoReachableTargetsError,
    NotNetworkMemberError,
)
from src.services.factories import alert_dispatcher
from src.services.notification_service import PushTarget
from src.utils.concurrency import run_blocking
from src.utils.constants import (
    ALERT_RECEIPT_IP_LIMIT,
    DEFAULT_PAGE_SIZE,
    ERROR_MESSAGES,
    MAX_PAGE_SIZE,
    MIN_PAGE_NUMBER,
    MSG_ALERT_HISTORY_RETRIEVED,
    MSG_ALERT_NOT_DELIVERED,
    MSG_ALERT_RECEIVED,
    MSG_ALERT_SENT,
    MSG_DEVICE_ALERT_HISTORY_RETRIEVED,
    AlertStatus,
    DeliveryStatus,
    ErrorCode,
)
from src.utils.logger import get_logger
from src.utils.responses import build_pagination, success_response

logger = get_logger("alert_routes")

router = APIRouter(prefix="/alerts", tags=["Alerts"])


def _alert_error(
    code: ErrorCode, status_code: int, cause: Exception | None = None
) -> HTTPException:
    """An alert failure: a domain refusal's own text, else the code's default message."""
    return api_error(code, status_code, message=str(cause) if cause is not None else None)


@router.post("/send")
async def send_alert(
    payload: SendAlertRequest,
    user_id: uuid.UUID = Depends(get_sending_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Beep the target devices; authorization is all-or-nothing, delivery per-device.

    The work is ``AlertDispatcher.send``; this maps its refusals to ALERT_001
    (targets on several networks), ALERT_003 (sender not in the network) and
    ALERT_002 (nothing alertable), and reports each target as stored.
    """
    try:
        result = await alert_dispatcher(db).send(user_id, payload.device_ids)
    except DifferentNetworksError as exc:
        raise _alert_error(
            ErrorCode.DIFFERENT_WIFI_NETWORKS, status.HTTP_400_BAD_REQUEST, exc
        ) from exc
    except NotNetworkMemberError as exc:
        raise _alert_error(ErrorCode.PERMISSION_DENIED, status.HTTP_403_FORBIDDEN, exc) from exc
    except NoReachableTargetsError as exc:
        raise _alert_error(ErrorCode.NO_TARGET_DEVICES, status.HTTP_400_BAD_REQUEST, exc) from exc
    response = SendAlertResponse(
        alert_id=result.alert_id,
        status=result.settled.status,
        delivery_status=_deliveries(result.targets, result.settled),
    )
    return success_response(response.model_dump(mode="json"), message=_send_message(result.settled))


def _send_message(settled: SettledAlert) -> str:
    """Say what happened: sent, refused by every owner's settings, or not delivered."""
    if settled.status is not AlertStatus.FAILED:
        return MSG_ALERT_SENT
    statuses = [delivery.status for delivery in settled.deliveries.values()]
    if statuses and all(status_ is DeliveryStatus.SUPPRESSED for status_ in statuses):
        return ERROR_MESSAGES[ErrorCode.NOTIFICATIONS_OFF]
    return MSG_ALERT_NOT_DELIVERED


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
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """Record that the target device received an alert push (FEAT-004).

    Called by the app when the push arrives, in every app state. Authorised by
    that device's own device token (a guest) or its owner's user token; any
    other caller, and an alert that did not target the device, get ALERT_007.
    Idempotent: a repeat answers 200 with ``recorded`` false. Counted per
    address (ALERT_RECEIPT_IP_LIMIT) before the token is checked.
    """
    recorded = await _record_receipt(AlertReceiptService(db), alert_id, payload.device_id, caller)
    receipt = AlertReceiptResponse(
        alert_id=alert_id, device_id=payload.device_id, recorded=recorded
    )
    return success_response(receipt.model_dump(mode="json"), message=MSG_ALERT_RECEIVED)


async def _record_receipt(
    service: AlertReceiptService,
    alert_id: uuid.UUID,
    device_id: uuid.UUID,
    caller: DeviceCaller,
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
        raise _alert_error(ErrorCode.ALERT_NOT_FOUND, status.HTTP_404_NOT_FOUND) from exc
    except ValueError as exc:
        raise _alert_error(ErrorCode.ALERT_NOT_DELIVERED, status.HTTP_409_CONFLICT) from exc


@router.get("/logs")
async def get_alert_logs(
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """List the caller past alerts, newest first."""
    service = AlertHistoryService(db)
    alerts, total = await run_blocking(service.get_alert_logs, user_id, page, limit)

    return success_response(
        [AlertLogResponse.model_validate(alert).model_dump(mode="json") for alert in alerts],
        message=MSG_ALERT_HISTORY_RETRIEVED,
        pagination=build_pagination(total, page, limit),
    )


@router.get("/logs/device/{device_id}")
async def get_device_alert_logs(
    device_id: uuid.UUID,
    page: int = Query(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER),
    limit: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    user_id: uuid.UUID = Depends(get_current_user_id),
    db: Session = Depends(get_db, scope="function"),
) -> dict[str, Any]:
    """List the alerts that targeted one device; scoped by network membership, so guests work."""
    service = AlertHistoryService(db)
    try:
        alerts, total = await run_blocking(
            service.get_device_alert_logs, user_id, device_id, page, limit
        )
    except LookupError as exc:
        raise _alert_error(ErrorCode.DEVICE_NOT_FOUND, status.HTTP_404_NOT_FOUND) from exc
    except PermissionError as exc:
        raise _alert_error(ErrorCode.UNAUTHORIZED, status.HTTP_403_FORBIDDEN, exc) from exc

    return success_response(
        [AlertLogResponse.model_validate(alert).model_dump(mode="json") for alert in alerts],
        message=MSG_DEVICE_ALERT_HISTORY_RETRIEVED,
        pagination=build_pagination(total, page, limit),
    )
