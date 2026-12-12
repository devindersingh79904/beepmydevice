"""Alert endpoints: /alerts/*."""

import uuid
from functools import partial
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from src.database import get_db
from src.middleware.auth_middleware import get_current_user_id, get_sending_user_id
from src.schemas.alert import (
    AlertDeliveryStatus,
    AlertLogResponse,
    SendAlertRequest,
    SendAlertResponse,
)
from src.services.alert_service import (
    AlertService,
    DifferentNetworksError,
    NotNetworkMemberError,
)
from src.services.notification_service import NotificationService, PushOutcome, PushTarget
from src.utils.concurrency import gather_with_limit, run_blocking
from src.utils.constants import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    MIN_PAGE_NUMBER,
    PUSH_MAX_CONCURRENT_SENDS,
    AlertStatus,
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

    The push fan-out runs in worker threads, so it gets plain ``PushTarget``
    values and a session-less notifier: a Session is not thread-safe (R-005).
    The transaction is committed first, so no connection is held across the
    network calls (each target takes up to ``PUSH_TARGET_WORST_CASE_SECONDS``).
    """
    service = AlertService(db)
    wifi_id, targets = await _authorize(service, user_id, payload.device_ids)
    await run_blocking(db.commit)

    sender = NotificationService()  # no session: it runs in the fan-out threads
    results = await gather_with_limit(
        [partial(sender.send_alert_to, target) for target in targets],
        PUSH_MAX_CONCURRENT_SENDS,
    )
    await _clear_disowned_tokens(NotificationService(db), targets, results)

    # SENT if any device was reached. Compare with `is DELIVERED`: PushOutcome
    # is a str enum, so every member is truthy and bare any() is always True.
    reached = any(result is PushOutcome.DELIVERED for result in results)
    overall = AlertStatus.SENT if reached else AlertStatus.FAILED
    alert_id = await run_blocking(
        service.log_alert,
        user_id,
        wifi_id,
        [target.device_id for target in targets],
        overall.value,
    )

    delivery = [_delivery(target, outcome) for target, outcome in zip(targets, results)]
    return success_response(
        SendAlertResponse(alert_id=alert_id, delivery_status=delivery).model_dump(mode="json"),
        message="Alert sent" if reached else "Alert could not be delivered",
    )


async def _authorize(
    service: AlertService, user_id: uuid.UUID, device_ids: list[uuid.UUID]
) -> tuple[uuid.UUID, list[PushTarget]]:
    """Run the three checks and snapshot each target, on the request's side of the fan-out."""

    def resolve() -> tuple[uuid.UUID, list[PushTarget]]:
        wifi_id, devices = service.resolve_targets(user_id, device_ids)
        return wifi_id, [PushTarget.for_device(device) for device in devices]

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


def _delivery(target: PushTarget, outcome: PushOutcome) -> AlertDeliveryStatus:
    """One device's line in the response; an unconfigured provider is PUSH_001."""
    error_code: ErrorCode | None = ErrorCode.PUSH_NOTIFICATION_FAILED
    if outcome is PushOutcome.DELIVERED:
        error_code = None
    elif outcome is PushOutcome.NOT_CONFIGURED:
        error_code = ErrorCode.PUSH_SERVICE_UNAVAILABLE
    return AlertDeliveryStatus(
        device_id=target.device_id,
        device_name=target.device_name,
        status=AlertStatus.SENT if error_code is None else AlertStatus.FAILED,
        error_code=None if error_code is None else error_code.value,
    )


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
