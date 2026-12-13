"""Rate limits (SEC-002), enumeration (SEC-007), emails kept out of logs (SEC-006), BE-019.

A route test fills a counter to its real limit with ``limiter.record`` and then
checks that the next request is refused, so the limits under test are the
production constants, not test doubles.
"""

import asyncio
import logging
import threading
import time
import uuid
from collections.abc import Generator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.orm import Session
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from src.middleware.rate_limit import limiter, rate_limit_key
from src.routes import auth as auth_routes
from src.schemas.user import ForgotPasswordRequest
from src.services.factories import auth_service, password_service
from src.utils.concurrency import DetachedWork, detached_work
from src.utils.constants import (
    ALERT_RECEIPT_IP_LIMIT,
    DEVICE_REGISTER_IP_LIMIT,
    FORGOT_PASSWORD_EMAIL_LIMIT,
    FORGOT_PASSWORD_IP_LIMIT,
    GUEST_REGISTER_IP_LIMIT,
    HEARTBEAT_DEVICE_LIMIT,
    INVITE_REDEEM_IP_LIMIT,
    LOGIN_FAILURE_LIMIT,
    LOGIN_IP_LIMIT,
    REFRESH_IP_LIMIT,
    REGISTER_IP_LIMIT,
    RESET_PASSWORD_IP_LIMIT,
    RETRY_AFTER_HEADER,
    TERMS_VERSION,
    ErrorCode,
    RateLimit,
)
from src.utils.rate_limit import RateLimiter
from tests.conftest import VALID_MAC, device_payload, register_device, register_user

PASSWORD = "CorrectHorse9"
# The address Starlette's TestClient reports for every request.
CLIENT = "testclient"


def _exhaust(rule: RateLimit, key: str = CLIENT) -> None:
    for _ in range(rule.limit):
        limiter.record(rule, key)


def _assert_limited(response: Any) -> None:
    assert response.status_code == 429, response.text
    assert [error["code"] for error in response.json()["errors"]] == [
        ErrorCode.TOO_MANY_REQUESTS.value
    ]
    assert int(response.headers[RETRY_AFTER_HEADER]) > 0


def _login(client: TestClient, email: str, password: str = PASSWORD) -> Any:
    return client.post("/auth/login", json={"email": email, "password": password})


class FakeClock:
    """A clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class TestRateLimiter:
    """The sliding window itself."""

    RULE = RateLimit("unit", 2, 60)

    def test_allows_up_to_the_limit_then_says_how_long_to_wait(self) -> None:
        clock = FakeClock()
        limiter_ = RateLimiter(clock)

        assert limiter_.hit(self.RULE, "k") == 0
        clock.now += 10
        assert limiter_.hit(self.RULE, "k") == 0
        assert limiter_.hit(self.RULE, "k") == 50

    def test_the_window_slides(self) -> None:
        clock = FakeClock()
        limiter_ = RateLimiter(clock)
        limiter_.hit(self.RULE, "k")
        limiter_.hit(self.RULE, "k")

        clock.now += 60

        assert limiter_.hit(self.RULE, "k") == 0

    def test_keys_and_limits_count_apart(self) -> None:
        limiter_ = RateLimiter(FakeClock())
        other_rule = RateLimit("other", 2, 60)
        limiter_.hit(self.RULE, "k")
        limiter_.hit(self.RULE, "k")

        assert limiter_.hit(self.RULE, "j") == 0
        assert limiter_.hit(other_rule, "k") == 0

    def test_clear_forgets_a_key(self) -> None:
        limiter_ = RateLimiter(FakeClock())
        limiter_.record(self.RULE, "k")
        limiter_.record(self.RULE, "k")

        limiter_.clear(self.RULE, "k")

        assert limiter_.retry_after(self.RULE, "k") == 0

    def test_expired_keys_are_dropped_without_a_threshold(self) -> None:
        clock = FakeClock()
        limiter_ = RateLimiter(clock)
        limiter_.record(self.RULE, "old-1")
        limiter_.record(self.RULE, "old-2")
        clock.now += 61

        limiter_.record(self.RULE, "new")

        assert limiter_.tracked_keys(self.RULE) == ["new"]

    def test_a_live_key_shields_none_behind_it_from_expiry_order(self) -> None:
        """Order is by last event, so a key counted again moves to the back."""
        clock = FakeClock()
        limiter_ = RateLimiter(clock)
        limiter_.record(self.RULE, "a")
        clock.now += 10
        limiter_.record(self.RULE, "b")
        clock.now += 20
        limiter_.record(self.RULE, "a")
        clock.now += 41  # b's only event has expired; a's second has not

        limiter_.record(self.RULE, "c")

        assert limiter_.tracked_keys(self.RULE) == ["a", "c"]

    def test_the_table_is_capped_by_evicting_the_least_recent(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """SEC-020: a flood of fresh keys costs memory up to the cap, never more."""
        monkeypatch.setattr("src.utils.rate_limit.RATE_LIMIT_MAX_KEYS_PER_LIMIT", 3)
        limiter_ = RateLimiter(FakeClock())

        for key in ("k1", "k2", "k3", "k4", "k5"):
            limiter_.record(self.RULE, key)

        assert limiter_.tracked_keys(self.RULE) == ["k3", "k4", "k5"]

    def test_limits_are_capped_separately(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr("src.utils.rate_limit.RATE_LIMIT_MAX_KEYS_PER_LIMIT", 1)
        other_rule = RateLimit("other", 2, 60)
        limiter_ = RateLimiter(FakeClock())

        limiter_.record(self.RULE, "k")
        limiter_.record(other_rule, "j")

        assert limiter_.tracked_keys(self.RULE) == ["k"]
        assert limiter_.tracked_keys(other_rule) == ["j"]

    def test_recording_does_not_scan_live_keys(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Each record touches the front only: a large live table costs no more per call."""
        clock = FakeClock()
        limiter_ = RateLimiter(clock)
        for index in range(5_000):
            limiter_.record(self.RULE, f"live-{index}")
        reads = 0
        original = limiter_._drop_expired  # pylint: disable=protected-access

        def counting(table: Any) -> None:
            nonlocal reads
            reads += 1
            original(table)

        monkeypatch.setattr(limiter_, "_drop_expired", counting)
        started = time.perf_counter()
        for index in range(1_000):
            limiter_.record(self.RULE, f"more-{index}")

        assert reads == 1_000
        assert time.perf_counter() - started < 1.0
        assert len(limiter_.tracked_keys(self.RULE)) == 6_000


class TestAuthLimits:
    """The sign-in, sign-up, refresh and password endpoints."""

    def test_login_per_address(self, client: TestClient) -> None:
        _exhaust(LOGIN_IP_LIMIT)

        _assert_limited(_login(client, "anyone@example.com"))

    def test_failed_logins_back_off_per_account_and_address(self, client: TestClient) -> None:
        email = f"guess-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, email)
        for _ in range(LOGIN_FAILURE_LIMIT.limit):
            assert _login(client, email, "WrongPassword1").status_code == 401

        # Even the right password waits: a guesser learns nothing more.
        _assert_limited(_login(client, email))

    def test_a_locked_account_still_signs_in_from_elsewhere(self, client: TestClient) -> None:
        """No lockout DoS: failures from one address do not bind another."""
        email = f"owner-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, email)
        _exhaust(LOGIN_FAILURE_LIMIT, f"{email}|203.0.113.9")

        assert _login(client, email).status_code == 200

    def test_failures_on_one_account_leave_another_alone(self, client: TestClient) -> None:
        email = f"other-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, email)
        _exhaust(LOGIN_FAILURE_LIMIT, f"victim@example.com|{CLIENT}")

        assert _login(client, email).status_code == 200

    def test_a_good_login_clears_the_failures(self, client: TestClient) -> None:
        email = f"oops-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, email)
        for _ in range(LOGIN_FAILURE_LIMIT.limit - 1):
            _login(client, email, "WrongPassword1")
        assert _login(client, email).status_code == 200

        for _ in range(LOGIN_FAILURE_LIMIT.limit - 1):
            _login(client, email, "WrongPassword1")
        assert _login(client, email).status_code == 200

    def test_register_per_address(self, client: TestClient) -> None:
        _exhaust(REGISTER_IP_LIMIT)

        response = client.post(
            "/auth/register",
            json={"email": "x@example.com", "password": PASSWORD, "terms_version": TERMS_VERSION},
        )

        _assert_limited(response)

    def test_refresh_per_address(self, client: TestClient) -> None:
        _exhaust(REFRESH_IP_LIMIT)

        _assert_limited(client.post("/auth/refresh", json={"refresh_token": "x.y"}))

    def test_forgot_password_per_address(self, client: TestClient) -> None:
        _exhaust(FORGOT_PASSWORD_IP_LIMIT)

        _assert_limited(client.post("/auth/forgot-password", json={"email": "a@example.com"}))

    def test_forgot_password_per_email_known_or_not(self, client: TestClient) -> None:
        """Bounds mail-bombing one inbox, and answers the same for an unknown address."""
        known = f"inbox-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, known)
        for email in (known, "nobody-here@example.com"):
            for _ in range(FORGOT_PASSWORD_EMAIL_LIMIT.limit):
                ok = client.post("/auth/forgot-password", json={"email": email.upper()})
                assert ok.status_code == 200

            _assert_limited(client.post("/auth/forgot-password", json={"email": email}))

    def test_reset_password_per_address(self, client: TestClient) -> None:
        _exhaust(RESET_PASSWORD_IP_LIMIT)

        response = client.post(
            "/auth/reset-password", json={"token": "t", "new_password": "BatteryStaple7"}
        )

        _assert_limited(response)


class TestDeviceLimits:
    """Device registration, guests, invites and heartbeats."""

    def test_device_registration_per_address(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _exhaust(DEVICE_REGISTER_IP_LIMIT)

        response = client.post("/devices/register", json=device_payload(), headers=auth_headers)

        _assert_limited(response)

    def test_new_guests_per_address(self, client: TestClient) -> None:
        _exhaust(GUEST_REGISTER_IP_LIMIT)

        _assert_limited(client.post("/devices/register", json=device_payload(invite_code="X")))

    def test_a_signed_in_registration_is_not_a_guest(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _exhaust(GUEST_REGISTER_IP_LIMIT)

        register_device(client, auth_headers)

    def test_invite_redemption_at_join_per_address(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _exhaust(INVITE_REDEEM_IP_LIMIT)

        _assert_limited(
            client.post("/networks/join", json={"code": "ABCDE-FGHJK"}, headers=auth_headers)
        )

    def test_invite_redemption_at_registration_per_address(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _exhaust(INVITE_REDEEM_IP_LIMIT)

        response = client.post(
            "/devices/register",
            json=device_payload(invite_code="ABCDE-FGHJK"),
            headers=auth_headers,
        )

        _assert_limited(response)

    def test_heartbeats_per_device(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        device_id = register_device(client, auth_headers)["device_id"]
        other_id = register_device(client, auth_headers, install_id="second-phone")["device_id"]
        _exhaust(HEARTBEAT_DEVICE_LIMIT, device_id)
        body = {"battery_level": 50, "wifi_mac": VALID_MAC}

        _assert_limited(
            client.put(f"/devices/{device_id}/heartbeat", json=body, headers=auth_headers)
        )
        allowed = client.put(f"/devices/{other_id}/heartbeat", json=body, headers=auth_headers)
        assert allowed.status_code == 200, allowed.text

    def test_a_stranger_cannot_use_up_a_devices_heartbeats(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        device_id = register_device(client, auth_headers)["device_id"]
        body = {"battery_level": 50, "wifi_mac": VALID_MAC}
        for _ in range(HEARTBEAT_DEVICE_LIMIT.limit + 1):
            client.put(f"/devices/{device_id}/heartbeat", json=body)

        response = client.put(f"/devices/{device_id}/heartbeat", json=body, headers=auth_headers)

        assert response.status_code == 200, response.text


class TestAlertLimits:
    """Alert receipts (FEAT-004)."""

    def test_receipts_per_address(self, client: TestClient, auth_headers: dict[str, str]) -> None:
        _exhaust(ALERT_RECEIPT_IP_LIMIT)

        response = client.post(
            f"/alerts/{uuid.uuid4()}/received",
            json={"device_id": str(uuid.uuid4())},
            headers=auth_headers,
        )

        _assert_limited(response)

    def test_a_refused_token_still_counts(self, client: TestClient) -> None:
        """Counted before the token is read, so a flood of bad tokens is refused cheaply."""
        for _ in range(ALERT_RECEIPT_IP_LIMIT.limit):
            client.post(
                f"/alerts/{uuid.uuid4()}/received",
                json={"device_id": str(uuid.uuid4())},
                headers={"Authorization": "Bearer not-a-token"},
            )

        response = client.post(
            f"/alerts/{uuid.uuid4()}/received", json={"device_id": str(uuid.uuid4())}
        )

        _assert_limited(response)


class TestEnumeration:
    """SEC-007 and BE-019."""

    def test_a_taken_email_is_a_val_field_error(self, client: TestClient) -> None:
        """BE-019, D4: VAL_* highlights the field; AUTH_* would sign the client out."""
        body = {"email": "taken@example.com", "password": PASSWORD, "terms_version": TERMS_VERSION}
        client.post("/auth/register", json=body)

        response = client.post("/auth/register", json=body)

        assert response.status_code == 409
        errors = response.json()["errors"]
        assert [(e["code"], e["field"]) for e in errors] == [
            (ErrorCode.EMAIL_ALREADY_REGISTERED.value, "email")
        ]

    def test_forgot_password_answers_identically(self, client: TestClient) -> None:
        known = f"known-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, known)

        answers = [
            client.post("/auth/forgot-password", json={"email": email}).json()
            for email in (known, "unknown-person@example.com")
        ]

        assert [(a["status_code"], a["message"], a["data"]) for a in answers] == [
            (answers[0]["status_code"], answers[0]["message"], answers[0]["data"])
        ] * 2

    async def test_the_reset_email_is_detached_from_the_request(
        self, db: Session, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """SEC-007: the response, and the next request on the connection, never wait for SMTP."""
        release = threading.Event()
        sent: list[str] = []

        def slow_send(recipient: str, _url: str) -> bool:
            release.wait(timeout=10)
            sent.append(recipient)
            return True

        monkeypatch.setattr(auth_routes, "send_password_reset", slow_send)
        email = f"timing-{uuid.uuid4().hex[:8]}@example.com"
        await asyncio.to_thread(auth_service(db).register, email, PASSWORD, TERMS_VERSION)

        response = await auth_routes.forgot_password(ForgotPasswordRequest(email=email), db)

        assert response["success"] is True
        assert (sent, detached_work.pending) == ([], 1)
        release.set()
        await detached_work.drain(10)
        assert (sent, detached_work.pending) == ([email], 0)

    def test_known_and_unknown_addresses_cost_the_same_queries(
        self, client: TestClient, db: Session
    ) -> None:
        """SEC-007: one UPDATE and a commit either way, so the database work tells nothing."""
        known = f"known-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, known)

        def statements_for(email: str) -> list[str]:
            seen: list[str] = []

            def record(*args: Any) -> None:
                seen.append(str(args[2]).split(None, 1)[0].upper())

            connection = db.connection()
            event.listen(connection, "before_cursor_execute", record)
            try:
                response = client.post("/auth/forgot-password", json={"email": email})
            finally:
                event.remove(connection, "before_cursor_execute", record)
            assert response.status_code == 200, response.text
            return seen

        seen = statements_for(known)
        assert seen == statements_for("nobody-here@example.com")
        # The commit follows (a RELEASE here, inside the test's outer transaction).
        assert seen[:2] == ["SET", "UPDATE"]

    @pytest.mark.parametrize("known", [True, False])
    def test_neither_path_waits_on_a_wal_flush(
        self, client: TestClient, db: Session, known: bool
    ) -> None:
        """SEC-007: only a matching row writes WAL, so a synchronous commit would tell."""
        email = f"flush-{uuid.uuid4().hex[:8]}@example.com"
        if known:
            register_user(client, email)

        password_service(db).begin_password_reset(email)

        assert db.execute(text("SHOW synchronous_commit")).scalar_one() == "off"

    async def test_a_failing_detached_job_is_logged_not_raised(self) -> None:
        def boom() -> None:
            raise RuntimeError("smtp down")

        work = DetachedWork()
        work.start("boom", boom)
        await work.drain(5)

        assert work.pending == 0


class _Collector(logging.Handler):
    """Keeps every formatted record."""

    def __init__(self) -> None:
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(record.getMessage())


@pytest.fixture
def log_lines() -> Generator[list[str], None, None]:
    collector = _Collector()
    names = ("auth_service", "auth_routes", "email", "session_service", "rate_limit", "database")
    for name in names:
        logging.getLogger(name).addHandler(collector)
    yield collector.lines
    for name in names:
        logging.getLogger(name).removeHandler(collector)


class TestNoEmailsInLogs:
    """SEC-006: addresses never reach a log line."""

    def test_failed_login_duplicate_signup_and_resets(
        self, client: TestClient, log_lines: list[str]
    ) -> None:
        email = f"private-{uuid.uuid4().hex[:8]}@example.com"
        register_user(client, email)
        _login(client, email, "WrongPassword1")
        _login(client, "stranger-private@example.com")
        client.post(
            "/auth/register",
            json={"email": email, "password": PASSWORD, "terms_version": TERMS_VERSION},
        )
        client.post("/auth/forgot-password", json={"email": email})
        client.post("/auth/forgot-password", json={"email": "stranger-private@example.com"})

        assert log_lines, "nothing was logged, so nothing was checked"
        assert not [line for line in log_lines if "private" in line]

    def test_a_refused_request_is_not_logged_as_a_fault(self, log_lines: list[str]) -> None:
        """get_db's rollback of a 4xx logs no traceback, whose chained cause can quote an email."""
        from fastapi import HTTPException  # pylint: disable=import-outside-toplevel

        from src.database import get_db  # pylint: disable=import-outside-toplevel

        dependency = get_db()
        next(dependency)
        with pytest.raises(HTTPException):
            dependency.throw(HTTPException(status_code=409, detail="private@example.com"))

        assert not log_lines


# backend/docker/docker-compose.yml: the API trusts its own compose network,
# where the dashboard's nginx (and the host's edge proxy, via the gateway) live.
COMPOSE_NETWORK = "172.28.0.0/24"
PROXY_PEER = ("172.28.0.3", 40000)
ALICE = "203.0.113.7"
BOB = "198.51.100.9"


def _through_proxy(client: TestClient, trusted: str) -> TestClient:
    """The app as uvicorn serves it with ``--forwarded-allow-ips=trusted``."""
    proxied = ProxyHeadersMiddleware(client.app, trusted_hosts=trusted)
    return TestClient(proxied, client=PROXY_PEER)


def _login_from(client: TestClient, address: str) -> Any:
    return client.post(
        "/auth/login",
        json={"email": "nobody@example.com", "password": PASSWORD},
        headers={"X-Forwarded-For": address},
    )


class TestBehindTheProxy:
    """SEC-019: behind a trusted proxy, each client has its own counters."""

    def test_clients_behind_a_trusted_proxy_count_apart(self, client: TestClient) -> None:
        proxied = _through_proxy(client, COMPOSE_NETWORK)
        _exhaust(LOGIN_IP_LIMIT, ALICE)

        _assert_limited(_login_from(proxied, ALICE))
        assert _login_from(proxied, BOB).status_code != 429

    def test_an_untrusted_peer_cannot_pick_its_address(self, client: TestClient) -> None:
        """Uvicorn's default trusts only 127.0.0.1; a forged header changes nothing."""
        proxied = _through_proxy(client, "127.0.0.1")
        _exhaust(LOGIN_IP_LIMIT, PROXY_PEER[0])

        _assert_limited(_login_from(proxied, BOB))

    def test_behind_an_edge_and_nginx_the_edge_must_be_trusted_too(
        self, client: TestClient
    ) -> None:
        """R-012: edge -> dashboard nginx -> API. nginx appends the edge to the chain.

        Trusting only the compose network keys every user on the edge's
        address; adding the edge to FORWARDED_ALLOW_IPS keys on the client.
        """
        chain = {"X-Forwarded-For": f"{ALICE}, {EDGE}"}
        _exhaust(LOGIN_IP_LIMIT, EDGE)

        only_nginx = _through_proxy(client, COMPOSE_NETWORK)
        _assert_limited(only_nginx.post("/auth/login", json=_LOGIN, headers=chain))

        with_edge = _through_proxy(client, f"{COMPOSE_NETWORK},{EDGE_NETWORK}")
        assert with_edge.post("/auth/login", json=_LOGIN, headers=chain).status_code != 429

    def test_a_forged_hop_before_the_edge_is_ignored(self, client: TestClient) -> None:
        """The client may write anything left of the edge; only the hop the edge adds counts."""
        proxied = _through_proxy(client, f"{COMPOSE_NETWORK},{EDGE_NETWORK}")
        _exhaust(LOGIN_IP_LIMIT, ALICE)

        forged = {"X-Forwarded-For": f"{BOB}, {ALICE}, {EDGE}"}
        _assert_limited(proxied.post("/auth/login", json=_LOGIN, headers=forged))


EDGE = "10.10.0.2"
EDGE_NETWORK = "10.10.0.0/24"
_LOGIN = {"email": "nobody@example.com", "password": PASSWORD}


class TestIpv6Keys:
    """SEC-020: an IPv6 client is one /64, not 2^64 separate allowances."""

    @pytest.mark.parametrize(
        ("host", "key"),
        [
            ("203.0.113.7", "203.0.113.7"),
            ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
            ("2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"),
            ("::ffff:203.0.113.7", "203.0.113.7"),
            ("testclient", "testclient"),
        ],
    )
    def test_the_key(self, host: str, key: str) -> None:
        assert rate_limit_key(host) == key

    def test_hopping_addresses_within_a_64_shares_one_counter(self, client: TestClient) -> None:
        proxied = _through_proxy(client, COMPOSE_NETWORK)
        _exhaust(LOGIN_IP_LIMIT, "2001:db8:1:2::/64")

        _assert_limited(_login_from(proxied, "2001:db8:1:2:dead:beef:0:1"))
        assert _login_from(proxied, "2001:db8:1:3::1").status_code != 429
