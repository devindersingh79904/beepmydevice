"""PostgreSQL connection, session factory and declarative base."""

from collections.abc import Callable, Generator, Iterator
from contextlib import AbstractContextManager, contextmanager

from fastapi import status
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from src.config import settings
from src.utils.logger import get_logger

logger = get_logger("database")

engine = create_engine(
    settings.DATABASE_URL,
    pool_size=settings.DB_POOL_SIZE,
    max_overflow=settings.DB_MAX_OVERFLOW,
    pool_timeout=settings.DB_POOL_TIMEOUT,
    pool_recycle=settings.DB_POOL_RECYCLE,
    # Survives a database restart without stale-connection errors.
    pool_pre_ping=True,
    echo=settings.DB_ECHO,
)

session_factory = sessionmaker(bind=engine, autocommit=False, autoflush=False)


class Base(DeclarativeBase):
    """Declarative base shared by every ORM model."""


# A factory of short-lived sessions, for work that outlives no request.
SessionScope = Callable[[], AbstractContextManager[Session]]


@contextmanager
def session_scope(expected: tuple[type[Exception], ...] = ()) -> Iterator[Session]:
    """One unit of work: commit on success, roll back on error, always close.

    An ``expected`` error rolls back without a traceback in the log.
    """
    db = session_factory()
    try:
        yield db
        db.commit()
    except expected:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        logger.error("Session rolled back due to an unhandled error", exc_info=True)
        raise
    finally:
        db.close()


def get_db() -> Generator[Session, None, None]:
    """Yield a request-scoped session: commit on success, roll back on error.

    Always depend on it as ``Depends(get_db, scope="function")``: the commit then
    runs before the response is sent. FastAPI's default commits afterwards, so a
    client could read before its own write, or be told a failed one worked (BE-031).

    A refused request (an ``HTTPException`` or a ``RequestValidationError``) is
    an answer, not a fault: a 4xx logs nothing here (the request log already
    has its status), a deliberate 5xx one ERROR line, never with a traceback,
    because a chained cause can carry request data such as an email address
    (SEC-006). Anything else is a fault and is logged at ERROR with its
    traceback by ``session_scope``.
    """
    try:
        with session_scope(expected=(HTTPException, RequestValidationError)) as db:
            yield db
    except (HTTPException, RequestValidationError) as exc:
        _log_refusal(exc)
        raise


def _log_refusal(exc: Exception) -> None:
    """One ERROR line, no stack, for a deliberate 5xx; a refused 4xx is not logged here."""
    if isinstance(exc, HTTPException) and exc.status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
        logger.error(f"Session rolled back: request failed with {exc.status_code}")


def get_session_scope() -> SessionScope:
    """Hand out the session factory itself, for a handler that must not hold one open.

    A WebSocket lives for hours; a session held for its lifetime would pin a
    pooled connection per dashboard. It opens one only for each piece of work.
    """
    return session_scope
