"""The request session's error handling: a refusal is not a fault (BE-017)."""

import logging
from collections.abc import Generator
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from src import database


@pytest.fixture
def db_log(caplog: pytest.LogCaptureFixture) -> Generator[pytest.LogCaptureFixture, None, None]:
    """Capture the database log, which does not propagate to the root logger."""
    logger = logging.getLogger("database")
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.DEBUG, logger="database")
    yield caplog
    logger.removeHandler(caplog.handler)


@pytest.fixture
def session(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    """Stand in for the session factory, so no database is needed."""
    fake = MagicMock()
    monkeypatch.setattr(database, "session_factory", lambda: fake)
    return fake


def _throw_into_get_db(error: Exception) -> None:
    """Do what FastAPI does when a handler raises: throw into the dependency."""
    dependency = database.get_db()
    next(dependency)
    with pytest.raises(type(error)):
        dependency.throw(error)


class TestGetDb:
    def test_an_http_refusal_rolls_back_without_an_error_log(
        self, session: MagicMock, db_log: pytest.LogCaptureFixture
    ) -> None:
        _throw_into_get_db(HTTPException(status_code=404))

        session.rollback.assert_called_once()
        session.commit.assert_not_called()
        session.close.assert_called_once()
        assert not [record for record in db_log.records if record.levelno >= logging.ERROR]

    def test_an_unexpected_error_is_logged_with_its_traceback(
        self, session: MagicMock, db_log: pytest.LogCaptureFixture
    ) -> None:
        _throw_into_get_db(RuntimeError("boom"))

        session.rollback.assert_called_once()
        errors = [record for record in db_log.records if record.levelno >= logging.ERROR]
        assert len(errors) == 1
        assert errors[0].exc_info is not None

    def test_success_commits(self, session: MagicMock) -> None:
        dependency = database.get_db()
        next(dependency)
        with pytest.raises(StopIteration):
            next(dependency)

        session.commit.assert_called_once()
        session.rollback.assert_not_called()
