"""The B2 dedupe migration (c8d4b2e6f917), run by Alembic against seeded duplicates.

Uses a scratch database of its own: the rest of the suite builds its schema
with ``create_all``, which never runs a migration.
"""

import uuid
from collections.abc import Generator
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url

from src.config import settings
from tests.conftest import _ensure_database_exists, _test_database_url

BEFORE_B2 = "b3f1c8e2d9a4"
B2 = "c8d4b2e6f917"
MIGRATIONS_DATABASE_SUFFIX = "_migrations"


def _alembic() -> Config:
    """An Alembic config for this repo that leaves the test session's logging alone."""
    config = Config()
    config.set_main_option("script_location", "migrations")
    return config


@pytest.fixture
def scratch(monkeypatch: pytest.MonkeyPatch) -> Generator[tuple[Engine, Config], None, None]:
    """A freshly migrated scratch database at the revision before B2."""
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
    config = _alembic()
    command.upgrade(config, BEFORE_B2)
    yield engine, config
    engine.dispose()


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
