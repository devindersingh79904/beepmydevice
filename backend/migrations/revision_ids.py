"""Sequential revision ids: numbering new migrations and translating old ids.

Every migration's id is its four-digit position in the chain ("0001", "0002",
...), the same number its file name starts with, so the history reads in order
on disk, in ``alembic history`` and in ``alembic_version``.

The first ten migrations were written with Alembic's random hash ids and later
renumbered. A database migrated before the renumbering still records a hash in
``alembic_version``, which no longer names any revision, so Alembic would
refuse to run against it. ``translate_legacy_revision_ids`` rewrites such a
row to the matching number before Alembic reads it; ``migrations/env.py`` calls
it on every online run, inside the migration transaction.

``LEGACY_REVISION_IDS`` must be kept forever: a database restored from an old
backup, or a deployment that skipped a release, can still hold any of them.
"""

import logging
import re
from collections.abc import Iterable
from typing import Any, Final

from alembic.operations.ops import MigrationScript
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import case, column, inspect, table, update
from sqlalchemy.engine import Connection

logger = logging.getLogger("alembic.revision_ids")

VERSION_TABLE: Final = "alembic_version"
VERSION_COLUMN: Final = "version_num"

# Digits in a revision id. Zero-padded so ids sort as text in file listings.
REVISION_ID_WIDTH: Final = 4
SEQUENTIAL_ID: Final = re.compile(rf"^\d{{{REVISION_ID_WIDTH}}}$")

# Old hash id -> sequential id, in chain order. Never remove an entry.
LEGACY_REVISION_IDS: Final[dict[str, str]] = {
    "61ed14fedec9": "0001",  # initial schema
    "aff527dded91": "0002",  # notification preferences and password reset
    "b7c2f1a94e30": "0003",  # device install id
    "c4d9e2b71a05": "0004",  # user alert_on_silent
    "d51a8c3e6b72": "0005",  # discovered devices
    "e7a3f1c9d240": "0006",  # wifi aliases
    "f3b8d2a61c47": "0007",  # network trust model
    "a9e4c7d2f815": "0008",  # network auto_created
    "b3f1c8e2d9a4": "0009",  # terms acceptance and alert log cascade
    "c8d4b2e6f917": "0010",  # one row per install
}


def translate_legacy_revision_ids(connection: Connection) -> int:
    """Rewrite any old hash id in ``alembic_version`` to its number; return rows changed."""
    if not inspect(connection).has_table(VERSION_TABLE):
        return 0
    versions = table(VERSION_TABLE, column(VERSION_COLUMN))
    current = versions.c[VERSION_COLUMN]
    result = connection.execute(
        update(versions)
        .where(current.in_(list(LEGACY_REVISION_IDS)))
        .values({VERSION_COLUMN: case(LEGACY_REVISION_IDS, value=current)})
    )
    if result.rowcount:
        logger.info("Translated %d legacy revision id(s) in %s", result.rowcount, VERSION_TABLE)
    return result.rowcount


def next_revision_id(existing: Iterable[str]) -> str:
    """The id after the highest sequential id in ``existing`` ("0001" when there is none)."""
    numbers = [int(rev) for rev in existing if SEQUENTIAL_ID.match(rev)]
    return f"{max(numbers, default=0) + 1:0{REVISION_ID_WIDTH}d}"


def number_new_revisions(
    context: MigrationContext, _revision: Any, directives: list[MigrationScript]
) -> None:
    """``process_revision_directives`` hook: give a new revision the next number.

    An id that is already sequential was chosen with ``--rev-id`` and is kept;
    Alembic's random default is replaced.
    """
    if context.config is None:
        return
    script = ScriptDirectory.from_config(context.config)
    existing = [revision.revision for revision in script.walk_revisions()]
    for directive in directives:
        if directive.rev_id is None or not SEQUENTIAL_ID.match(directive.rev_id):
            directive.rev_id = next_revision_id(existing)
            existing.append(directive.rev_id)
