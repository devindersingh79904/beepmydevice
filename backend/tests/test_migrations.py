"""Migrations run by Alembic against a scratch database of their own.

The rest of the suite builds its schema with ``create_all``, which never runs a
migration. Covered here: the whole chain up, down and up again with
``alembic check`` clean; databases recorded under the old hash ids upgrading
unattended; new revisions getting the next number; and the B2 dedupe (0010).
"""

import shutil
import uuid
from collections.abc import Generator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from alembic.runtime.environment import EnvironmentContext
from alembic.operations.ops import DowngradeOps, MigrationScript, UpgradeOps
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url

from migrations.revision_ids import (
    LEGACY_REVISION_IDS,
    next_revision_id,
    number_new_revisions,
)
from src.config import settings
from tests.conftest import _ensure_database_exists, _test_database_url

BEFORE_B2 = "0009"
B2 = "0010"
MIGRATIONS_DIRECTORY = "migrations"
MIGRATIONS_DATABASE_SUFFIX = "_migrations"
ALEMBIC_RANDOM_ID = "1a2b3c4d5e6f"


def _alembic(script_location: str = MIGRATIONS_DIRECTORY) -> Config:
    """An Alembic config for this repo that leaves the test session's logging alone."""
    config = Config()
    config.set_main_option("script_location", script_location)
    return config


def _head(config: Config) -> str:
    """The newest revision id in the chain."""
    head = ScriptDirectory.from_config(config).get_current_head()
    assert head is not None
    return head


def _version(engine: Engine) -> Any:
    """What ``alembic_version`` records."""
    with engine.connect() as connection:
        return connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one()


@pytest.fixture
def empty(monkeypatch: pytest.MonkeyPatch) -> Generator[tuple[Engine, Config], None, None]:
    """A scratch database with an empty schema, which migrations/env.py points at."""
    target = make_url(_test_database_url())
    url = target.set(database=f"{target.database}{MIGRATIONS_DATABASE_SUFFIX}").render_as_string(
        hide_password=False
    )
    _ensure_database_exists(url)
    engine = create_engine(url)
    with engine.begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    # migrations/env.py takes its URL from the application settings.
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    yield engine, _alembic()
    engine.dispose()


@pytest.fixture
def scratch(empty: tuple[Engine, Config]) -> tuple[Engine, Config]:
    """A freshly migrated scratch database at the revision before B2."""
    command.upgrade(empty[1], BEFORE_B2)
    return empty


def test_the_whole_chain_round_trips_and_matches_the_models(
    empty: tuple[Engine, Config],
) -> None:
    engine, config = empty

    command.upgrade(config, "head")
    command.downgrade(config, "base")
    command.upgrade(config, "head")

    assert _version(engine) == _head(config)
    # Raises if the models and the migrated schema disagree.
    command.check(config)


def test_revision_ids_are_sequential_and_match_the_file_names() -> None:
    script = ScriptDirectory.from_config(_alembic())
    revisions = list(reversed(list(script.walk_revisions())))

    for position, revision in enumerate(revisions, start=1):
        assert revision.revision == f"{position:04d}"
        assert Path(revision.path).name.startswith(f"{revision.revision}_")
    assert [revision.revision for revision in revisions[: len(LEGACY_REVISION_IDS)]] == list(
        LEGACY_REVISION_IDS.values()
    )


@pytest.mark.parametrize(("legacy_id", "revision"), LEGACY_REVISION_IDS.items())
def test_a_database_recorded_under_an_old_hash_id_upgrades_to_head(
    empty: tuple[Engine, Config], legacy_id: str, revision: str
) -> None:
    engine, config = empty
    command.upgrade(config, revision)
    # What a database migrated before the renumbering holds.
    with engine.begin() as connection:
        connection.execute(text("UPDATE alembic_version SET version_num = :id"), {"id": legacy_id})

    command.upgrade(config, "head")

    assert _version(engine) == _head(config)
    command.check(config)


def test_the_next_revision_id_follows_the_highest_number() -> None:
    assert next_revision_id([]) == "0001"
    assert next_revision_id(["0001", "0010", "0002", ALEMBIC_RANDOM_ID]) == "0011"


def test_a_new_revision_without_rev_id_gets_the_next_number() -> None:
    config = _alembic()
    environment = EnvironmentContext(config, ScriptDirectory.from_config(config))
    context = MigrationContext.configure(dialect_name="postgresql", environment_context=environment)
    random = MigrationScript(ALEMBIC_RANDOM_ID, UpgradeOps(), DowngradeOps())
    chosen = MigrationScript("0042", UpgradeOps(), DowngradeOps())

    number_new_revisions(context, (), [random, chosen])

    assert random.rev_id == next_revision_id([_head(config)])
    assert chosen.rev_id == "0042"


def test_autogenerate_writes_the_next_numbered_file(
    empty: tuple[Engine, Config], tmp_path: Path
) -> None:
    engine, config = empty
    command.upgrade(config, "head")
    copy = shutil.copytree(MIGRATIONS_DIRECTORY, tmp_path / MIGRATIONS_DIRECTORY)
    scratch_config = _alembic(str(copy))

    script = command.revision(scratch_config, message="nothing changed", autogenerate=True)

    expected = next_revision_id([_head(config)])
    assert not isinstance(script, list) and script is not None
    assert script.revision == expected
    assert Path(script.path).name == f"{expected}_nothing_changed.py"
    assert _version(engine) == _head(config)


def _seed(engine: Engine) -> dict[str, Any]:
    """Insert the duplicates the old schema allowed; return the IDs worth checking."""
    ids = {name: uuid.uuid4() for name in ("user", "home", "stray", "chosen", "a", "b", "c", "d")}
    statements = [
        (
            "INSERT INTO users (user_id, email, password_hash) VALUES (:user, 'a@example.com', 'x')",
            {},
        ),
        (
            "INSERT INTO wifi_networks (wifi_id, user_id, network_name, mac_address, auto_created,"
            " created_at) VALUES (:home, :user, 'Home', 'AA:00:00:00:00:01', true, now() - interval"
            " '2 days'), (:stray, :user, 'Home', 'AA:00:00:00:00:02', true, now() - interval"
            " '1 day'), (:chosen, :user, 'Home', 'AA:00:00:00:00:03', false, now())",
            {},
        ),
        (
            "INSERT INTO network_bssids (user_id, mac_address, wifi_id) VALUES"
            " (:user, 'AA:00:00:00:00:01', :home), (:user, 'AA:00:00:00:00:02', :stray),"
            " (:user, 'AA:00:00:00:00:03', :chosen)",
            {},
        ),
        # Three rows of one install (two networks, one guest), then two of one token.
        (
            "INSERT INTO devices (device_id, user_id, wifi_id, device_type, status, install_id,"
            " push_token, last_heartbeat) VALUES"
            " (:a, :user, :home, 'android', 'ONLINE', 'phone', 't1', now() - interval '1 hour'),"
            " (:b, NULL, :stray, 'android', 'ONLINE', 'phone', 't2', now()),"
            " (:c, :user, :home, 'android', 'OFFLINE', 'phone', '', NULL),"
            " (:d, :user, :home, 'android', 'ONLINE', NULL, 't9', now())",
            {},
        ),
        (
            "INSERT INTO devices (device_id, user_id, wifi_id, device_type, status, install_id,"
            " push_token, last_heartbeat) VALUES"
            " (gen_random_uuid(), :user, :home, 'ios', 'ONLINE', 'tablet', 't9', now() -"
            " interval '1 day'), (gen_random_uuid(), :user, :home, 'ios', 'ONLINE', 'x', '', NULL),"
            " (gen_random_uuid(), :user, :home, 'ios', 'ONLINE', 'y', '', NULL)",
            {},
        ),
        (
            "INSERT INTO alert_logs (alert_id, sender_user_id, wifi_id, target_devices, status)"
            " VALUES (gen_random_uuid(), :user, :stray, ARRAY[:a_text, :c_text], 'SENT')",
            {"a_text": str(ids["a"]), "c_text": str(ids["c"])},
        ),
    ]
    with engine.begin() as connection:
        for sql, extra in statements:
            connection.execute(text(sql), {**ids, **extra})
    return ids


def _count(engine: Engine, sql: str, **params: Any) -> Any:
    """Run one scalar query."""
    with engine.connect() as connection:
        return connection.execute(text(sql), params).scalar_one()


def test_the_b2_migration_removes_duplicates_then_enforces_uniqueness(
    scratch: tuple[Engine, Config],
) -> None:
    engine, config = scratch
    ids = _seed(engine)
    before = _count(engine, "SELECT count(*) FROM devices")

    command.upgrade(config, B2)

    assert before == 7
    assert _count(engine, "SELECT count(*) FROM devices") == 4
    assert _count(engine, "SELECT count(*) FROM devices WHERE install_id = 'phone'") == 1
    # The one that heartbeat last survives, now in the oldest network of that SSID.
    assert _count(engine, "SELECT device_id FROM devices WHERE install_id = 'phone'") == ids["b"]
    assert (
        _count(engine, "SELECT wifi_id FROM devices WHERE device_id = :b", b=ids["b"])
        == ids["home"]
    )
    assert _count(engine, "SELECT count(*) FROM devices WHERE push_token = ''") == 0
    assert _count(engine, "SELECT device_id FROM devices WHERE push_token = 't9'") == ids["d"]
    assert _count(engine, "SELECT target_devices FROM alert_logs") == [str(ids["b"])]
    assert _count(engine, "SELECT wifi_id FROM alert_logs") == ids["home"]
    assert _count(engine, "SELECT count(*) FROM wifi_networks") == 2
    assert (
        _count(
            engine, "SELECT count(*) FROM network_bssids WHERE wifi_id = :home", home=ids["home"]
        )
        == 2
    )

    with pytest.raises(Exception, match="uq_devices_install_id"):
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO devices (device_id, wifi_id, device_type, status, install_id)"
                    " VALUES (gen_random_uuid(), :home, 'ios', 'ONLINE', 'phone')"
                ),
                {"home": ids["home"]},
            )
    with pytest.raises(Exception, match="uq_users_email_lower"):
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO users (user_id, email, password_hash) VALUES (:id, 'A@example.com', 'x')"
                ),
                {"id": uuid.uuid4()},
            )


def test_the_b2_migration_round_trips(scratch: tuple[Engine, Config]) -> None:
    _, config = scratch

    command.upgrade(config, "head")
    command.downgrade(config, "-1")
    command.upgrade(config, "head")


def test_0016_names_unnamed_devices_then_requires_a_name(empty: tuple[Engine, Config]) -> None:
    """DB-014: rows written with no name read "Unknown device"; named rows keep theirs."""
    engine, config = empty
    command.upgrade(config, "0015")
    user, network, unnamed, named = (uuid.uuid4() for _ in range(4))
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO users (user_id, email, password_hash) VALUES (:u, 'n@example.com', 'x')"
            ),
            {"u": user},
        )
        connection.execute(
            text(
                "INSERT INTO wifi_networks (wifi_id, user_id, mac_address)"
                " VALUES (:w, :u, 'AA:00:00:00:00:09')"
            ),
            {"w": network, "u": user},
        )
        connection.execute(
            text(
                "INSERT INTO devices (device_id, user_id, wifi_id, device_name, device_type, status)"
                " VALUES (:a, :u, :w, NULL, 'android', 'ONLINE'),"
                " (:b, :u, :w, 'Pixel', 'android', 'ONLINE')"
            ),
            {"a": unnamed, "b": named, "u": user, "w": network},
        )

    command.upgrade(config, "0016")

    with engine.connect() as connection:
        names = dict(connection.execute(text("SELECT device_id, device_name FROM devices")).all())
        nullable = connection.execute(
            text(
                "SELECT is_nullable FROM information_schema.columns"
                " WHERE table_name = 'devices' AND column_name = 'device_name'"
            )
        ).scalar_one()
    assert names == {unnamed: "Unknown device", named: "Pixel"}
    assert nullable == "NO"
    command.downgrade(config, "0015")
