"""Alembic migration environment.

Pulls the connection string and model metadata from the application itself, so
migrations can never drift from the configuration the API actually uses.
"""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from migrations.revision_ids import number_new_revisions, translate_legacy_revision_ids
from src.config import settings
from src.database import Base
import src.models  # noqa: F401  (registers every table)

config = context.config
# ConfigParser treats "%" as interpolation, and it is legal in a URL-encoded
# password, so it is escaped before being handed over.
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL.replace("%", "%%"))

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    """Emit SQL to stdout without connecting to a database.

    No database is read here, so an old hash id cannot be translated: give the
    starting revision by its number (``alembic upgrade 0007:head --sql``).
    """
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
        process_revision_directives=number_new_revisions,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Apply migrations against a live connection."""
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            # Without this, a column changing type is silently skipped by
            # autogenerate rather than producing a migration.
            compare_type=True,
            # Numbers a new revision "0011", "0012", ... unless --rev-id gave one.
            process_revision_directives=number_new_revisions,
        )
        with context.begin_transaction():
            # Before Alembic reads alembic_version, and in the same transaction,
            # so a database recorded under an old hash id upgrades unattended.
            translate_legacy_revision_ids(connection)
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
