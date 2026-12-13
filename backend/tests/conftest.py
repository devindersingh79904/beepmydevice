"""Shared pytest fixtures; each test runs in a transaction rolled back afterwards.

Needs a real PostgreSQL (``UUID`` and ``ARRAY`` have no SQLite equivalent).
"""

import json
import os
import uuid
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from typing import Any

import anyio
import pytest
from fastapi.testclient import TestClient
from starlette.testclient import WebSocketTestSession
from starlette.types import Message
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from src.config import settings
from src.database import Base, SessionScope, get_db, get_session_scope
from src.main import app
from src.middleware.rate_limit import limiter
from src.models import Device, User, WiFiNetwork  # noqa: F401  (registers tables)
from src.services.notification_service import AlertStyle, NotificationService, PushOutcome
from src.utils.constants import TERMS_VERSION

SKIP_REASON = (
    "PostgreSQL is not reachable. Start it with: "
    "docker compose -f docker/docker-compose.yml up -d db"
)


def _test_database_url() -> str:
    """Return the test database URL: a separate database, so ``drop_all`` spares dev data."""
    override = os.getenv("TEST_DATABASE_URL")
    if override:
        return override

    url = make_url(settings.DATABASE_URL)
    url = url.set(database=f"{url.database}_test")

    # On Windows "localhost" tries ::1 first, where something else may shadow Docker's port.
    if url.host == "localhost":
        url = url.set(host="127.0.0.1")

    # str(url) masks the password as a literal "***".
    return url.render_as_string(hide_password=False)


def _ensure_database_exists(url: str) -> None:
    """Create the test database if it is not there yet."""
    target = make_url(url)
    admin_url = target.set(database="postgres")
    admin_engine = create_engine(
        admin_url.render_as_string(hide_password=False), isolation_level="AUTOCOMMIT"
    )
    with admin_engine.connect() as connection:
        exists = connection.execute(
            text("SELECT 1 FROM pg_database WHERE datname = :name"),
            {"name": target.database},
        ).scalar()
        if not exists:
            connection.execute(text(f'CREATE DATABASE "{target.database}"'))
    admin_engine.dispose()


@pytest.fixture(scope="session")
def test_engine() -> Generator[object, None, None]:
    """Create the schema once for the whole session, then drop it."""
    url = _test_database_url()
    try:
        _ensure_database_exists(url)
        engine = create_engine(url)
        with engine.connect():
            pass
    except Exception as exc:  # pragma: no cover - environment-dependent
        pytest.skip(f"{SKIP_REASON} Underlying error: {exc}", allow_module_level=True)

    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


# Credentials a developer's backend/.env may hold for real providers (TEST-001).
_LIVE_CREDENTIALS = (
    "FIREBASE_PROJECT_ID",
    "FIREBASE_PRIVATE_KEY_ID",
    "FIREBASE_PRIVATE_KEY",
    "FIREBASE_CLIENT_EMAIL",
    "APPLE_TEAM_ID",
    "APPLE_KEY_ID",
    "APPLE_KEY_PATH",
    "SMTP_HOST",
    "SMTP_USERNAME",
    "SMTP_PASSWORD",
)


@pytest.fixture(autouse=True)
def no_live_providers(monkeypatch: pytest.MonkeyPatch) -> None:
    """No test reaches Firebase, APNs or a mail server with the developer's real credentials.

    Every provider reads as unconfigured unless a test configures it itself
    (and stubs the transport); ``mock_push`` records pushes on top of this.
    """
    for name in _LIVE_CREDENTIALS:
        monkeypatch.setattr(settings, name, "")


@pytest.fixture(autouse=True)
def fresh_rate_limits() -> Generator[None, None, None]:
    """Every test starts with untouched rate-limit counters (one shared client address)."""
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def db(test_engine: Engine) -> Generator[Session, None, None]:
    """Yield a session wrapped in a transaction that is rolled back after."""
    connection = test_engine.connect()
    transaction = connection.begin()
    # Scopes an in-app rollback to a SAVEPOINT so the outer transaction survives.
    session = sessionmaker(
        bind=connection,
        autocommit=False,
        autoflush=False,
        join_transaction_mode="create_savepoint",
    )()

    yield session

    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture
def client(db: Session) -> Generator[TestClient, None, None]:
    """Yield a TestClient with get_db overridden to use the test session."""

    def override_get_db() -> Generator[Session, None, None]:
        # Mirrors get_db. In create_savepoint mode a commit releases only this
        # request's SAVEPOINT, so a refused request rolls back its own work and
        # not the test's setup; the fixture's outer transaction still owns the end.
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_session_scope] = lambda: shared_scope(db)
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def shared_scope(db: Session) -> SessionScope:
    """A session scope over the test's own session, so short-lived work sees its data."""

    @contextmanager
    def scope() -> Iterator[Session]:
        yield db
        db.commit()

    return scope


@pytest.fixture
def auth_headers(client: TestClient) -> dict[str, str]:
    """Register a user and return Authorization + X-Correlation-ID headers."""
    return register_user(client)


def register_user(client: TestClient, email: str | None = None) -> dict[str, str]:
    """Register a fresh account and return headers that authenticate as it."""
    response = client.post(
        "/auth/register",
        json={
            "email": email or f"user-{uuid.uuid4().hex[:12]}@example.com",
            "password": "CorrectHorse9",
            "terms_version": TERMS_VERSION,
        },
    )
    assert response.status_code == 201, response.text
    token = response.json()["data"]["content"]["token"]
    return {
        "Authorization": f"Bearer {token}",
        "X-Correlation-ID": str(uuid.uuid4()),
    }


class PushRecorder:
    """Records push attempts and lets a test force one to fail."""

    def __init__(self) -> None:
        self.firebase: list[str] = []
        self.apns: list[str] = []
        self.failing_tokens: set[str] = set()
        self.dead_tokens: set[str] = set()
        # Per token: whether the push asked to override the silent switch.
        self.silent_override: dict[str, bool] = {}
        # Per token: the IDs the push carried for the app's receipt (FEAT-004).
        self.context: dict[str, dict[str, str]] = {}

    @property
    def all_tokens(self) -> list[str]:
        """Every token pushed to, in the order the providers saw them."""
        return self.firebase + self.apns

    def fail(self, push_token: str) -> None:
        """Make pushes to this token report a transient failure."""
        self.failing_tokens.add(push_token)

    def reject(self, push_token: str) -> None:
        """Make the provider disown this token, as it does for a deleted app."""
        self.dead_tokens.add(push_token)

    def outcome_for(self, push_token: str) -> PushOutcome:
        """Decide what the fake provider reports for this token."""
        if push_token in self.dead_tokens:
            return PushOutcome.TOKEN_INVALID
        if push_token in self.failing_tokens:
            return PushOutcome.TRANSIENT_FAILURE
        return PushOutcome.DELIVERED


@pytest.fixture
def mock_push(monkeypatch: pytest.MonkeyPatch) -> PushRecorder:
    """Stub Firebase and APNs so no test ever hits a real push provider."""
    recorder = PushRecorder()

    def fake_firebase(
        _self: NotificationService,
        push_token: str,
        _title: str,
        _body: str,
        style: AlertStyle | None = None,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        recorder.firebase.append(push_token)
        recorder.silent_override[push_token] = (style or AlertStyle()).on_silent
        recorder.context[push_token] = dict(context or {})
        return recorder.outcome_for(push_token)

    def fake_apns(
        _self: NotificationService,
        push_token: str,
        _title: str,
        _body: str,
        style: AlertStyle | None = None,
        context: dict[str, str] | None = None,
    ) -> PushOutcome:
        recorder.apns.append(push_token)
        recorder.silent_override[push_token] = (style or AlertStyle()).on_silent
        recorder.context[push_token] = dict(context or {})
        return recorder.outcome_for(push_token)

    monkeypatch.setattr(NotificationService, "send_firebase_message", fake_firebase)
    monkeypatch.setattr(NotificationService, "send_apns_message", fake_apns)
    return recorder


# ---------------------------------------------------------------------------
# Builders
# ---------------------------------------------------------------------------

VALID_MAC = "00:1A:2B:3C:4D:5E"
OTHER_MAC = "AA:BB:CC:DD:EE:FF"


def device_payload(**overrides: Any) -> dict[str, Any]:
    """Build a valid POST /devices/register body."""
    payload: dict[str, Any] = {
        "device_name": "Test Device",
        "device_type": "android",
        "device_os_version": "14",
        "push_token": f"push-{uuid.uuid4().hex[:16]}",
        "wifi_mac": VALID_MAC,
        "network_name": "Home-WiFi",
        # Required of a guest, ignored for an owned device.
        "terms_version": TERMS_VERSION,
    }
    payload.update(overrides)
    return payload


def register_device(
    client: TestClient,
    headers: dict[str, str] | None = None,
    **overrides: Any,
) -> dict[str, Any]:
    """Register a device and return the response content; no headers registers a guest."""
    response = client.post(
        "/devices/register", json=device_payload(**overrides), headers=headers or {}
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]["content"]


def create_invite(client: TestClient, headers: dict[str, str]) -> str:
    """Issue an invite to the caller's current network and return its code."""
    response = client.post("/networks/invites", headers=headers)
    assert response.status_code == 201, response.text
    code: str = response.json()["data"]["content"]["code"]
    return code


def register_guest(
    client: TestClient,
    admin_headers: dict[str, str],
    **overrides: Any,
) -> dict[str, Any]:
    """Register a guest on the admin's current network with a fresh invite."""
    return register_device(
        client, None, invite_code=create_invite(client, admin_headers), **overrides
    )


# Longest a test waits for one WebSocket frame (BE-028). Starlette's test
# socket waits forever, so a regression that stops a frame would hang the run;
# with this it fails, naming the frame it was waiting for.
FRAME_TIMEOUT_SECONDS = 10.0


def receive_frame(socket: WebSocketTestSession) -> dict[str, Any]:
    """The next JSON frame, failing the test after FRAME_TIMEOUT_SECONDS.

    Raises:
        WebSocketDisconnect: If the server closed the socket instead, as
            ``receive_json`` does.
    """

    async def receive() -> Message:
        with anyio.fail_after(FRAME_TIMEOUT_SECONDS):
            # The stream receive_json reads; the test session offers no timeout.
            # Private: Starlette is pinned and tests/test_starlette_internals.py guards it.
            return await socket._send_rx.receive()  # pylint: disable=protected-access

    try:
        message = socket.portal.call(receive)
    except TimeoutError:
        pytest.fail(f"No WebSocket frame within {FRAME_TIMEOUT_SECONDS} s")
    socket._raise_on_close(message)  # pylint: disable=protected-access
    frame: dict[str, Any] = json.loads(message["text"])
    return frame
