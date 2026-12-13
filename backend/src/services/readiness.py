"""Readiness: can this process serve traffic now (DEP-013)?

Liveness (``/health``) only says the process answers. Readiness also asks the
database for ``SELECT 1`` and checks that the schema is at the Alembic head
this code was built with, so a deploy smoke test or a monitor catches an API
that is up against an unreachable or unmigrated database.
"""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from src.database import SessionScope
from src.utils.logger import get_logger

logger = get_logger("readiness")

# backend/migrations, beside src/ in the repository and in the image (Dockerfile).
MIGRATIONS_DIRECTORY = Path(__file__).resolve().parents[2] / "migrations"
_VERSION_QUERY = text("SELECT version_num FROM alembic_version")


@dataclass(frozen=True)
class Readiness:
    """What the readiness check found; ready only when both hold."""

    database: bool
    schema_current: bool

    @property
    def ready(self) -> bool:
        """True when the database answers and its schema is at the code's head."""
        return self.database and self.schema_current


@lru_cache(maxsize=1)
def code_head() -> str | None:
    """The newest migration this code ships with; read once per process."""
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS_DIRECTORY))
    return ScriptDirectory.from_config(config).get_current_head()


def check_readiness(scope: SessionScope) -> Readiness:
    """Ask the database for ``SELECT 1`` and its schema revision. Blocks: use run_blocking."""
    try:
        with scope() as db:
            db.execute(text("SELECT 1"))
            try:
                with db.begin_nested():  # a missing table must not abort the transaction
                    revision = db.execute(_VERSION_QUERY).scalar_one_or_none()
            except SQLAlchemyError:
                revision = None
    except SQLAlchemyError:
        logger.warning("Readiness: the database did not answer")
        return Readiness(database=False, schema_current=False)
    current = revision is not None and revision == code_head()
    if not current:
        logger.warning("Readiness: the schema is not at this code's migration head")
    return Readiness(database=True, schema_current=current)
