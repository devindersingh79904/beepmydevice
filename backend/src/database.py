"""PostgreSQL connection, session factory and declarative base."""

from collections.abc import Callable, Generator, Iterator
from contextlib import AbstractContextManager, contextmanager

from fastapi import HTTPException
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

    A refused request (an ``HTTPException``) is an answer, not a fault: it is
    not logged as one, also because its chained cause can carry request data
    such as an email address (SEC-006).
    """
    with session_scope(expected=(HTTPException,)) as db:
        yield db


def get_session_scope() -> SessionScope:
    """Hand out the session factory itself, for a handler that must not hold one open.

    A WebSocket lives for hours; a session held for its lifetime would pin a
    pooled connection per dashboard. It opens one only for each piece of work.
    """
    return session_scope
