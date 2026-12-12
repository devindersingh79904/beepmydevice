"""Input bounds on request bodies and the scan rate limit (R-015)."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient

from src.middleware.rate_limit import limiter
from src.utils.constants import (
    MAX_ALERT_TARGETS,
    MAX_PASSWORD_LENGTH,
    PASSWORD_RESET_TOKEN_MAX_LENGTH,
    RETRY_AFTER_HEADER,
    SCAN_IP_LIMIT,
    ErrorCode,
    RateLimit,
)
from src.utils.rate_limit import RateLimiter
from tests.conftest import VALID_MAC, register_device, register_user

TOO_LONG_PASSWORD = "p" * (MAX_PASSWORD_LENGTH + 1)
GOOD_PASSWORD = "CorrectHorse9"


def _field_rejected(response: Any) -> None:
    assert response.status_code == 422, response.text


class TestOversizeBodies:
    """Each unbounded field now answers 422 before any work is done."""

    def test_alert_with_too_many_targets(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        ids = [str(uuid.uuid4()) for _ in range(MAX_ALERT_TARGETS + 1)]

        _field_rejected(client.post("/alerts/send", json={"device_ids": ids}, headers=auth_headers))

    def test_alert_at_the_bound_is_not_refused_for_size(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        ids = [str(uuid.uuid4()) for _ in range(MAX_ALERT_TARGETS)]

        response = client.post("/alerts/send", json={"device_ids": ids}, headers=auth_headers)

        assert response.status_code != 422, response.text

    def test_login_password(self, client: TestClient) -> None:
        _field_rejected(
            client.post(
                "/auth/login", json={"email": "a@example.com", "password": TOO_LONG_PASSWORD}
            )
        )

    def test_delete_account_password(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.request(
            "DELETE", "/auth/account", json={"password": TOO_LONG_PASSWORD}, headers=auth_headers
        )

        _field_rejected(response)

    def test_change_password_current_password(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        response = client.put(
            "/auth/change-password",
            json={"current_password": TOO_LONG_PASSWORD, "new_password": GOOD_PASSWORD},
            headers=auth_headers,
        )

        _field_rejected(response)

    def test_reset_password_token(self, client: TestClient) -> None:
        response = client.post(
            "/auth/reset-password",
            json={
                "token": "t" * (PASSWORD_RESET_TOKEN_MAX_LENGTH + 1),
                "new_password": GOOD_PASSWORD,
            },
        )

        _field_rejected(response)


class TestScanRateLimit:
    """POST /devices/scan is limited per client address."""

    def test_a_scan_flood_is_refused(self, client: TestClient) -> None:
        headers = register_user(client)
        register_device(client, headers)
        body = {"wifi_mac": VALID_MAC, "devices": []}
        for _ in range(SCAN_IP_LIMIT.limit):
            assert client.post("/devices/scan", json=body, headers=headers).status_code == 200

        response = client.post("/devices/scan", json=body, headers=headers)

        assert response.status_code == 429, response.text
        assert [e["code"] for e in response.json()["errors"]] == [ErrorCode.TOO_MANY_REQUESTS.value]
        assert int(response.headers[RETRY_AFTER_HEADER]) > 0
        limiter.reset()


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class TestPruneEmptiedCounters:
    """A counter emptied by a read must not crash the next prune."""

    def test_prune_survives_a_counter_with_no_events(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr("src.utils.rate_limit.RATE_LIMIT_PRUNE_THRESHOLD", 1)
        rule = RateLimit("unit", 2, 60)
        clock = _Clock()
        limiter_ = RateLimiter(clock)
        limiter_.record(rule, "a")
        limiter_.record(rule, "b")
        clock.now += 61
        # Reading an expired counter leaves an empty deque behind.
        assert limiter_.retry_after(rule, "a") == 0

        limiter_.record(rule, "c")

        assert set(limiter_._expiries) == {"unit:c"}  # pylint: disable=protected-access
