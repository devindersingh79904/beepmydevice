"""A 2xx means the write is saved: the session commits before the response (BE-031)."""

from collections.abc import Generator, Iterator

import pytest
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from src.database import get_db
from src.main import app
from src.routes import alerts, auth, devices, networks
from src.utils.constants import TERMS_VERSION

ROUTES = [
    route
    for module in (alerts, auth, devices, networks)
    for route in module.router.routes
    if isinstance(route, APIRoute)
]


def _session_scopes(dependant: Dependant) -> Iterator[str | None]:
    for child in dependant.dependencies:
        if child.call is get_db:
            yield child.scope
        yield from _session_scopes(child)


@pytest.mark.parametrize("route", ROUTES, ids=lambda route: route.name)
def test_every_session_ends_before_the_response(route: APIRoute) -> None:
    # One stray default scope would also give the request a second session.
    assert set(_session_scopes(route.dependant)) <= {"function"}


def test_a_failed_commit_is_not_reported_as_success(client: TestClient, db: Session) -> None:
    def failing_commit() -> Generator[Session, None, None]:
        yield db
        raise RuntimeError("commit failed")

    app.dependency_overrides[get_db] = failing_commit
    quiet = TestClient(client.app, raise_server_exceptions=False)

    response = quiet.post(
        "/auth/register",
        json={
            "email": "unsaved@example.com",
            "password": "Str0ng-Passw0rd!",
            "terms_version": TERMS_VERSION,
        },
    )

    assert response.status_code == 500
