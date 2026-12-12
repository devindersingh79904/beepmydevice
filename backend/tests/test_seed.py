"""scripts/seed_data.py and scripts/init_db.py: real, safe dev tools (R-009)."""

import re
import uuid
from contextlib import AbstractContextManager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from scripts import init_db, seed_data
from src.config import settings
from src.models.device import Device
from src.models.user import User
from src.models.wifi_network import WiFiNetwork
from src.services.auth_service import AuthService
from src.utils.constants import MIN_PASSWORD_LENGTH, DeviceType, Environment
from src.utils.validators import is_placeholder_mac
from tests.conftest import shared_scope

PASSWORD_LINE = re.compile(r"^Password: (\S+)$", re.MULTILINE)


def _never_opened(**_kwargs: object) -> AbstractContextManager[Session]:
    raise AssertionError("the database was touched before the environment check")


@pytest.fixture
def seeded_into(db: Session, monkeypatch: pytest.MonkeyPatch) -> Session:
    """Point the script at the test's own session, in a development environment."""
    monkeypatch.setattr(settings, "ENVIRONMENT", Environment.DEVELOPMENT)
    scope = shared_scope(db)
    monkeypatch.setattr(seed_data, "session_scope", lambda **_kwargs: scope())
    return db


def _email() -> str:
    return f"seed-{uuid.uuid4().hex[:8]}@example.com"


def _run(email: str, capsys: pytest.CaptureFixture[str], *extra: str) -> tuple[int, str]:
    code = seed_data.main(["--email", email, *extra])
    return code, capsys.readouterr().out


def _password(out: str) -> str:
    match = PASSWORD_LINE.search(out)
    assert match is not None, out
    return match.group(1)


class TestRefusesOutsideDevelopment:
    """Neither script touches a production database."""

    def test_seed_refuses_in_production(
        self, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        monkeypatch.setattr(settings, "ENVIRONMENT", Environment.PRODUCTION)
        monkeypatch.setattr(seed_data, "session_scope", _never_opened)

        assert seed_data.main([]) != 0
        assert "production" in capsys.readouterr().err

    def test_init_db_refuses_in_production(
        self, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
    ) -> None:
        monkeypatch.setattr(settings, "ENVIRONMENT", Environment.PRODUCTION)

        def fail(*_args: object, **_kwargs: object) -> None:
            raise AssertionError("create_all ran in production")

        monkeypatch.setattr(init_db.Base.metadata, "create_all", fail)

        assert init_db.main() != 0
        assert "production" in capsys.readouterr().err

    def test_init_db_creates_tables_in_development(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, "ENVIRONMENT", Environment.DEVELOPMENT)
        calls: list[object] = []
        monkeypatch.setattr(init_db.Base.metadata, "create_all", calls.append)

        assert init_db.main() == 0
        assert calls == [init_db.engine]


class TestSeed:
    """One admin, the network they own, and a device of every supported type."""

    def test_creates_one_user_who_owns_one_network(
        self, seeded_into: Session, capsys: pytest.CaptureFixture[str]
    ) -> None:
        email = _email()

        code, _out = _run(email, capsys)

        assert code == 0
        users = seeded_into.execute(select(User).where(User.email == email)).scalars().all()
        assert len(users) == 1
        networks = (
            seeded_into.execute(select(WiFiNetwork).where(WiFiNetwork.user_id == users[0].user_id))
            .scalars()
            .all()
        )
        assert len(networks) == 1
        assert not is_placeholder_mac(networks[0].mac_address)
        devices = (
            seeded_into.execute(select(Device).where(Device.wifi_id == networks[0].wifi_id))
            .scalars()
            .all()
        )
        assert {device.device_type for device in devices} == {kind.value for kind in DeviceType}
        assert all(device.user_id == users[0].user_id for device in devices)

    def test_password_is_random_and_matches_the_stored_hash(
        self, seeded_into: Session, capsys: pytest.CaptureFixture[str]
    ) -> None:
        first_email, second_email = _email(), _email()
        first = _password(_run(first_email, capsys)[1])
        second = _password(_run(second_email, capsys)[1])

        assert first != second
        assert len(first) >= MIN_PASSWORD_LENGTH
        user = seeded_into.execute(select(User).where(User.email == first_email)).scalar_one()
        assert AuthService.verify_password(first, user.password_hash)

    def test_the_seeded_admin_can_sign_in(
        self, seeded_into: Session, client: TestClient, capsys: pytest.CaptureFixture[str]
    ) -> None:
        email = _email()
        password = _password(_run(email, capsys)[1])

        response = client.post("/auth/login", json={"email": email, "password": password})

        assert response.status_code == 200, response.text

    def test_refuses_an_existing_email(
        self, seeded_into: Session, capsys: pytest.CaptureFixture[str]
    ) -> None:
        email = _email()
        assert _run(email, capsys)[0] == 0

        code = seed_data.main(["--email", email])

        assert code != 0
        assert "already" in capsys.readouterr().err
        count = select(func.count()).select_from(User).where(User.email == email)
        assert seeded_into.execute(count).scalar_one() == 1

    def test_a_chosen_password_must_meet_the_servers_rules(
        self, seeded_into: Session, capsys: pytest.CaptureFixture[str]
    ) -> None:
        email = _email()

        code, out = _run(email, capsys, "--password", "123")

        assert code != 0
        assert "123" not in out
        count = select(func.count()).select_from(User).where(User.email == email)
        assert seeded_into.execute(count).scalar_one() == 0

    def test_a_chosen_password_that_meets_the_rules_is_used(
        self, seeded_into: Session, client: TestClient, capsys: pytest.CaptureFixture[str]
    ) -> None:
        email = _email()
        chosen = "Seeded-Admin-Password-9"

        code, out = _run(email, capsys, "--password", chosen)

        assert code == 0
        assert chosen not in out
        response = client.post("/auth/login", json={"email": email, "password": chosen})
        assert response.status_code == 200, response.text
