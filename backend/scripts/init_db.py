"""Create the database schema from the ORM models.

Convenience for a fresh local database. Alembic remains the source of truth for
schema changes -- anything that must reach production goes through a migration,
never through this script. It creates missing tables only: it never alters or
drops an existing one, and it does not stamp an Alembic revision, so a database
made this way should be stamped (``alembic stamp head``) before it is migrated.

Refuses to run unless ENVIRONMENT is development or test, before it opens a
connection.

Usage:
    python -m scripts.init_db
"""

import sys

import src.models  # noqa: F401  # pylint: disable=unused-import  # registers every table
from src.config import settings
from src.database import Base, engine
from src.utils.constants import Environment
from src.utils.logger import get_logger

logger = get_logger("init_db")

DEV_ENVIRONMENTS = frozenset({Environment.DEVELOPMENT, Environment.TEST})


def refuse_outside_development(script: str) -> bool:
    """Write a refusal to stderr and return True unless ENVIRONMENT is development or test."""
    if settings.ENVIRONMENT in DEV_ENVIRONMENTS:
        return False
    sys.stderr.write(
        f"{script} refuses to run with ENVIRONMENT={settings.ENVIRONMENT.value}: "
        "it is a development tool. Set ENVIRONMENT=development to use it locally.\n"
    )
    return True


def main() -> int:
    """Create every table that does not already exist; returns the exit status."""
    if refuse_outside_development("init_db"):
        return 1
    Base.metadata.create_all(engine)
    logger.info("Created any missing tables from the ORM models")
    return 0


if __name__ == "__main__":
    sys.exit(main())
