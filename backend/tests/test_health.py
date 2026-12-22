"""GET/HEAD /health (liveness) and /health/ready (readiness) for probes (BE-022, DEP-013)."""

import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from src import main
from src.database import get_session_scope
from src.main import app
from src.middleware.rate_limit import limiter
from src.services.readiness import code_head
from src.utils.constants import READINESS_IP_LIMIT, ErrorCode

# The address Starlette's TestClient reports for every request.
CLIENT = "testclient"


def test_get_answers_ok_and_names_no_environment() -> None:
    response = TestClient(app).get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_head_is_answered_for_monitors_that_use_it() -> None:
    assert TestClient(app).head("/health").status_code == 200


class TestReadiness:
    """GET/HEAD /health/ready: SELECT 1 and the Alembic head (DEP-013)."""

    @staticmethod
    def _stamp(db: Session, revision: str | None) -> None:
        """Give the test database an alembic_version row (create_all makes none)."""
        db.execute(text("CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32))"))
        db.execute(text("DELETE FROM alembic_version"))
        if revision is not None:
            db.execute(text("INSERT INTO alembic_version VALUES (:r)"), {"r": revision})
        db.flush()

    def test_ready_when_the_schema_is_at_the_code_head(
        self, client: TestClient, db: Session
    ) -> None:
        self._stamp(db, code_head())

        response = client.get("/health/ready")

        assert response.status_code == 200
        assert response.json() == {"status": "ready"}
        assert client.head("/health/ready").status_code == 200

    def test_not_ready_when_the_schema_is_behind(self, client: TestClient, db: Session) -> None:
        self._stamp(db, "0001")

        response = client.get("/health/ready")

        assert response.status_code == 503
        assert response.json() == {
            "status": "not_ready",
            "checks": {"database": "ok", "schema": "failed"},
        }

    def test_not_ready_when_never_migrated(self, client: TestClient, db: Session) -> None:
        """No alembic_version at all, as with a database nobody migrated."""
        response = client.get("/health/ready")

        assert response.status_code == 503
        assert response.json()["checks"] == {"database": "ok", "schema": "failed"}
        # The failed lookup left the request's transaction usable.
        assert db.execute(text("SELECT 1")).scalar_one() == 1

    def test_not_ready_when_the_database_is_unreachable(self) -> None:
        @contextmanager
        def unreachable() -> Iterator[Session]:
            raise OperationalError("SELECT 1", {}, Exception("connection refused"))
            yield  # pragma: no cover

        app.dependency_overrides[get_session_scope] = lambda: unreachable
        try:
            response = TestClient(app).get("/health/ready")
        finally:
            app.dependency_overrides.clear()

        assert response.status_code == 503
        assert response.json()["checks"] == {"database": "failed", "schema": "failed"}

    def test_the_code_head_is_the_newest_migration(self) -> None:
        assert code_head() == "0018"

    def test_a_hung_database_answers_not_ready_in_time(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The probe answers within READINESS_TIMEOUT_SECONDS, not when the database does."""
        monkeypatch.setattr(main, "READINESS_TIMEOUT_SECONDS", 0.1)
        release = threading.Event()

        @contextmanager
        def hung() -> Iterator[Session]:
            release.wait(timeout=10)
            raise OperationalError("SELECT 1", {}, Exception("timed out"))
            yield  # pragma: no cover

        app.dependency_overrides[get_session_scope] = lambda: hung
        try:
            started = time.monotonic()
            response = TestClient(app).get("/health/ready")
            elapsed = time.monotonic() - started
        finally:
            release.set()
            app.dependency_overrides.clear()

        assert elapsed < 5
        assert response.status_code == 503
        assert response.json()["checks"] == {"database": "failed", "schema": "failed"}

    def test_probes_past_the_limit_are_refused(self) -> None:
        for _ in range(READINESS_IP_LIMIT.limit):
            limiter.record(READINESS_IP_LIMIT, CLIENT)

        response = TestClient(app).get("/health/ready")

        assert response.status_code == 429
        assert [e["code"] for e in response.json()["errors"]] == [ErrorCode.TOO_MANY_REQUESTS.value]

    def test_the_limit_is_generous_enough_for_a_probe_every_second(self) -> None:
        assert READINESS_IP_LIMIT.limit >= READINESS_IP_LIMIT.window_seconds
