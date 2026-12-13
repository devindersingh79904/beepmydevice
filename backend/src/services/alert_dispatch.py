"""Sending an alert end to end: authorise, record, push, settle (QUAL-005).

The three checks and the records belong to ``AlertService``; the pushes to
``NotificationService``. This orchestrates them so the route only translates
exceptions and formats the response, and any other transport could send too.

The alert and a PENDING delivery per target are written and committed before
any push, so each push carries the ``alert_id`` and a phone that answers at
once finds its row (FEAT-004). The fan-out runs in worker threads on plain
``PushTarget`` values and a session-less notifier: a Session is not
thread-safe (R-005), and no connection is held across the network calls
(each target takes up to ``PUSH_TARGET_WORST_CASE_SECONDS``).
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial

from src.services.alert_ledger import SettledAlert
from src.services.alert_service import AlertService
from src.services.notification_service import NotificationService, PushOutcome, PushTarget
from src.utils.concurrency import gather_with_limit, run_blocking
from src.utils.constants import PUSH_MAX_CONCURRENT_SENDS


@dataclass(frozen=True)
class SendResult:
    """One sent alert: its ID, the targets in request order, and what was stored."""

    alert_id: uuid.UUID
    targets: list[PushTarget]
    settled: SettledAlert


class AlertDispatcher:
    """Runs one alert send: authorisation and records, then the push fan-out."""

    def __init__(
        self,
        alerts: AlertService,
        sender: NotificationService,
        token_keeper: NotificationService,
        commit: Callable[[], None],
    ) -> None:
        """Store the collaborators.

        Args:
            alerts: Authorises the send and records it, on the request's session.
            sender: Pushes from worker threads; holds no session.
            token_keeper: Clears dead push tokens, on the request's session.
            commit: Commits the request's session before the pushes go out.
        """
        self._alerts = alerts
        self._sender = sender
        self._token_keeper = token_keeper
        self._commit = commit

    async def send(self, sender_id: uuid.UUID, device_ids: list[uuid.UUID]) -> SendResult:
        """Authorise, record, push and settle one alert; all-or-nothing up to the push.

        Raises:
            DifferentNetworksError, NotNetworkMemberError, NoReachableTargetsError:
                From ``AlertService.resolve_targets``; nothing is written or sent.
        """
        alert_id, targets = await run_blocking(self._open, sender_id, device_ids)
        await run_blocking(self._commit)
        results = await gather_with_limit(
            [partial(self._sender.send_alert_to, target, alert_id) for target in targets],
            PUSH_MAX_CONCURRENT_SENDS,
        )
        await self._clear_disowned_tokens(targets, results)
        outcomes = {target.device_id: outcome for target, outcome in zip(targets, results)}
        settled = await run_blocking(self._alerts.record_outcomes, alert_id, outcomes)
        return SendResult(alert_id, targets, settled)

    def _open(
        self, sender_id: uuid.UUID, device_ids: list[uuid.UUID]
    ) -> tuple[uuid.UUID, list[PushTarget]]:
        """Run the three checks, write the alert, and snapshot each target for the fan-out."""
        wifi_id, devices = self._alerts.resolve_targets(sender_id, device_ids)
        alert_id = self._alerts.open_alert(
            sender_id, wifi_id, [device.device_id for device in devices]
        )
        return alert_id, [PushTarget.for_device(device) for device in devices]

    async def _clear_disowned_tokens(
        self, targets: list[PushTarget], results: list[PushOutcome]
    ) -> None:
        """Clear tokens the provider disowned, one at a time; they can never work again."""
        for target, outcome in zip(targets, results):
            if outcome is PushOutcome.TOKEN_INVALID and target.push_token:
                await run_blocking(self._token_keeper.handle_notification_failure, target.device_id)
