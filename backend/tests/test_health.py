"""GET/HEAD /health: liveness for probes and uptime monitors (BE-022, DEP-013)."""

from fastapi.testclient import TestClient

from src.main import app


def test_get_answers_ok_and_names_no_environment() -> None:
    response = TestClient(app).get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_head_is_answered_for_monitors_that_use_it() -> None:
    assert TestClient(app).head("/health").status_code == 200
